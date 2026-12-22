# CRM Analytics & Reporting

A CRM with an advanced analytics and reporting layer: sales KPIs, pipeline funnel, revenue trends,
weighted forecasting, rep leaderboard with quota attainment, lead-source ROI, segment breakdowns,
at-risk account detection, and CSV report exports.

## Quick start

**Easiest (no install): open `dist/crm-analytics.html`** by double-clicking it. It is one self-contained
file (charts and data engine included) and works offline. Rebuild it with `python build_standalone.py`.

**Full version with Python backend:**
```bash
pip install -r requirements.txt     # Python 3.8+
python run.py                       # starts the server and opens http://127.0.0.1:8000
# or: uvicorn app.main:app --reload   (API docs at /docs)
pytest                              # 19 Python tests
node --test tests/import_core.test.js   # 6 import tests (needs Node 18+)
python -m app.seed                  # re-generate demo data any time
```
Troubleshooting: if `pip` is not found use `python -m pip`; on Windows use `py` instead of `python`;
if port 8000 is busy, change `PORT` in `run.py`.

## Importing your own data from Excel

Click **Import Excel** in the dashboard header and choose your `.xlsx` / `.xls` file.

1. **Sheets:** the Deals sheet is required. Leads, Activities and Reps (with monthly quotas) are optional and unlock lead-source analytics, at-risk accounts and quota attainment. Sheets are matched by name and you can change them.
2. **Columns:** headers are auto-matched (e.g. "Customer" → Account, "Deal Value (INR)" → Amount, "Opportunity Owner" → Rep). A title row above the header is skipped. Fix any wrong guess from the dropdown.
3. **Stages:** your stage names ("Closed - Won", "Contract Sent", …) are matched to the six CRM stages. Change any guess.
4. **Result:** a summary shows what was imported and which rows were skipped (with their Excel row numbers) and why.

Required deal columns: Account/Company, Stage, Amount, Created date. Dates are read day-first (05/03/2025 = 5 March), Excel date cells and `2025-03-05` also work. Amounts may contain ₹ / $ / commas or suffixes like `2.5L`, `1.2Cr`, `40k`. Use **Download Excel template** in the dialog for a ready-made layout, and **Switch back to sample data** to undo.

Where the data goes: the no-install file keeps it in your browser only (it persists across reloads on that browser). The Python version stores it in `crm.db` via `POST /api/import`.

## What it measures

| Metric | Definition |
|---|---|
| Revenue won | Sum of `Closed Won` amounts with `closed_at` inside the selected range |
| Win rate | won / (won + lost) in range |
| Avg sales cycle | mean days from `created_at` to `closed_at` on won deals |
| Open pipeline | Sum of deals in Prospecting → Negotiation (current, not date-filtered) |
| Weighted forecast | Open amount × stage probability (10 / 25 / 50 / 75 %), bucketed by expected-close month; overdue deals roll into the current month |
| Quota attainment | Revenue won ÷ (monthly quota × months in range) |
| Lead conversion | Converted leads ÷ leads created in range |
| At-risk accounts | Has lifetime value or open pipeline but no activity in N days (default 60), ranked by value at stake |

Stage probabilities live in `app/db.py` (`STAGE_PROB`); tune them to your own historical conversion.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/dashboard?start&end&owner_id` | Everything the dashboard shows, in one call |
| `GET /api/segments?by=industry\|size\|region` | Revenue by account segment |
| `GET /api/at-risk?inactive_days=60` | At-risk accounts |
| `GET /api/reports/{leaderboard,lead_sources,revenue_trend,forecast,at_risk,opportunities}.csv` | CSV exports |
| `GET/POST /api/opportunities`, `PATCH /api/opportunities/{id}/stage` | Manage deals (closing a deal stamps `closed_at`, so analytics update immediately) |
| `POST /api/leads`, `POST /api/leads/{id}/convert` | Manage leads |
| `GET /api/accounts?q=`, `GET /api/reps` | Lookups |
| `POST /api/import`, `POST /api/import/reset` | Replace all data with an imported model / restore sample data |

## Layout

```
app/db.py          schema, stages, stage probabilities
app/seed.py        reproducible demo data (6 reps, 120 accounts, 420 deals, 800 leads)
app/analytics.py   all metrics, pure functions over a sqlite connection
app/main.py        FastAPI routes + CSV reports
app/static/        dashboard, Excel import dialog (import-core.js = parsing logic, import-ui.js = dialog) (Chart.js bundled locally in static/vendor, no internet needed)
tests/             hand-computed analytics tests + API tests
```

## Notes / next steps

- Demo data is synthetic until you import your own Excel data.
- No authentication yet; add it (and per-rep row-level access) before exposing this beyond localhost.
- SQLite is fine for demo scale; the SQL is standard and ports to Postgres with minor changes.
- Ideas: stage-history table for true stage-to-stage conversion rates, cohort retention, scheduled email reports, churn scoring.
