/* Import core (no DOM): turns rows from Excel sheets into the CRM data model.
   Works in the browser (window.CRMImportCore) and in Node (module.exports) for tests. */
(function (root) {
  const norm = (s) => String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const STAGES = ["Prospecting", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"];

  // Field definitions per sheet type. `req` fields must be mapped; `syn` = header names we recognise.
  const FIELDS = {
    deals: [
      { k: "account", label: "Account / Company", req: true, syn: ["account", "account name", "company", "company name", "customer", "client", "organization", "organisation"] },
      { k: "stage", label: "Stage", req: true, syn: ["stage", "deal stage", "pipeline stage", "sales stage", "status", "deal status"] },
      { k: "amount", label: "Amount", req: true, syn: ["amount", "deal amount", "deal value", "value", "revenue", "deal size", "price", "total"] },
      { k: "created", label: "Created date", req: true, syn: ["created", "created date", "created at", "create date", "created on", "date created", "open date", "opened"] },
      { k: "owner", label: "Owner / Sales rep", syn: ["owner", "opportunity owner", "deal owner", "account owner", "sales rep", "rep", "salesperson", "sales person", "assigned to", "sales owner"] },
      { k: "name", label: "Deal name", syn: ["deal name", "opportunity name", "opportunity", "deal", "title", "name"] },
      { k: "source", label: "Lead source", syn: ["source", "lead source", "channel", "origin"] },
      { k: "expected", label: "Expected close date", syn: ["expected close", "expected close date", "close date", "expected", "forecast close", "target close"] },
      { k: "closed", label: "Closed date (won/lost)", syn: ["closed", "closed date", "closed at", "actual close", "actual close date", "won date", "closed on"] },
      { k: "industry", label: "Industry", syn: ["industry", "sector", "vertical"] },
      { k: "size", label: "Company size", syn: ["company size", "size", "segment", "account size", "tier"] },
      { k: "region", label: "Region", syn: ["region", "territory", "zone", "state", "area"] },
    ],
    leads: [
      { k: "created", label: "Created date", req: true, syn: ["created", "created date", "created at", "date created", "lead date", "date"] },
      { k: "source", label: "Lead source", syn: ["source", "lead source", "channel", "origin"] },
      { k: "status", label: "Status (Converted / New…)", syn: ["status", "lead status", "stage"] },
      { k: "owner", label: "Owner / Sales rep", syn: ["owner", "lead owner", "sales rep", "rep", "assigned to"] },
      { k: "name", label: "Lead name", syn: ["lead name", "name", "full name", "contact"] },
      { k: "email", label: "Email", syn: ["email", "email address", "e mail"] },
      { k: "converted", label: "Converted date", syn: ["converted", "converted date", "conversion date", "converted on"] },
    ],
    activities: [
      { k: "date", label: "Activity date", req: true, syn: ["date", "activity date", "occurred at", "occurred", "created", "due date", "completed"] },
      { k: "account", label: "Account / Company", req: true, syn: ["account", "account name", "company", "customer", "client"] },
      { k: "rep", label: "Sales rep", syn: ["rep", "sales rep", "owner", "assigned to", "user", "salesperson"] },
      { k: "type", label: "Type (call / email…)", syn: ["type", "activity type", "activity", "subject", "kind"] },
    ],
    reps: [
      { k: "name", label: "Rep name", req: true, syn: ["name", "rep", "rep name", "sales rep", "salesperson", "employee", "user"] },
      { k: "quota", label: "Monthly quota", syn: ["monthly quota", "quota", "target", "monthly target", "quota monthly"] },
      { k: "region", label: "Region", syn: ["region", "territory", "zone"] },
    ],
  };

  function guessMap(role, headers) {
    const H = headers.map(norm), used = new Set(), map = {};
    const order = [...FIELDS[role]].sort((a, b) => (b.req ? 1 : 0) - (a.req ? 1 : 0));
    for (const f of order) {
      let idx = -1;
      for (const s of f.syn) { const i = H.findIndex((h, j) => !used.has(j) && h === s); if (i >= 0) { idx = i; break; } }
      if (idx < 0) for (const s of f.syn) {
        if (s.length < 5) continue;
        const i = H.findIndex((h, j) => !used.has(j) && h && h.includes(s)); if (i >= 0) { idx = i; break; }
      }
      map[f.k] = idx; if (idx >= 0) used.add(idx);
    }
    return map;
  }

  function guessStage(text) {
    const s = norm(text);
    if (/\b(lost|loss|dead|declined|disqualified|churned|rejected)\b/.test(s)) return "Closed Lost";
    if (/\b(won|win|booked|signed)\b/.test(s)) return "Closed Won";
    if (/negotiat|contract|commit|verbal|final|decision|closing/.test(s)) return "Negotiation";
    if (/proposal|quote|quotation|demo|present|bid/.test(s)) return "Proposal";
    if (/qualif|discover|contacted|meeting|interest|nurtur/.test(s)) return "Qualification";
    return "Prospecting";
  }

  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function mk(y, m, d) {
    if (y < 1990 || y > 2100) return null;
    const t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    return t.toISOString().slice(0, 10);
  }
  /** Excel serials, yyyy-mm-dd, dd/mm/yyyy (day first, the Indian/UK convention), "5 Mar 2025", "Mar 5, 2025". */
  function toISO(v) {
    if (v == null || v === "") return null;
    if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 10);
    if (typeof v === "number") return v > 20000 && v < 80000 ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : null;
    const s = String(v).trim(); let m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return mk(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/))) {
      let d = +m[1], mo = +m[2], y = +m[3]; if (y < 100) y += 2000;
      if (mo > 12 && d <= 12) [d, mo] = [mo, d];
      return mk(y, mo, d);
    }
    if ((m = s.match(/^(\d{1,2})[ \-]([A-Za-z]{3})[a-z]*[ ,\-]+(\d{2,4})/)) && MON[m[2].toLowerCase()]) return mk(+m[3] < 100 ? +m[3] + 2000 : +m[3], MON[m[2].toLowerCase()], +m[1]);
    if ((m = s.match(/^([A-Za-z]{3})[a-z]* (\d{1,2}),? (\d{4})/)) && MON[m[1].toLowerCase()]) return mk(+m[3], MON[m[1].toLowerCase()], +m[2]);
    return null;
  }

  /** Numbers, "₹1,50,000", "$12,500.50", "2.5L", "1.2 Cr", "40k". */
  function toNum(v) {
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (v == null) return null;
    let s = String(v).trim(); if (!s) return null;
    let mult = 1; const m = s.match(/([\d.,]+)\s*(k|l|lac|lacs|lakh|lakhs|cr|crore|crores|m|mn)\s*$/i);
    if (m) { mult = { k: 1e3, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7, m: 1e6, mn: 1e6 }[m[2].toLowerCase()]; s = m[1]; }
    const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
    const n = parseFloat(s.replace(/[^0-9.]/g, ""));
    return isNaN(n) ? null : (neg ? -n : n) * mult;
  }

  const cell = (row, idx) => (idx >= 0 && idx < row.length ? row[idx] : "");
  const text = (v) => String(v == null ? "" : v).trim();
  const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

  /** Header row = first row with at least two non-empty cells. */
  function parseSheet(XLSX, ws) {
    const all = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true, blankrows: false });
    const h = all.findIndex((r) => r.filter((c) => text(c) !== "").length >= 2);
    if (h < 0) return { headers: [], rows: [] };
    const headers = all[h].map((c, i) => text(c) || `Column ${i + 1}`);
    return { headers, rows: all.slice(h + 1).filter((r) => r.some((c) => text(c) !== "")), headerRow: h + 1 };
  }

  function distinct(rows, idx) {
    const m = new Map();
    for (const r of rows) { const v = text(cell(r, idx)); if (v) m.set(v, (m.get(v) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  /** sel = { deals:{rows,map,headerRow}, leads?, activities?, reps? }, stageMap = { rawStageText: stageName } */
  function buildModel(sel, stageMap) {
    const warn = {}, bad = (key, msg, rowNo) => { (warn[key] = warn[key] || { msg, n: 0, rows: [] }).n++; if (warn[key].rows.length < 5) warn[key].rows.push(rowNo); };
    const reps = [], repIdx = new Map(), accounts = [], accIdx = new Map(), opps = [], leads = [], acts = [];
    const repId = (name, extra) => {
      const nm = text(name) || "Unassigned", k = nm.toLowerCase();
      if (!repIdx.has(k)) { const r = { id: reps.length + 1, name: nm, region: "", quota_monthly: 0 }; reps.push(r); repIdx.set(k, r); }
      const r = repIdx.get(k); if (extra) Object.assign(r, extra); return r.id;
    };

    if (sel.reps) for (const [i, row] of sel.reps.rows.entries()) {
      const nm = text(cell(row, sel.reps.map.name)); if (!nm) continue;
      const q = toNum(cell(row, sel.reps.map.quota));
      repId(nm, { quota_monthly: q > 0 ? q : 0, region: text(cell(row, sel.reps.map.region)) });
    }

    const d = sel.deals, dm = d.map; let minD = null, maxD = null;
    const track = (iso) => { if (iso) { if (!minD || iso < minD) minD = iso; if (!maxD || iso > maxD) maxD = iso; } };
    for (const [i, row] of d.rows.entries()) {
      const rowNo = i + (d.headerRow || 1) + 1;
      const acct = text(cell(row, dm.account)), rawStage = text(cell(row, dm.stage));
      const amount = toNum(cell(row, dm.amount)), created = toISO(cell(row, dm.created));
      if (!acct) { bad("noacct", "missing account/company", rowNo); continue; }
      if (!rawStage) { bad("nostage", "missing stage", rowNo); continue; }
      if (amount == null || amount < 0) { bad("noamt", "missing or invalid amount", rowNo); continue; }
      if (!created) { bad("nodate", "missing or unreadable created date", rowNo); continue; }
      const stage = (stageMap && stageMap[rawStage]) || guessStage(rawStage);
      const owner = repId(dm.owner >= 0 ? cell(row, dm.owner) : "");
      const key = acct.toLowerCase();
      if (!accIdx.has(key)) {
        const a = { id: accounts.length + 1, name: acct, industry: text(cell(row, dm.industry)) || "Unknown", size: text(cell(row, dm.size)) || "Unknown",
          region: text(cell(row, dm.region)) || "Unknown", owner_id: owner, created_at: created };
        accounts.push(a); accIdx.set(key, a);
      } else { const a = accIdx.get(key); if (created < a.created_at) a.created_at = created; }
      const expected = toISO(cell(row, dm.expected));
      let closedAt = null;
      if (stage.startsWith("Closed")) {
        closedAt = toISO(cell(row, dm.closed)) || expected;
        if (!closedAt) { closedAt = created; bad("noclose", "closed deal without a close date (used created date)", rowNo); }
        if (closedAt < created) bad("order", "closed date is before created date", rowNo);
      }
      opps.push({ id: opps.length + 1, name: text(cell(row, dm.name)) || `Deal ${opps.length + 1}`, account_id: accIdx.get(key).id, owner_id: owner,
        stage, amount, source: text(cell(row, dm.source)) || "Unknown", created_at: created,
        expected_close: expected || closedAt || addDays(created, 45), closed_at: closedAt });
      track(created); track(closedAt);
    }

    if (sel.leads) {
      const m = sel.leads.map;
      for (const [i, row] of sel.leads.rows.entries()) {
        const rowNo = i + (sel.leads.headerRow || 1) + 1, created = toISO(cell(row, m.created));
        if (!created) { bad("leaddate", "lead skipped: missing or unreadable created date", rowNo); continue; }
        const st = text(cell(row, m.status)), conv = /convert|qualified lead|\bwon\b/i.test(st);
        leads.push({ id: leads.length + 1, name: text(cell(row, m.name)), email: text(cell(row, m.email)), source: text(cell(row, m.source)) || "Unknown",
          status: conv ? "Converted" : st || "New", owner_id: repId(m.owner >= 0 ? cell(row, m.owner) : ""), created_at: created,
          converted_at: conv ? toISO(cell(row, m.converted)) : null });
        track(created);
      }
    }

    if (sel.activities) {
      const m = sel.activities.map;
      for (const [i, row] of sel.activities.rows.entries()) {
        const rowNo = i + (sel.activities.headerRow || 1) + 1, date = toISO(cell(row, m.date)), acct = accIdx.get(text(cell(row, m.account)).toLowerCase());
        if (!date) { bad("actdate", "activity skipped: unreadable date", rowNo); continue; }
        if (!acct) { bad("actacct", "activity skipped: account not found in deals", rowNo); continue; }
        acts.push({ type: text(cell(row, m.type)) || "Activity", rep_id: m.rep >= 0 && text(cell(row, m.rep)) ? repId(cell(row, m.rep)) : acct.owner_id,
          account_id: acct.id, occurred_at: date });
      }
    }

    const warnings = Object.values(warn).map((w) => `${w.n} row(s) ${w.msg}${w.rows.length ? ` (e.g. sheet row ${w.rows.join(", ")})` : ""}`);
    const skipped = (d.rows.length - opps.length);
    return { model: { reps, accounts, opps, leads, acts }, warnings, skippedDeals: skipped,
      range: { start: minD || null, end: maxD || null },
      notes: [!sel.activities ? "No Activities sheet was imported, so the “at-risk accounts” list will show accounts as never contacted. Import activities for a meaningful list." : null,
        !reps.some((r) => r.quota_monthly > 0) ? "No rep quotas were provided, so quota attainment shows “—”. Add a Reps sheet with a monthly quota to enable it." : null].filter(Boolean) };
  }

  const api = { FIELDS, STAGES, guessMap, guessStage, toISO, toNum, parseSheet, distinct, buildModel };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CRMImportCore = api;
})(typeof window !== "undefined" ? window : globalThis);
