"""Analytics engine: every function takes a sqlite3 connection and returns plain dict/list data."""
from __future__ import annotations

from datetime import date, timedelta

from .db import STAGES, OPEN_STAGES, STAGE_PROB


def _rows(conn, sql, params=()):
    return [dict(r) for r in conn.execute(sql, params).fetchall()]


def _owner_clause(owner_id, col="owner_id"):
    return (f" AND {col} = ?", [owner_id]) if owner_id else ("", [])


def _pct(a, b):
    return round(100.0 * a / b, 1) if b else 0.0


def kpis(conn, start: str, end: str, owner_id: int | None = None) -> dict:
    oc, op = _owner_clause(owner_id)
    won = conn.execute(
        f"""SELECT COUNT(*) n, COALESCE(SUM(amount),0) rev,
                   COALESCE(AVG(julianday(closed_at)-julianday(created_at)),0) cycle
            FROM opportunities WHERE stage='Closed Won' AND closed_at BETWEEN ? AND ?{oc}""",
        [start, end, *op]).fetchone()
    lost = conn.execute(
        f"SELECT COUNT(*) n FROM opportunities WHERE stage='Closed Lost' AND closed_at BETWEEN ? AND ?{oc}",
        [start, end, *op]).fetchone()
    ph = ",".join("?" * len(OPEN_STAGES))
    pipe = conn.execute(
        f"SELECT COUNT(*) n, COALESCE(SUM(amount),0) amt FROM opportunities WHERE stage IN ({ph}){oc}",
        [*OPEN_STAGES, *op]).fetchone()
    leads = conn.execute(
        f"""SELECT COUNT(*) n, SUM(status='Converted') c FROM leads
            WHERE created_at BETWEEN ? AND ?{oc}""", [start, end, *op]).fetchone()
    closed = won["n"] + lost["n"]
    return {
        "revenue_won": won["rev"],
        "deals_won": won["n"],
        "deals_lost": lost["n"],
        "win_rate": _pct(won["n"], closed),
        "avg_deal_size": round(won["rev"] / won["n"], 2) if won["n"] else 0,
        "avg_sales_cycle_days": round(won["cycle"], 1),
        "open_pipeline_amount": pipe["amt"],
        "open_pipeline_count": pipe["n"],
        "new_leads": leads["n"],
        "lead_conversion_rate": _pct(leads["c"] or 0, leads["n"]),
    }


def funnel(conn, owner_id: int | None = None) -> list[dict]:
    """Current open pipeline by stage with weighted value."""
    oc, op = _owner_clause(owner_id)
    data = {r["stage"]: r for r in _rows(
        conn, f"SELECT stage, COUNT(*) count, COALESCE(SUM(amount),0) amount FROM opportunities "
              f"WHERE 1=1{oc} GROUP BY stage", op)}
    out = []
    for s in STAGES:
        r = data.get(s, {"count": 0, "amount": 0})
        out.append({"stage": s, "count": r["count"], "amount": r["amount"],
                    "weighted": round(r["amount"] * STAGE_PROB[s], 2)})
    return out


def revenue_trend(conn, start: str, end: str, owner_id: int | None = None) -> list[dict]:
    oc, op = _owner_clause(owner_id)
    rows = _rows(conn, f"""
        SELECT substr(closed_at,1,7) month,
               SUM(CASE WHEN stage='Closed Won' THEN amount ELSE 0 END) won,
               SUM(CASE WHEN stage='Closed Lost' THEN amount ELSE 0 END) lost,
               SUM(stage='Closed Won') deals_won, SUM(stage='Closed Lost') deals_lost
        FROM opportunities
        WHERE stage IN ('Closed Won','Closed Lost') AND closed_at BETWEEN ? AND ?{oc}
        GROUP BY month ORDER BY month""", [start, end, *op])
    # month-over-month growth on won revenue
    prev = None
    for r in rows:
        r["mom_growth_pct"] = round(100.0 * (r["won"] - prev) / prev, 1) if prev else None
        prev = r["won"]
    return rows


def forecast(conn, today: date, months: int = 6, owner_id: int | None = None) -> list[dict]:
    """Weighted pipeline by expected close month (open deals only)."""
    oc, op = _owner_clause(owner_id)
    ph = ",".join("?" * len(OPEN_STAGES))
    rows = _rows(conn, f"SELECT stage, amount, expected_close FROM opportunities "
                        f"WHERE stage IN ({ph}){oc}", [*OPEN_STAGES, *op])
    buckets: dict[str, dict] = {}
    y, m = today.year, today.month
    for i in range(months):
        key = f"{y + (m - 1 + i) // 12:04d}-{(m - 1 + i) % 12 + 1:02d}"
        buckets[key] = {"month": key, "pipeline": 0.0, "weighted": 0.0, "deals": 0}
    for r in rows:
        key = (r["expected_close"] or "")[:7]
        # overdue deals roll into the current month
        if key < next(iter(buckets)):
            key = next(iter(buckets))
        if key in buckets:
            b = buckets[key]
            b["pipeline"] += r["amount"]
            b["weighted"] += r["amount"] * STAGE_PROB[r["stage"]]
            b["deals"] += 1
    return [{**b, "weighted": round(b["weighted"], 2)} for b in buckets.values()]


def _months_between(start: str, end: str) -> float:
    d0, d1 = date.fromisoformat(start), date.fromisoformat(end)
    return max((d1 - d0).days / 30.4, 1.0)


def leaderboard(conn, start: str, end: str) -> list[dict]:
    months = _months_between(start, end)
    rows = _rows(conn, """
        SELECT r.id, r.name, r.region, r.quota_monthly,
          COALESCE(SUM(CASE WHEN o.stage='Closed Won' AND o.closed_at BETWEEN :s AND :e THEN o.amount END),0) revenue,
          COALESCE(SUM(o.stage='Closed Won' AND o.closed_at BETWEEN :s AND :e),0) won,
          COALESCE(SUM(o.stage='Closed Lost' AND o.closed_at BETWEEN :s AND :e),0) lost,
          COALESCE(SUM(CASE WHEN o.stage IN ('Prospecting','Qualification','Proposal','Negotiation')
                       THEN o.amount END),0) open_pipeline
        FROM reps r LEFT JOIN opportunities o ON o.owner_id = r.id
        GROUP BY r.id""", {"s": start, "e": end})
    acts = {r["rep_id"]: r["n"] for r in _rows(
        conn, "SELECT rep_id, COUNT(*) n FROM activities WHERE occurred_at BETWEEN ? AND ? GROUP BY rep_id",
        (start, end))}
    for r in rows:
        quota = r["quota_monthly"] * months
        r["quota"] = round(quota, 2)
        r["quota_attainment_pct"] = _pct(r["revenue"], quota)
        r["win_rate"] = _pct(r["won"], r["won"] + r["lost"])
        r["activities"] = acts.get(r["id"], 0)
    return sorted(rows, key=lambda r: r["revenue"], reverse=True)


def lead_sources(conn, start: str, end: str) -> list[dict]:
    leads = {r["source"]: r for r in _rows(conn, """
        SELECT source, COUNT(*) leads, SUM(status='Converted') converted
        FROM leads WHERE created_at BETWEEN ? AND ? GROUP BY source""", (start, end))}
    opps = {r["source"]: r for r in _rows(conn, """
        SELECT source, SUM(stage='Closed Won') won, SUM(stage='Closed Lost') lost,
               COALESCE(SUM(CASE WHEN stage='Closed Won' THEN amount END),0) revenue
        FROM opportunities WHERE closed_at BETWEEN ? AND ? GROUP BY source""", (start, end))}
    out = []
    for src in sorted(set(leads) | set(opps)):
        l = leads.get(src, {}); o = opps.get(src, {})
        n, c = l.get("leads", 0), l.get("converted") or 0
        w, lo = o.get("won") or 0, o.get("lost") or 0
        out.append({"source": src, "leads": n, "converted": c, "lead_conversion_rate": _pct(c, n),
                    "deals_won": w, "win_rate": _pct(w, w + lo), "revenue": o.get("revenue", 0)})
    return sorted(out, key=lambda r: r["revenue"], reverse=True)


def segments(conn, start: str, end: str, by: str = "industry") -> list[dict]:
    if by not in ("industry", "size", "region"):
        raise ValueError("by must be industry, size or region")
    return _rows(conn, f"""
        SELECT a.{by} segment, COUNT(DISTINCT a.id) accounts,
               COALESCE(SUM(CASE WHEN o.stage='Closed Won' AND o.closed_at BETWEEN ? AND ? THEN o.amount END),0) revenue,
               COALESCE(SUM(o.stage='Closed Won' AND o.closed_at BETWEEN ? AND ?),0) deals_won
        FROM accounts a LEFT JOIN opportunities o ON o.account_id = a.id
        GROUP BY a.{by} ORDER BY revenue DESC""", (start, end, start, end))


def at_risk_accounts(conn, today: date, inactive_days: int = 60, limit: int = 50) -> list[dict]:
    """Accounts with revenue or open pipeline but no recent touchpoint, ranked by value at stake."""
    cutoff = (today - timedelta(days=inactive_days)).isoformat()
    rows = _rows(conn, """
        SELECT a.id, a.name, a.industry, a.size, r.name owner,
               MAX(act.occurred_at) last_activity,
               COALESCE((SELECT SUM(amount) FROM opportunities WHERE account_id=a.id AND stage='Closed Won'),0) lifetime_value,
               COALESCE((SELECT SUM(amount) FROM opportunities WHERE account_id=a.id
                         AND stage IN ('Prospecting','Qualification','Proposal','Negotiation')),0) open_pipeline
        FROM accounts a
        LEFT JOIN reps r ON r.id = a.owner_id
        LEFT JOIN activities act ON act.account_id = a.id
        GROUP BY a.id
        HAVING (last_activity IS NULL OR last_activity < ?) AND (lifetime_value > 0 OR open_pipeline > 0)
        ORDER BY (lifetime_value + open_pipeline) DESC LIMIT ?""", (cutoff, limit))
    for r in rows:
        r["days_inactive"] = (today - date.fromisoformat(r["last_activity"])).days if r["last_activity"] else None
    return rows


def dashboard(conn, start: str, end: str, today: date, owner_id: int | None = None) -> dict:
    return {
        "range": {"start": start, "end": end},
        "kpis": kpis(conn, start, end, owner_id),
        "funnel": funnel(conn, owner_id),
        "revenue_trend": revenue_trend(conn, start, end, owner_id),
        "forecast": forecast(conn, today, 6, owner_id),
        "leaderboard": leaderboard(conn, start, end),
        "lead_sources": lead_sources(conn, start, end),
        "segments": segments(conn, start, end, "industry"),
        "at_risk": at_risk_accounts(conn, today, 60, 10),
    }
