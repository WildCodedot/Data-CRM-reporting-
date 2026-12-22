import os
import sys
import tempfile

import pytest

# Isolated DB must be configured before the app module is imported
_tmp = tempfile.mkdtemp()
os.environ["CRM_DB"] = os.path.join(_tmp, "test.db")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    return TestClient(app)


def test_dashboard_shape(client):
    r = client.get("/api/dashboard")
    assert r.status_code == 200
    d = r.json()
    for key in ("kpis", "funnel", "revenue_trend", "forecast", "leaderboard", "lead_sources", "segments", "at_risk"):
        assert key in d
    assert len(d["forecast"]) == 6


def test_bad_dates_rejected(client):
    assert client.get("/api/dashboard?start=nope").status_code == 422
    assert client.get("/api/dashboard?start=2026-02-01&end=2026-01-01").status_code == 422


def test_csv_report(client):
    r = client.get("/api/reports/leaderboard.csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.text.splitlines()[0].startswith("id,name")
    assert client.get("/api/reports/secrets.csv").status_code == 404


def test_create_opportunity_and_close_it(client):
    before = client.get("/api/dashboard").json()["kpis"]["revenue_won"]
    r = client.post("/api/opportunities", json={"name": "Test", "account_id": 1, "owner_id": 1, "amount": 12345})
    assert r.status_code == 201
    oid = r.json()["id"]
    assert client.patch(f"/api/opportunities/{oid}/stage", json={"stage": "Closed Won"}).status_code == 200
    after = client.get("/api/dashboard").json()["kpis"]["revenue_won"]
    assert after == before + 12345


def test_validation(client):
    assert client.post("/api/opportunities", json={"name": "x", "account_id": 9999, "owner_id": 1, "amount": 5}).status_code == 422
    assert client.post("/api/opportunities", json={"name": "x", "account_id": 1, "owner_id": 1, "amount": -5}).status_code == 422
    assert client.patch("/api/opportunities/1/stage", json={"stage": "Bogus"}).status_code == 422
    assert client.patch("/api/opportunities/99999/stage", json={"stage": "Closed Won"}).status_code == 422


def test_lead_convert(client):
    lid = client.post("/api/leads", json={"name": "N", "email": "n@x.com"}).json()["id"]
    assert client.post(f"/api/leads/{lid}/convert").json()["status"] == "Converted"


def test_import_replaces_data_then_reset(client):
    model = {
        "reps": [{"id": 1, "name": "Ann", "region": "N", "quota_monthly": 1000}],
        "accounts": [{"id": 1, "name": "Acme", "industry": "Software", "size": "SMB", "region": "N", "owner_id": 1, "created_at": "2025-01-01"}],
        "opps": [
            {"id": 1, "name": "a", "account_id": 1, "owner_id": 1, "stage": "Closed Won", "amount": 500, "source": "Web",
             "created_at": "2025-01-01", "expected_close": "2025-02-01", "closed_at": "2025-02-01"},
            {"id": 2, "name": "b", "account_id": 1, "owner_id": 1, "stage": "Negotiation", "amount": 300, "source": "Web",
             "created_at": "2025-01-05", "expected_close": "2030-01-01", "closed_at": None}],
        "leads": [{"id": 1, "name": "L", "email": "", "source": "Web", "status": "Converted", "owner_id": 1, "created_at": "2025-01-02", "converted_at": None}],
        "acts": [{"type": "Call", "rep_id": 1, "account_id": 1, "occurred_at": "2025-01-03"}],
    }
    r = client.post("/api/import", json=model)
    assert r.status_code == 200 and r.json()["deals"] == 2
    k = client.get("/api/dashboard?start=2025-01-01&end=2025-12-31").json()["kpis"]
    assert k["revenue_won"] == 500 and k["open_pipeline_amount"] == 300 and k["lead_conversion_rate"] == 100.0
    assert [x["name"] for x in client.get("/api/reps").json()] == ["Ann"]

    # bad stage rejected, existing data untouched
    bad = {**model, "opps": [{**model["opps"][0], "stage": "Bogus"}]}
    assert client.post("/api/import", json=bad).status_code == 422
    assert client.get("/api/dashboard?start=2025-01-01&end=2025-12-31").json()["kpis"]["revenue_won"] == 500
    # FK violation rolls back the whole import
    broken = {**model, "opps": [{**model["opps"][0], "account_id": 99}]}
    assert client.post("/api/import", json=broken).status_code == 422
    assert client.get("/api/reps").json()[0]["name"] == "Ann"

    assert client.post("/api/import/reset").status_code == 200
    assert len(client.get("/api/reps").json()) == 6
