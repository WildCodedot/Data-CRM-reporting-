from __future__ import annotations
"""SQLite connection + schema for the CRM."""
import os
import sqlite3

DB_PATH = os.environ.get("CRM_DB", os.path.join(os.path.dirname(__file__), "..", "crm.db"))

STAGES = ["Prospecting", "Qualification", "Proposal", "Negotiation", "Closed Won", "Closed Lost"]
OPEN_STAGES = STAGES[:4]
# Probability used for weighted-pipeline forecasting
STAGE_PROB = {"Prospecting": 0.10, "Qualification": 0.25, "Proposal": 0.50,
              "Negotiation": 0.75, "Closed Won": 1.0, "Closed Lost": 0.0}

SCHEMA = """
CREATE TABLE IF NOT EXISTS reps (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, region TEXT, quota_monthly REAL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, industry TEXT, size TEXT, region TEXT,
    owner_id INTEGER REFERENCES reps(id), created_at TEXT
);
CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY, account_id INTEGER REFERENCES accounts(id),
    name TEXT, email TEXT, title TEXT
);
CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY, name TEXT, email TEXT, source TEXT, status TEXT DEFAULT 'New',
    owner_id INTEGER REFERENCES reps(id), created_at TEXT, converted_at TEXT
);
CREATE TABLE IF NOT EXISTS opportunities (
    id INTEGER PRIMARY KEY, name TEXT, account_id INTEGER REFERENCES accounts(id),
    owner_id INTEGER REFERENCES reps(id), stage TEXT NOT NULL, amount REAL NOT NULL,
    source TEXT, created_at TEXT NOT NULL, expected_close TEXT, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY, type TEXT, rep_id INTEGER REFERENCES reps(id),
    account_id INTEGER REFERENCES accounts(id), occurred_at TEXT, notes TEXT
);
CREATE INDEX IF NOT EXISTS ix_opp_stage ON opportunities(stage);
CREATE INDEX IF NOT EXISTS ix_opp_closed ON opportunities(closed_at);
CREATE INDEX IF NOT EXISTS ix_act_acct ON activities(account_id, occurred_at);
"""


def connect(path: str | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(path or DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.commit()
