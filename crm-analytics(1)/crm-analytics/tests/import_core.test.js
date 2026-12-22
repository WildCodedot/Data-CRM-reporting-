// Run with:  node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const C = require("../app/static/import-core.js");

test("date parsing: excel serial, ISO, day-first, month names, junk", () => {
  assert.equal(C.toISO(45000), "2023-03-15");
  assert.equal(C.toISO("2025-03-07"), "2025-03-07");
  assert.equal(C.toISO("07/03/2025"), "2025-03-07");      // day first
  assert.equal(C.toISO("25/12/2025"), "2025-12-25");
  assert.equal(C.toISO("12/25/2025"), "2025-12-25");      // impossible day-first -> swapped
  assert.equal(C.toISO("5 Mar 2025"), "2025-03-05");
  assert.equal(C.toISO("Mar 5, 2025"), "2025-03-05");
  assert.equal(C.toISO("31/02/2025"), null);
  assert.equal(C.toISO("soon"), null);
  assert.equal(C.toISO(""), null);
});

test("amount parsing handles Indian/Western formats and suffixes", () => {
  assert.equal(C.toNum("₹1,50,000"), 150000);
  assert.equal(C.toNum("$12,500.50"), 12500.5);
  assert.equal(C.toNum("2.5L"), 250000);
  assert.equal(C.toNum("1.2 Cr"), 12000000);
  assert.equal(C.toNum("40k"), 40000);
  assert.equal(C.toNum(1234), 1234);
  assert.equal(C.toNum("n/a"), null);
  assert.equal(C.toNum(""), null);
});

test("stage guessing", () => {
  const g = C.guessStage;
  assert.equal(g("Closed Won"), "Closed Won");
  assert.equal(g("Won"), "Closed Won");
  assert.equal(g("Closed - Lost"), "Closed Lost");
  assert.equal(g("Contract Sent"), "Negotiation");
  assert.equal(g("Quote shared"), "Proposal");
  assert.equal(g("Qualified"), "Qualification");
  assert.equal(g("New"), "Prospecting");
});

test("column auto-mapping from common header names", () => {
  const h = ["Opportunity Name", "Company Name", "Sales Rep", "Deal Stage", "Deal Value (INR)", "Created Date", "Close Date", "Lead Source"];
  const m = C.guessMap("deals", h);
  assert.equal(m.account, 1); assert.equal(m.owner, 2); assert.equal(m.stage, 3);
  assert.equal(m.amount, 4); assert.equal(m.created, 5); assert.equal(m.expected, 6);
  assert.equal(m.source, 7); assert.equal(m.name, 0);
  assert.equal(m.closed, -1);
});

function dealsSheet(rows) {
  const headers = ["Deal", "Company", "Rep", "Stage", "Amount", "Created", "Close Date", "Source"];
  return { rows, headerRow: 1, map: C.guessMap("deals", headers) };
}

test("buildModel: builds reps/accounts/opps, skips bad rows with reasons", () => {
  const rows = [
    ["D1", "Acme", "Ann", "Closed Won", "₹1,00,000", "01/01/2025", "31/01/2025", "Referral"],
    ["D2", "Acme", "Ann", "Closed Lost", 5000, "10/01/2025", "", "Website"],     // lost, no close date -> created used + warning
    ["D3", "Globex", "Bob", "Negotiation", "2L", "15/02/2025", "30/06/2025", ""],
    ["D4", "", "Bob", "Won", 100, "01/01/2025", "", ""],                         // missing account
    ["D5", "Initech", "Bob", "Won", "abc", "01/01/2025", "", ""],                // bad amount
    ["D6", "Initech", "Bob", "Won", 100, "someday", "", ""],                     // bad date
    ["D7", "Initech", "", "Proposal", 700, 45700, "", "Partner"],                // excel serial date, no owner
  ];
  const r = C.buildModel({ deals: dealsSheet(rows) }, {});
  const m = r.model;
  assert.equal(m.opps.length, 4);
  assert.equal(r.skippedDeals, 3);
  assert.deepEqual(m.accounts.map((a) => a.name), ["Acme", "Globex", "Initech"]);
  assert.deepEqual(m.reps.map((x) => x.name), ["Ann", "Bob", "Unassigned"]);
  const d1 = m.opps[0];
  assert.equal(d1.amount, 100000); assert.equal(d1.stage, "Closed Won"); assert.equal(d1.closed_at, "2025-01-31");
  assert.equal(m.opps[1].closed_at, "2025-01-10");                               // fallback to created
  assert.equal(m.opps[2].amount, 200000); assert.equal(m.opps[2].closed_at, null);
  assert.equal(m.opps[2].source, "Unknown");
  assert.equal(r.warnings.length, 4);
  assert.ok(r.warnings.some((w) => /missing account/.test(w)));
  assert.equal(r.range.start, "2025-01-01");
  assert.equal(r.notes.length, 2);                                              // no quotas + no activities notes
});

test("buildModel: user stage mapping overrides guesses; leads, activities, reps sheets", () => {
  const deals = dealsSheet([["D1", "Acme", "Ann", "Signed!", 100, "2025-01-01", "2025-02-01", "Web"]]);
  const r = C.buildModel({
    deals,
    reps: { rows: [["Ann", "50,000", "North"], ["Zed", "", ""]], headerRow: 1, map: C.guessMap("reps", ["Name", "Monthly Quota", "Region"]) },
    leads: { rows: [["x", "2025-01-02", "Web", "Converted", "Ann"], ["y", "bad", "Web", "New", "Ann"]], headerRow: 1,
             map: C.guessMap("leads", ["Name", "Created", "Source", "Status", "Owner"]) },
    activities: { rows: [["2025-01-05", "Acme", "Ann", "Call"], ["2025-01-06", "Nobody Inc", "Ann", "Call"]], headerRow: 1,
                  map: C.guessMap("activities", ["Date", "Account", "Rep", "Type"]) },
  }, { "Signed!": "Closed Won" });
  assert.equal(r.model.opps[0].stage, "Closed Won");
  assert.equal(r.model.reps.find((x) => x.name === "Ann").quota_monthly, 50000);
  assert.equal(r.model.leads.length, 1); assert.equal(r.model.leads[0].status, "Converted");
  assert.equal(r.model.acts.length, 1);
  assert.equal(r.notes.length, 0);
  assert.ok(r.warnings.some((w) => /account not found/.test(w)) && r.warnings.some((w) => /lead skipped/.test(w)));
});
