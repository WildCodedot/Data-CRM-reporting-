"""Analytics tests on a tiny hand-built dataset so every expected number is verifiable by eye."""
import os
import sys
from datetime import date

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app import analytics as a
from app.db import connect, init_db

TODAY = date(2026, 6, 15)
S, E = "2026-01-01", "2026-06-15"


@pytest.fixture()
def conn():
    c = connect(":memory:")
    init_db(c)
    c.executemany("INSERT INTO reps VALUES (?,?,?,?)", [(1, "Ann", "N", 10000), (2, "Bob", "S", 20000)])
    c.executemany("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)", [
        (1, "Acme", "Software", "SMB", "N", 1, "2025-01-01"),
        (2, "Globex", "Finance", "Enterprise", "S", 2, "2025-01-01"),
        (3, "Initech", "Retail", "SMB", "N", 1, "2025-01-01")])
    # id,name,acct,owner,stage,amount,source,created,expected_close,closed_at
    c.executemany("INSERT INTO opportunities VALUES (?,?,?,?,?,?,?,?,?,?)", [
        (1, "w1", 1, 1, "Closed Won", 1000, "Referral", "2026-01-01", "2026-01-31", "2026-01-31"),
        (2, "w2", 2, 2, "Closed Won", 3000, "Website", "2026-02-01", "2026-03-03", "2026-03-03"),
        (3, "l1", 1, 1, "Closed Lost", 500, "Website", "2026-02-01", "2026-03-01", "2026-03-01"),
        (4, "o1", 2, 2, "Negotiation", 2000, "Referral", "2026-05-01", "2026-06-20", None),
        (5, "o2", 3, 1, "Prospecting", 4000, "Website", "2026-05-01", "2026-08-10", None),
        (6, "o3", 3, 1, "Proposal", 1000, "Website", "2026-04-01", "2026-05-01", None)])  # overdue
    c.executemany("INSERT INTO leads VALUES (?,?,?,?,?,?,?,?)", [
        (1, "L1", "a@x", "Website", "Converted", 1, "2026-02-01", "2026-02-10"),
        (2, "L2", "b@x", "Website", "New", 1, "2026-02-02", None),
        (3, "L3", "c@x", "Referral", "Converted", 2, "2026-02-03", "2026-02-20"),
        (4, "L4", "d@x", "Referral", "Converted", 2, "2026-02-03", "2026-02-20")])
    c.executemany("INSERT INTO activities (type,rep_id,account_id,occurred_at) VALUES (?,?,?,?)", [
        ("Call", 1, 1, "2026-06-10"),      # Acme: active
        ("Call", 2, 2, "2026-03-01")])     # Globex: 106 days quiet; Initech: never contacted
    return c


def test_kpis(conn):
    k = a.kpis(conn, S, E)
    assert k["revenue_won"] == 4000 and k["deals_won"] == 2 and k["deals_lost"] == 1
    assert k["win_rate"] == 66.7
    assert k["avg_deal_size"] == 2000
    assert k["avg_sales_cycle_days"] == 30.0  # (30 + 30) / 2
    assert k["open_pipeline_amount"] == 7000 and k["open_pipeline_count"] == 3
    assert k["new_leads"] == 4 and k["lead_conversion_rate"] == 75.0


def test_kpis_owner_filter(conn):
    k = a.kpis(conn, S, E, owner_id=1)
    assert k["revenue_won"] == 1000 and k["deals_lost"] == 1 and k["win_rate"] == 50.0


def test_kpis_date_filter_excludes(conn):
    assert a.kpis(conn, "2026-02-01", "2026-02-28")["revenue_won"] == 0


def test_kpis_empty_range_no_division_error(conn):
    k = a.kpis(conn, "2020-01-01", "2020-01-31")
    assert k["win_rate"] == 0 and k["avg_deal_size"] == 0 and k["lead_conversion_rate"] == 0


def test_funnel_weighted(conn):
    f = {r["stage"]: r for r in a.funnel(conn)}
    assert f["Negotiation"]["weighted"] == 1500.0   # 2000 * 0.75
    assert f["Prospecting"]["weighted"] == 400.0    # 4000 * 0.10
    assert f["Closed Won"]["amount"] == 4000


def test_revenue_trend_and_growth(conn):
    t = {r["month"]: r for r in a.revenue_trend(conn, S, E)}
    assert t["2026-01"]["won"] == 1000 and t["2026-01"]["mom_growth_pct"] is None
    assert t["2026-03"]["won"] == 3000 and t["2026-03"]["lost"] == 500
    assert t["2026-03"]["mom_growth_pct"] == 200.0


def test_forecast_rolls_overdue_into_current_month(conn):
    f = {r["month"]: r for r in a.forecast(conn, TODAY, 3)}
    assert list(f) == ["2026-06", "2026-07", "2026-08"]
    # June: o1 (2000 @ .75) + overdue o3 (1000 @ .50)
    assert f["2026-06"]["pipeline"] == 3000 and f["2026-06"]["weighted"] == 2000.0
    assert f["2026-08"]["weighted"] == 400.0


def test_forecast_year_rollover(conn):
    months = [r["month"] for r in a.forecast(conn, date(2026, 11, 5), 4)]
    assert months == ["2026-11", "2026-12", "2027-01", "2027-02"]


def test_leaderboard(conn):
    lb = {r["name"]: r for r in a.leaderboard(conn, S, E)}
    assert lb["Bob"]["revenue"] == 3000 and lb["Ann"]["revenue"] == 1000
    assert a.leaderboard(conn, S, E)[0]["name"] == "Bob"          # sorted by revenue
    months = (date.fromisoformat(E) - date.fromisoformat(S)).days / 30.4
    assert lb["Ann"]["quota_attainment_pct"] == round(100 * 1000 / (10000 * months), 1)
    assert lb["Ann"]["win_rate"] == 50.0 and lb["Ann"]["activities"] == 1


def test_lead_sources(conn):
    s = {r["source"]: r for r in a.lead_sources(conn, S, E)}
    assert s["Referral"]["lead_conversion_rate"] == 100.0 and s["Referral"]["revenue"] == 1000
    assert s["Website"]["leads"] == 2 and s["Website"]["lead_conversion_rate"] == 50.0
    assert s["Website"]["win_rate"] == 50.0  # 1 won (w2), 1 lost (l1)


def test_segments(conn):
    seg = {r["segment"]: r for r in a.segments(conn, S, E, "size")}
    assert seg["Enterprise"]["revenue"] == 3000 and seg["SMB"]["revenue"] == 1000
    with pytest.raises(ValueError):
        a.segments(conn, S, E, "name; DROP TABLE accounts")


def test_at_risk(conn):
    r = {x["name"]: x for x in a.at_risk_accounts(conn, TODAY, 60)}
    assert "Acme" not in r                        # touched 5 days ago
    assert r["Globex"]["days_inactive"] == 106    # 2026-03-01 -> 2026-06-15
    assert r["Initech"]["last_activity"] is None  # never contacted but has open pipeline
    assert r["Globex"]["lifetime_value"] == 3000 and r["Globex"]["open_pipeline"] == 2000
