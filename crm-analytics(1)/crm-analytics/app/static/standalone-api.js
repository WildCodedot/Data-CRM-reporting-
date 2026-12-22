/* Standalone mode: replaces the Python backend with an in-browser data set + analytics engine,
   so the dashboard works by simply opening the HTML file (no server, no install). Mirrors app/analytics.py. */
(function () {
  const STAGES = ["Prospecting", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"];
  const OPEN = STAGES.slice(0, 4);
  const PROB = { Prospecting: .1, Qualification: .25, Proposal: .5, Negotiation: .75, "Closed Won": 1, "Closed Lost": 0 };
  const INDUSTRIES = ["Software", "Healthcare", "Finance", "Retail", "Manufacturing", "Education", "Logistics"];
  const SIZES = ["SMB", "Mid-Market", "Enterprise"], REGIONS = ["North", "South", "East", "West"];
  const SOURCES = ["Website", "Referral", "Webinar", "Cold Outreach", "Partner", "Trade Show"];
  const SRC_WIN = { Website: .28, Referral: .45, Webinar: .30, "Cold Outreach": .12, Partner: .38, "Trade Show": .22 };
  const SIZE_AMT = { SMB: [3e3, 2e4], "Mid-Market": [2e4, 8e4], Enterprise: [8e4, 3e5] };
  const REP_NAMES = ["Aarav Mehta", "Priya Nair", "Rohan Gupta", "Sneha Iyer", "Vikram Rao", "Ananya Das"];
  const CA = ["Blue", "Nova", "Apex", "Zen", "Orbit", "Prime", "Vertex", "Lumen", "Cobalt", "Delta", "Sigma", "Atlas"];
  const CB = ["Systems", "Labs", "Health", "Logistics", "Retail", "Capital", "Works", "Networks", "Foods", "Edu"];

  // ---- deterministic RNG (mulberry32) ----
  let seed = 42;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const wpick = (arr, w) => { let r = rnd() * w.reduce((a, b) => a + b), i = 0; for (; i < w.length - 1; i++) { r -= w[i]; if (r < 0) break; } return arr[i]; };

  const DAY = 864e5;
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const iso = (d) => d.toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(d.getTime() + n * DAY);
  const diff = (a, b) => Math.round((new Date(a) - new Date(b)) / DAY);
  const start0 = addDays(today, -540);

  // ---- generate data ----
  let reps = REP_NAMES.map((name, i) => ({ id: i + 1, name, region: REGIONS[(i + 1) % 4], quota_monthly: pick([6e4, 8e4, 1e5]) }));
  let accounts = [];
  for (let i = 1; i <= 120; i++) {
    const created = addDays(start0, ri(0, 500));
    accounts.push({ id: i, name: `${pick(CA)} ${pick(CB)} ${i}`, industry: pick(INDUSTRIES),
      size: wpick(SIZES, [.5, .35, .15]), region: pick(REGIONS), owner_id: pick(reps).id, created });
  }
  let opps = [];
  for (let id = 1; id <= 420; id++) {
    const a = pick(accounts);
    let created = addDays(a.created > start0 ? a.created : start0, ri(0, 480));
    if (created > today) created = addDays(today, -ri(0, 30));
    const src = pick(SOURCES), [lo, hi] = SIZE_AMT[a.size];
    const amount = Math.round((lo + rnd() * (hi - lo)) / 100) * 100;
    const cycle = a.size === "Enterprise" ? ri(45, 200) : ri(14, 120);
    const close = addDays(created, cycle);
    let stage, closed_at = null;
    if (close <= today) { stage = rnd() < SRC_WIN[src] ? "Closed Won" : "Closed Lost"; closed_at = iso(close); }
    else stage = wpick(OPEN, [.3, .3, .25, .15]);
    opps.push({ id, account_id: a.id, owner_id: pick(reps).id, stage, amount, source: src,
      created_at: iso(created), expected_close: iso(close), closed_at });
  }
  let leads = [];
  for (let id = 1; id <= 800; id++) {
    const created = addDays(start0, ri(0, 539)), src = pick(SOURCES);
    const conv = rnd() < SRC_WIN[src] * .8;
    leads.push({ id, source: src, status: conv ? "Converted" : pick(["New", "Contacted", "Unqualified"]),
      owner_id: pick(reps).id, created_at: iso(created) });
  }
  const quiet = new Set(); while (quiet.size < 25) quiet.add(ri(1, 120));
  let acts = [];
  for (const a of accounts) {
    const from = a.created > start0 ? a.created : start0;
    const horizon = quiet.has(a.id) ? addDays(today, -ri(70, 200)) : today;
    const span = Math.round((horizon - from) / DAY);
    if (span <= 0) continue;
    for (let k = ri(3, 25); k > 0; k--) acts.push({ rep_id: pick(reps).id, account_id: a.id, occurred_at: iso(addDays(from, ri(0, span))) });
  }

  // ---- analytics (same definitions as analytics.py) ----
  const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : 0);
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const inR = (d, s, e) => d && d >= s && d <= e;
  const byOwner = (arr, o) => (o ? arr.filter((x) => x.owner_id === o) : arr);

  function kpis(s, e, o) {
    const O = byOwner(opps, o), won = O.filter((x) => x.stage === "Closed Won" && inR(x.closed_at, s, e));
    const lost = O.filter((x) => x.stage === "Closed Lost" && inR(x.closed_at, s, e));
    const open = O.filter((x) => OPEN.includes(x.stage)), L = byOwner(leads, o).filter((x) => inR(x.created_at, s, e));
    const rev = sum(won, (x) => x.amount);
    return { revenue_won: rev, deals_won: won.length, deals_lost: lost.length, win_rate: pct(won.length, won.length + lost.length),
      avg_deal_size: won.length ? Math.round(rev / won.length * 100) / 100 : 0,
      avg_sales_cycle_days: won.length ? Math.round(10 * sum(won, (x) => diff(x.closed_at, x.created_at)) / won.length) / 10 : 0,
      open_pipeline_amount: sum(open, (x) => x.amount), open_pipeline_count: open.length,
      new_leads: L.length, lead_conversion_rate: pct(L.filter((x) => x.status === "Converted").length, L.length) };
  }
  function funnel(o) {
    const O = byOwner(opps, o);
    return STAGES.map((st) => { const r = O.filter((x) => x.stage === st), amt = sum(r, (x) => x.amount);
      return { stage: st, count: r.length, amount: amt, weighted: Math.round(amt * PROB[st] * 100) / 100 }; });
  }
  function trend(s, e, o) {
    const m = {};
    for (const x of byOwner(opps, o)) {
      if (!["Closed Won", "Closed Lost"].includes(x.stage) || !inR(x.closed_at, s, e)) continue;
      const k = x.closed_at.slice(0, 7); m[k] = m[k] || { month: k, won: 0, lost: 0, deals_won: 0, deals_lost: 0 };
      if (x.stage === "Closed Won") { m[k].won += x.amount; m[k].deals_won++; } else { m[k].lost += x.amount; m[k].deals_lost++; }
    }
    const rows = Object.values(m).sort((a, b) => a.month.localeCompare(b.month)); let prev = null;
    for (const r of rows) { r.mom_growth_pct = prev ? Math.round(1000 * (r.won - prev) / prev) / 10 : null; prev = r.won; }
    return rows;
  }
  function forecast(months, o) {
    const keys = [], y = today.getUTCFullYear(), mo = today.getUTCMonth();
    for (let i = 0; i < months; i++) keys.push(`${y + Math.floor((mo + i) / 12)}-${String((mo + i) % 12 + 1).padStart(2, "0")}`);
    const b = Object.fromEntries(keys.map((k) => [k, { month: k, pipeline: 0, weighted: 0, deals: 0 }]));
    for (const x of byOwner(opps, o).filter((x) => OPEN.includes(x.stage))) {
      let k = x.expected_close.slice(0, 7); if (k < keys[0]) k = keys[0];
      if (b[k]) { b[k].pipeline += x.amount; b[k].weighted += x.amount * PROB[x.stage]; b[k].deals++; }
    }
    return keys.map((k) => ({ ...b[k], weighted: Math.round(b[k].weighted * 100) / 100 }));
  }
  function leaderboard(s, e) {
    const months = Math.max(diff(e, s) / 30.4, 1);
    return reps.map((r) => {
      const mine = opps.filter((x) => x.owner_id === r.id);
      const won = mine.filter((x) => x.stage === "Closed Won" && inR(x.closed_at, s, e));
      const lost = mine.filter((x) => x.stage === "Closed Lost" && inR(x.closed_at, s, e));
      const rev = sum(won, (x) => x.amount), quota = r.quota_monthly * months;
      return { ...r, revenue: rev, won: won.length, lost: lost.length,
        open_pipeline: sum(mine.filter((x) => OPEN.includes(x.stage)), (x) => x.amount),
        quota: Math.round(quota * 100) / 100, quota_attainment_pct: pct(rev, quota), win_rate: pct(won.length, won.length + lost.length),
        activities: acts.filter((a) => a.rep_id === r.id && inR(a.occurred_at, s, e)).length };
    }).sort((a, b) => b.revenue - a.revenue);
  }
  function leadSources(s, e) {
    const srcs = [...new Set([...leads.map((x) => x.source), ...opps.map((x) => x.source)])];
    return srcs.map((src) => {
      const L = leads.filter((x) => x.source === src && inR(x.created_at, s, e)), c = L.filter((x) => x.status === "Converted").length;
      const O = opps.filter((x) => x.source === src && inR(x.closed_at, s, e));
      const w = O.filter((x) => x.stage === "Closed Won"), lo = O.filter((x) => x.stage === "Closed Lost");
      return { source: src, leads: L.length, converted: c, lead_conversion_rate: pct(c, L.length), deals_won: w.length,
        win_rate: pct(w.length, w.length + lo.length), revenue: sum(w, (x) => x.amount) };
    }).sort((a, b) => b.revenue - a.revenue);
  }
  function segments(s, e) {
    const inds = [...new Set(accounts.map((a) => a.industry))];
    return inds.map((ind) => {
      const A = accounts.filter((a) => a.industry === ind), ids = new Set(A.map((a) => a.id));
      const w = opps.filter((x) => ids.has(x.account_id) && x.stage === "Closed Won" && inR(x.closed_at, s, e));
      return { segment: ind, accounts: A.length, revenue: sum(w, (x) => x.amount), deals_won: w.length };
    }).sort((a, b) => b.revenue - a.revenue);
  }
  function atRisk(days, limit) {
    const cutoff = iso(addDays(today, -days)), repName = Object.fromEntries(reps.map((r) => [r.id, r.name]));
    return accounts.map((a) => {
      const last = acts.filter((x) => x.account_id === a.id).reduce((m, x) => (x.occurred_at > m ? x.occurred_at : m), "");
      const O = opps.filter((x) => x.account_id === a.id);
      return { id: a.id, name: a.name, industry: a.industry, size: a.size, owner: repName[a.owner_id], last_activity: last || null,
        lifetime_value: sum(O.filter((x) => x.stage === "Closed Won"), (x) => x.amount),
        open_pipeline: sum(O.filter((x) => OPEN.includes(x.stage)), (x) => x.amount),
        days_inactive: last ? diff(iso(today), last) : null };
    }).filter((r) => (!r.last_activity || r.last_activity < cutoff) && (r.lifetime_value > 0 || r.open_pipeline > 0))
      .sort((a, b) => b.lifetime_value + b.open_pipeline - (a.lifetime_value + a.open_pipeline)).slice(0, limit);
  }
  function dashboard(s, e, o) {
    return { range: { start: s, end: e }, kpis: kpis(s, e, o), funnel: funnel(o), revenue_trend: trend(s, e, o),
      forecast: forecast(6, o), leaderboard: leaderboard(s, e), lead_sources: leadSources(s, e),
      segments: segments(s, e), at_risk: atRisk(60, 10) };
  }

  // ---- CSV export ----
  function csv(rows) {
    if (!rows.length) return "";
    const cols = Object.keys(rows[0]), q = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
    return [cols.join(","), ...rows.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n");
  }
  window.exportReport = function (name, s, e) {
    const data = {
      leaderboard: () => leaderboard(s, e), lead_sources: () => leadSources(s, e), revenue_trend: () => trend(s, e),
      forecast: () => forecast(12), at_risk: () => atRisk(60, 500),
      opportunities: () => opps.filter((x) => inR(x.created_at, s, e)),
    }[name]();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv(data)], { type: "text/csv" }));
    a.download = `${name}_${s}_${e}.csv`; document.body.appendChild(a); a.click(); a.remove();
  };

  // ---- fetch shim: the dashboard code calls the same URLs as in server mode ----
  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = async function (url, opts) {
    const u = new URL(String(url), "http://x"), q = u.searchParams, json = (d) => new Response(JSON.stringify(d), { status: 200 });
    if (u.pathname === "/api/reps") return json(reps.map(({ id, name, region, quota_monthly }) => ({ id, name, region, quota_monthly })));
    if (u.pathname === "/api/dashboard") {
      const s = q.get("start"), e = q.get("end");
      if (!s || !e || s > e) return new Response("start must be <= end", { status: 422 });
      return json(dashboard(s, e, q.get("owner_id") ? +q.get("owner_id") : null));
    }
    return realFetch ? realFetch(url, opts) : new Response("not found", { status: 404 });
  };

  // ---- import / persistence ----
  const KEY = "crm_import_v1";
  const sample = { reps, accounts, opps, leads, acts };
  function useModel(m) { reps = m.reps; accounts = m.accounts; opps = m.opps; leads = m.leads; acts = m.acts; }
  window.__crmApplyImport = function (m) {
    useModel(m);
    try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) { /* too large or blocked: data stays for this visit only */ }
  };
  window.__crmReset = function () {
    useModel(sample);
    try { localStorage.removeItem(KEY); } catch (e) {}
  };
  window.__crmIsImported = () => { try { return !!localStorage.getItem(KEY); } catch (e) { return false; } };
  try { const saved = localStorage.getItem(KEY); if (saved) useModel(JSON.parse(saved)); } catch (e) {}
  window.__crmStandalone = { dashboard };
})();
