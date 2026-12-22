const $ = (id) => document.getElementById(id);
const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const compact = (n) => "₹" + new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n || 0);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const C = { blue: "#2f6fed", red: "#e5484d", teal: "#12a594", amber: "#f5a623", grey: "#98a2b3" };
const charts = {};

function iso(d) { return d.toISOString().slice(0, 10); }
function setRange(days) {
  if (days === "all") { $("start").value = "2000-01-01"; $("end").value = "2099-12-31"; return; }
  const e = new Date(), s = new Date(); s.setDate(e.getDate() - days);
  $("start").value = iso(s); $("end").value = iso(e);
}

function draw(id, config) {
  charts[id]?.destroy();
  charts[id] = new Chart($(id), config);
}
const axisMoney = { ticks: { callback: (v) => compact(v) }, beginAtZero: true };

function renderKpis(k) {
  const items = [
    ["Revenue won", money(k.revenue_won)], ["Open pipeline", money(k.open_pipeline_amount)],
    ["Win rate", k.win_rate + "%"], ["Avg deal size", money(k.avg_deal_size)],
    ["Avg sales cycle", k.avg_sales_cycle_days + " days"], ["Deals won / lost", `${k.deals_won} / ${k.deals_lost}`],
    ["New leads", k.new_leads], ["Lead conversion", k.lead_conversion_rate + "%"],
  ];
  $("kpis").innerHTML = items.map(([l, v]) => `<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${l}</div></div>`).join("");
}

function table(id, cols, rows) {
  $(id).innerHTML = "<thead><tr>" + cols.map((c) => `<th>${c[0]}</th>`).join("") + "</tr></thead><tbody>" +
    rows.map((r) => "<tr>" + cols.map((c) => `<td>${c[1](r)}</td>`).join("") + "</tr>").join("") + "</tbody>";
}

function render(d) {
  renderKpis(d.kpis);

  draw("trend", { type: "bar", data: {
      labels: d.revenue_trend.map((r) => r.month),
      datasets: [
        { label: "Won", data: d.revenue_trend.map((r) => r.won), backgroundColor: C.teal },
        { label: "Lost", data: d.revenue_trend.map((r) => r.lost), backgroundColor: C.red },
      ] }, options: { scales: { y: axisMoney }, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${money(c.raw)}` } } } } });

  const open = d.funnel;
  draw("funnel", { type: "bar", data: {
      labels: open.map((r) => r.stage),
      datasets: [{ label: "Amount", data: open.map((r) => r.amount),
        backgroundColor: [C.grey, C.grey, C.amber, C.amber, C.teal, C.red] }] },
    options: { indexAxis: "y", plugins: { legend: { display: false },
      tooltip: { callbacks: { label: (c) => `${money(c.raw)} · ${open[c.dataIndex].count} deals` } } },
      scales: { x: axisMoney } } });

  draw("forecast", { type: "bar", data: {
      labels: d.forecast.map((r) => r.month),
      datasets: [
        { label: "Weighted", data: d.forecast.map((r) => r.weighted), backgroundColor: C.blue },
        { label: "Unweighted pipeline", data: d.forecast.map((r) => r.pipeline), backgroundColor: C.grey + "88" },
      ] }, options: { scales: { y: axisMoney } } });

  draw("segments", { type: "doughnut", data: {
      labels: d.segments.map((r) => r.segment),
      datasets: [{ data: d.segments.map((r) => r.revenue),
        backgroundColor: ["#2f6fed", "#12a594", "#f5a623", "#e5484d", "#8e4ec6", "#0091ff", "#98a2b3"] }] },
    options: { plugins: { tooltip: { callbacks: { label: (c) => `${c.label}: ${money(c.raw)}` } } } } });

  const maxRev = Math.max(1, ...d.leaderboard.map((r) => r.revenue));
  table("leaderboard", [
    ["Rep", (r) => esc(r.name)], ["Region", (r) => esc(r.region)],
    ["Revenue", (r) => `<span class="bar" style="width:${Math.round(60 * r.revenue / maxRev)}px"></span>${money(r.revenue)}`],
    ["Quota attainment", (r) => r.quota ? `<span class="${r.quota_attainment_pct >= 100 ? "good" : r.quota_attainment_pct < 60 ? "bad" : ""}">${r.quota_attainment_pct}%</span>` : "—"],
    ["Win rate", (r) => r.win_rate + "%"], ["Open pipeline", (r) => money(r.open_pipeline)], ["Activities", (r) => r.activities],
  ], d.leaderboard);

  table("sources", [
    ["Source", (r) => esc(r.source)], ["Leads", (r) => r.leads], ["Converted", (r) => r.converted],
    ["Lead conv.", (r) => r.lead_conversion_rate + "%"], ["Deals won", (r) => r.deals_won],
    ["Win rate", (r) => r.win_rate + "%"], ["Revenue", (r) => money(r.revenue)],
  ], d.lead_sources);

  table("atrisk", [
    ["Account", (r) => esc(r.name)], ["Industry", (r) => esc(r.industry)], ["Owner", (r) => esc(r.owner)],
    ["Last activity", (r) => esc(r.last_activity || "never")],
    ["Days inactive", (r) => `<span class="bad">${r.days_inactive ?? "—"}</span>`],
    ["Lifetime value", (r) => money(r.lifetime_value)], ["Open pipeline", (r) => money(r.open_pipeline)],
  ], d.at_risk);
}

async function load() {
  const p = new URLSearchParams({ start: $("start").value, end: $("end").value });
  if ($("owner").value) p.set("owner_id", $("owner").value);
  const res = await fetch("/api/dashboard?" + p);
  if (!res.ok) { alert("Failed to load: " + (await res.text())); return; }
  render(await res.json());
}

document.querySelectorAll(".export").forEach((a) => a.addEventListener("click", () => {
  const p = new URLSearchParams({ start: $("start").value, end: $("end").value });
  if (window.exportReport) return window.exportReport(a.dataset.report, $("start").value, $("end").value);
  location.href = `/api/reports/${a.dataset.report}.csv?${p}`;
}));
$("filters").addEventListener("submit", (e) => { e.preventDefault(); load(); });
$("preset").addEventListener("change", (e) => { if (e.target.value) { setRange(e.target.value === "all" ? "all" : +e.target.value); load(); } });

(async () => {
  setRange(window.__crmIsImported && window.__crmIsImported() ? "all" : 365);
  if ($("start").value === "2000-01-01") $("preset").value = "all";
  const reps = await (await fetch("/api/reps")).json();
  $("owner").insertAdjacentHTML("beforeend", reps.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join(""));
  load();
})();
