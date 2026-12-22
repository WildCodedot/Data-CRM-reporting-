"""FastAPI app: CRM CRUD + analytics + CSV reports.  Run: uvicorn app.main:app --reload"""
import csv
import io
import os
import sqlite3
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import analytics
from .db import connect, init_db, STAGES, DB_PATH
from .seed import seed

app = FastAPI(title="CRM Analytics & Reporting", version="1.0.0")
STATIC = os.path.join(os.path.dirname(__file__), "static")

conn = connect()
init_db(conn)
if conn.execute("SELECT COUNT(*) FROM opportunities").fetchone()[0] == 0:
    conn = seed()  # first run: load demo data


def _range(start: Optional[str], end: Optional[str]):
    today = date.today()
    end = end or today.isoformat()
    start = start or (today - timedelta(days=365)).isoformat()
    try:
        date.fromisoformat(start); date.fromisoformat(end)
    except ValueError:
        raise HTTPException(422, "start/end must be YYYY-MM-DD")
    if start > end:
        raise HTTPException(422, "start must be <= end")
    return start, end


# ---------- Analytics ----------
@app.get("/api/dashboard")
def get_dashboard(start: Optional[str] = None, end: Optional[str] = None, owner_id: Optional[int] = None):
    s, e = _range(start, end)
    return analytics.dashboard(conn, s, e, date.today(), owner_id)


@app.get("/api/segments")
def get_segments(by: Literal["industry", "size", "region"] = "industry",
                 start: Optional[str] = None, end: Optional[str] = None):
    s, e = _range(start, end)
    return analytics.segments(conn, s, e, by)


@app.get("/api/at-risk")
def get_at_risk(inactive_days: int = Query(60, ge=7, le=365)):
    return analytics.at_risk_accounts(conn, date.today(), inactive_days)


@app.get("/api/reps")
def get_reps():
    return [dict(r) for r in conn.execute("SELECT id, name, region, quota_monthly FROM reps")]


# ---------- Reports (CSV export) ----------
REPORTS = ("leaderboard", "lead_sources", "revenue_trend", "forecast", "at_risk", "opportunities")


@app.get("/api/reports/{name}.csv")
def report_csv(name: str, start: Optional[str] = None, end: Optional[str] = None):
    if name not in REPORTS:
        raise HTTPException(404, f"Unknown report. Choose from: {', '.join(REPORTS)}")
    s, e = _range(start, end)
    today = date.today()
    data = {
        "leaderboard": lambda: analytics.leaderboard(conn, s, e),
        "lead_sources": lambda: analytics.lead_sources(conn, s, e),
        "revenue_trend": lambda: analytics.revenue_trend(conn, s, e),
        "forecast": lambda: analytics.forecast(conn, today, 12),
        "at_risk": lambda: analytics.at_risk_accounts(conn, today, 60, 500),
        "opportunities": lambda: [dict(r) for r in conn.execute(
            "SELECT o.*, a.name account FROM opportunities o JOIN accounts a ON a.id=o.account_id "
            "WHERE o.created_at BETWEEN ? AND ?", (s, e))],
    }[name]()
    buf = io.StringIO()
    if data:
        w = csv.DictWriter(buf, fieldnames=list(data[0].keys()))
        w.writeheader(); w.writerows(data)
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}_{s}_{e}.csv"'})


# ---------- CRM management (CRUD essentials) ----------
class OpportunityIn(BaseModel):
    name: str = Field(min_length=1)
    account_id: int
    owner_id: int
    amount: float = Field(gt=0)
    stage: Literal["Prospecting", "Qualification", "Proposal", "Negotiation"] = "Prospecting"
    source: str = "Website"
    expected_close: Optional[str] = None


class StageIn(BaseModel):
    stage: Literal["Prospecting", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]


class LeadIn(BaseModel):
    name: str
    email: str
    source: str = "Website"
    owner_id: Optional[int] = None


def _exists(table: str, id_: int, label: str):
    if not conn.execute(f"SELECT 1 FROM {table} WHERE id=?", (id_,)).fetchone():
        raise HTTPException(422, f"{label} {id_} does not exist")


@app.get("/api/opportunities")
def list_opportunities(stage: Optional[str] = None, limit: int = Query(50, le=500)):
    if stage and stage not in STAGES:
        raise HTTPException(422, "invalid stage")
    sql = "SELECT * FROM opportunities" + (" WHERE stage=?" if stage else "") + " ORDER BY id DESC LIMIT ?"
    return [dict(r) for r in conn.execute(sql, ([stage] if stage else []) + [limit])]


@app.post("/api/opportunities", status_code=201)
def create_opportunity(o: OpportunityIn):
    _exists("accounts", o.account_id, "account"); _exists("reps", o.owner_id, "rep")
    today = date.today().isoformat()
    cur = conn.execute(
        "INSERT INTO opportunities (name,account_id,owner_id,stage,amount,source,created_at,expected_close) "
        "VALUES (?,?,?,?,?,?,?,?)",
        (o.name, o.account_id, o.owner_id, o.stage, o.amount, o.source, today,
         o.expected_close or (date.today() + timedelta(days=45)).isoformat()))
    conn.commit()
    return {"id": cur.lastrowid}


@app.patch("/api/opportunities/{opp_id}/stage")
def move_stage(opp_id: int, body: StageIn):
    _exists("opportunities", opp_id, "opportunity")
    closed = date.today().isoformat() if body.stage.startswith("Closed") else None
    conn.execute("UPDATE opportunities SET stage=?, closed_at=? WHERE id=?", (body.stage, closed, opp_id))
    conn.commit()
    return {"id": opp_id, "stage": body.stage, "closed_at": closed}


@app.post("/api/leads", status_code=201)
def create_lead(l: LeadIn):
    cur = conn.execute("INSERT INTO leads (name,email,source,owner_id,created_at) VALUES (?,?,?,?,?)",
                       (l.name, l.email, l.source, l.owner_id, date.today().isoformat()))
    conn.commit()
    return {"id": cur.lastrowid}


@app.post("/api/leads/{lead_id}/convert")
def convert_lead(lead_id: int):
    _exists("leads", lead_id, "lead")
    conn.execute("UPDATE leads SET status='Converted', converted_at=? WHERE id=?",
                 (date.today().isoformat(), lead_id))
    conn.commit()
    return {"id": lead_id, "status": "Converted"}


@app.get("/api/accounts")
def list_accounts(q: Optional[str] = None, limit: int = Query(50, le=500)):
    sql, p = "SELECT * FROM accounts", []
    if q:
        sql += " WHERE name LIKE ?"; p.append(f"%{q}%")
    return [dict(r) for r in conn.execute(sql + " ORDER BY name LIMIT ?", p + [limit])]


# ---------- Import (used by the "Import Excel" dialog) ----------
@app.post("/api/import")
async def import_data(request: Request):
    """Replace all CRM data with a normalised model built (and validated) by the browser from an Excel file."""
    global conn
    try:
        d = await request.json()
    except Exception:
        raise HTTPException(422, "Body must be JSON")
    keys = ("reps", "accounts", "opps", "leads", "acts")
    if not isinstance(d, dict) or any(not isinstance(d.get(k, []), list) for k in keys):
        raise HTTPException(422, "Expected lists: " + ", ".join(keys))
    if not d.get("opps"):
        raise HTTPException(422, "No deals to import")
    bad = {o.get("stage") for o in d["opps"]} - set(STAGES)
    if bad:
        raise HTTPException(422, f"Unknown stage(s): {sorted(map(str, bad))}")
    g = lambda r, k, default=None: r.get(k, default)
    try:
        with conn:  # one transaction: all-or-nothing
            for t in ("activities", "opportunities", "leads", "contacts", "accounts", "reps"):
                conn.execute(f"DELETE FROM {t}")
            conn.executemany("INSERT INTO reps VALUES (?,?,?,?)",
                [(g(r, "id"), g(r, "name"), g(r, "region", ""), g(r, "quota_monthly", 0)) for r in d["reps"]])
            conn.executemany("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)",
                [(g(r, "id"), g(r, "name"), g(r, "industry"), g(r, "size"), g(r, "region"), g(r, "owner_id"), g(r, "created_at")) for r in d["accounts"]])
            conn.executemany("INSERT INTO opportunities VALUES (?,?,?,?,?,?,?,?,?,?)",
                [(g(r, "id"), g(r, "name"), g(r, "account_id"), g(r, "owner_id"), g(r, "stage"), g(r, "amount"), g(r, "source"),
                  g(r, "created_at"), g(r, "expected_close"), g(r, "closed_at")) for r in d["opps"]])
            conn.executemany("INSERT INTO leads VALUES (?,?,?,?,?,?,?,?)",
                [(g(r, "id"), g(r, "name"), g(r, "email"), g(r, "source"), g(r, "status", "New"), g(r, "owner_id"),
                  g(r, "created_at"), g(r, "converted_at")) for r in d["leads"]])
            conn.executemany("INSERT INTO activities (type,rep_id,account_id,occurred_at,notes) VALUES (?,?,?,?,'')",
                [(g(r, "type"), g(r, "rep_id"), g(r, "account_id"), g(r, "occurred_at")) for r in d["acts"]])
    except sqlite3.Error as e:
        raise HTTPException(422, f"Import rejected: {e}")
    return {"deals": len(d["opps"]), "accounts": len(d["accounts"]), "reps": len(d["reps"]),
            "leads": len(d["leads"]), "activities": len(d["acts"])}


@app.post("/api/import/reset")
def import_reset():
    """Restore the generated sample data."""
    global conn
    conn = seed()
    return {"status": "sample data restored"}


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC), name="static")
