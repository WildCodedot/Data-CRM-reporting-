/* Import dialog: upload Excel -> map columns -> map stage names -> import.
   Standalone mode keeps data in the browser; server mode POSTs it to /api/import. */
(function () {
  const Core = window.CRMImportCore, $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const STANDALONE = typeof window.__crmApplyImport === "function";
  const ROLES = [
    { k: "deals", title: "Deals / Opportunities", req: true, re: /deal|opportun|pipeline|sale/i, hint: "One row per deal. Required." },
    { k: "leads", title: "Leads", re: /lead|prospect/i, hint: "Optional. Enables lead-conversion and lead-source analytics." },
    { k: "activities", title: "Activities (calls, emails, meetings)", re: /activit|touch|interaction|call|task/i, hint: "Optional. Enables at-risk account detection." },
    { k: "reps", title: "Sales reps & quotas", re: /rep|team|user|quota|people/i, hint: "Optional. Enables quota attainment." },
  ];
  let st = null;      // import session state
  let msg = null;     // {type:'err'|'ok', html}

  const dlg = $("importDlg"), body = $("impBody");
  $("importBtn").addEventListener("click", () => { st = null; msg = null; render(); dlg.showModal(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  function render() {
    if (!st) return (body.innerHTML = step1());
    if (st.done) return (body.innerHTML = doneView());
    body.innerHTML = mappingView();
  }

  function step1() {
    return `
      <p>Upload an Excel workbook (<b>.xlsx</b> or <b>.xls</b>) exported from your CRM or kept in your own sheets. You'll match your columns to the dashboard fields in the next step, so your headers don't have to be exactly right.</p>
      ${msg ? `<p class="imp-${msg.type}">${msg.html}</p>` : ""}
      <p><input type="file" id="impFile" accept=".xlsx,.xls,.xlsm,.csv"></p>
      <p class="imp-actions">
        <button type="button" class="ghost" id="impTemplate">Download Excel template</button>
        <button type="button" class="ghost" id="impReset">Switch back to sample data</button>
      </p>
      <p class="imp-note">Your file is read inside your browser${STANDALONE ? " and stored only in this browser" : " and sent only to the CRM server you are running"}. Dates like 05/03/2025 are read as day/month/year. Amounts can include ₹, $, commas, or suffixes such as 2.5L, 1.2Cr, 40k.</p>`;
  }

  function mappingView() {
    const sheets = Object.keys(st.sheets);
    let h = `<p>File: <b>${esc(st.fileName)}</b>. Check that each field points at the right column. Fields marked * are required.</p>`;
    if (msg) h += `<p class="imp-${msg.type}">${msg.html}</p>`;
    for (const r of ROLES) {
      const sel = st.sel[r.k], sh = sel.sheet ? st.sheets[sel.sheet] : null;
      h += `<fieldset><legend>${r.title}${r.req ? " *" : ""}</legend><p class="imp-note">${r.hint}</p>
        <label>Sheet <select data-sheet="${r.k}">${r.req ? "" : '<option value="">— not importing —</option>'}${sheets.map((n) => `<option ${n === sel.sheet ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;
      if (sh) {
        h += ` <span class="imp-note">${sh.rows.length} data rows</span><div class="map">` +
          Core.FIELDS[r.k].map((f) => `<label>${f.label}${f.req ? " *" : ""}
            <select data-role="${r.k}" data-field="${f.k}"><option value="-1">— not in my file —</option>${sh.headers.map((c, i) =>
              `<option value="${i}" ${sel.map[f.k] === i ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>`).join("") + "</div>";
      }
      h += "</fieldset>";
    }
    const ds = st.sel.deals;
    if (ds.sheet && ds.map.stage >= 0) {
      const vals = Core.distinct(st.sheets[ds.sheet].rows, ds.map.stage);
      for (const [v] of vals) if (!st.stageMap[v]) st.stageMap[v] = Core.guessStage(v);
      h += `<fieldset><legend>Match your stage names to CRM stages</legend>
        <p class="imp-note">“Closed Won” counts as revenue, “Closed Lost” counts against win rate, the other four are open pipeline (weighted 10 / 25 / 50 / 75%).</p>
        <div class="map">${vals.slice(0, 40).map(([v, n]) => `<label>${esc(v)} <span class="imp-note">(${n} deals)</span>
          <select data-stage="${esc(v)}">${Core.STAGES.map((s) => `<option ${st.stageMap[v] === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>`).join("")}</div>
        ${vals.length > 40 ? `<p class="imp-note">Showing the 40 most common of ${vals.length} stage names; the rest are matched automatically.</p>` : ""}</fieldset>`;
    }
    return h + `<p class="imp-actions"><button type="button" id="impRun">Import data</button>
      <button type="button" class="ghost" id="impBack">Choose another file</button></p>
      <p class="imp-note">Importing replaces the sample data (or your previous import).</p>`;
  }

  function doneView() {
    const r = st.result, m = r.model;
    return `<p class="imp-ok"><b>Import complete.</b></p>
      <ul><li>${m.opps.length} deals across ${m.accounts.length} accounts</li><li>${m.reps.length} sales reps</li>
      <li>${m.leads.length} leads, ${m.acts.length} activities</li></ul>
      ${r.skippedDeals ? `<p class="imp-err">${r.skippedDeals} deal row(s) were skipped (see below).</p>` : ""}
      ${r.warnings.length ? `<p><b>Things to check</b></p><ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      ${r.notes.length ? `<ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      <p class="imp-note">The date range was set to cover your data. Forecast and “at-risk” use today's date, so historical-only data will show an empty forecast.</p>
      <p class="imp-actions"><button type="button" id="impDone">View dashboard</button></p>`;
  }

  function autoAssign() {
    const used = new Set(), names = Object.keys(st.sheets);
    st.sel = {};
    for (const r of ROLES) {
      let sheet = names.find((n) => !used.has(n) && r.re.test(n)) || "";
      if (!sheet && r.k === "deals") sheet = names.find((n) => !used.has(n)) || names[0];
      if (sheet) used.add(sheet);
      st.sel[r.k] = { sheet, map: sheet ? Core.guessMap(r.k, st.sheets[sheet].headers) : {} };
    }
  }

  async function loadFile(f) {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const sheets = {};
      for (const n of wb.SheetNames) { const p = Core.parseSheet(XLSX, wb.Sheets[n]); if (p.headers.length) sheets[n] = p; }
      if (!Object.keys(sheets).length) throw new Error("No sheets with a header row and data were found.");
      st = { fileName: f.name, sheets, stageMap: {}, sel: {} };
      msg = null; autoAssign();
    } catch (e) { st = null; msg = { type: "err", html: "Could not read that file: " + esc(e.message) }; }
    render();
  }

  async function run() {
    const need = Core.FIELDS.deals.filter((f) => f.req && !(st.sel.deals.map[f.k] >= 0));
    if (need.length) { msg = { type: "err", html: "Deals sheet: please choose a column for " + need.map((f) => `<b>${f.label}</b>`).join(", ") + "." }; return render(); }
    const sel = {};
    for (const r of ROLES) {
      const s = st.sel[r.k]; if (!s.sheet) continue;
      const miss = Core.FIELDS[r.k].filter((f) => f.req && !(s.map[f.k] >= 0));
      if (miss.length) { msg = { type: "err", html: `${r.title}: please choose a column for ${miss.map((f) => `<b>${f.label}</b>`).join(", ")}, or set the sheet to “not importing”.` }; return render(); }
      sel[r.k] = { rows: st.sheets[s.sheet].rows, headerRow: st.sheets[s.sheet].headerRow, map: s.map };
    }
    const result = Core.buildModel(sel, st.stageMap);
    if (!result.model.opps.length) {
      msg = { type: "err", html: `No deals could be imported (${result.skippedDeals} rows skipped). ${result.warnings.map(esc).join("; ")}` }; return render();
    }
    try {
      if (STANDALONE) window.__crmApplyImport(result.model);
      else {
        const res = await fetch("/api/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(result.model) });
        if (!res.ok) throw new Error(await res.text());
      }
    } catch (e) { msg = { type: "err", html: "Import failed: " + esc(e.message) }; return render(); }
    st.result = result; st.done = true; msg = null; render();
    await refreshDashboard(result.range);
  }

  async function refreshDashboard(range) {
    const reps = await (await fetch("/api/reps")).json();
    $("owner").innerHTML = '<option value="">All reps</option>' + reps.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join("");
    if (range && range.start) { $("start").value = range.start; $("end").value = range.end; }
    else { const e = new Date(), s = new Date(); s.setDate(e.getDate() - 365); $("start").value = s.toISOString().slice(0, 10); $("end").value = e.toISOString().slice(0, 10); }
    $("preset").value = "";
    await load();
  }

  function template() {
    const wb = XLSX.utils.book_new(), add = (n, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
    add("Deals", [["Deal Name", "Company", "Sales Rep", "Stage", "Amount", "Created Date", "Expected Close", "Closed Date", "Lead Source", "Industry", "Company Size", "Region"],
      ["Website revamp", "Acme Pvt Ltd", "Asha Rao", "Closed Won", 250000, "05/01/2025", "20/02/2025", "18/02/2025", "Referral", "Software", "Mid-Market", "South"],
      ["CRM rollout", "Globex India", "Kabir Shah", "Negotiation", 480000, "12/03/2025", "30/06/2025", "", "Webinar", "Finance", "Enterprise", "West"]]);
    add("Leads", [["Name", "Email", "Created Date", "Lead Source", "Status", "Owner", "Converted Date"],
      ["Meera Iyer", "meera@example.com", "02/01/2025", "Website", "Converted", "Asha Rao", "15/01/2025"]]);
    add("Activities", [["Date", "Company", "Sales Rep", "Type"], ["10/01/2025", "Acme Pvt Ltd", "Asha Rao", "Call"]]);
    add("Reps", [["Name", "Monthly Quota", "Region"], ["Asha Rao", 400000, "South"], ["Kabir Shah", 500000, "West"]]);
    XLSX.writeFile(wb, "CRM-import-template.xlsx");
  }

  body.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "impFile" && t.files[0]) return loadFile(t.files[0]);
    if (t.dataset.sheet !== undefined) {
      const k = t.dataset.sheet, sheet = t.value;
      st.sel[k] = { sheet, map: sheet ? Core.guessMap(k, st.sheets[sheet].headers) : {} }; msg = null; return render();
    }
    if (t.dataset.field) { msg = null; st.sel[t.dataset.role].map[t.dataset.field] = +t.value; if (t.dataset.role === "deals" && t.dataset.field === "stage") st.stageMap = {}; return render(); }
    if (t.dataset.stage !== undefined) st.stageMap[t.dataset.stage] = t.value;
  });
  body.addEventListener("click", async (e) => {
    const id = e.target.id;
    if (id === "impTemplate") template();
    else if (id === "impRun") run();
    else if (id === "impBack") { st = null; msg = null; render(); }
    else if (id === "impDone") dlg.close();
    else if (id === "impReset") {
      if (STANDALONE) window.__crmReset(); else await fetch("/api/import/reset", { method: "POST" });
      msg = { type: "ok", html: "Sample data restored." }; render(); refreshDashboard(null);
    }
  });
  $("impClose").addEventListener("click", () => dlg.close());
})();
