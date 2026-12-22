from __future__ import annotations
"""Generate realistic, reproducible demo data.  Run: python -m app.seed"""
import random
from datetime import date, timedelta

from .db import connect, init_db, DB_PATH

INDUSTRIES = ["Software", "Healthcare", "Finance", "Retail", "Manufacturing", "Education", "Logistics"]
SIZES = ["SMB", "Mid-Market", "Enterprise"]
REGIONS = ["North", "South", "East", "West"]
SOURCES = ["Website", "Referral", "Webinar", "Cold Outreach", "Partner", "Trade Show"]
# source quality: probability a lead converts / an opp is won
SRC_WIN = {"Website": 0.28, "Referral": 0.45, "Webinar": 0.30, "Cold Outreach": 0.12,
           "Partner": 0.38, "Trade Show": 0.22}
SIZE_AMT = {"SMB": (3_000, 20_000), "Mid-Market": (20_000, 80_000), "Enterprise": (80_000, 300_000)}
REP_NAMES = ["Aarav Mehta", "Priya Nair", "Rohan Gupta", "Sneha Iyer", "Vikram Rao", "Ananya Das"]
COMPANY_A = ["Blue", "Nova", "Apex", "Zen", "Orbit", "Prime", "Vertex", "Lumen", "Cobalt", "Delta", "Sigma", "Atlas"]
COMPANY_B = ["Systems", "Labs", "Health", "Logistics", "Retail", "Capital", "Works", "Networks", "Foods", "Edu"]
FIRST = ["Asha", "Kabir", "Meera", "Dev", "Isha", "Nikhil", "Tara", "Arjun", "Riya", "Sameer"]
LAST = ["Sharma", "Verma", "Reddy", "Kapoor", "Singh", "Joshi", "Menon", "Bose", "Patel", "Khan"]


def seed(path=None, today: date | None = None, rng_seed: int = 42, fresh: bool = True):
    rnd = random.Random(rng_seed)
    today = today or date.today()
    conn = connect(path)
    if fresh:
        for t in ("activities", "opportunities", "leads", "contacts", "accounts", "reps"):
            conn.execute(f"DROP TABLE IF EXISTS {t}")
    init_db(conn)
    iso = lambda d: d.isoformat()

    reps = []
    for i, n in enumerate(REP_NAMES, 1):
        conn.execute("INSERT INTO reps VALUES (?,?,?,?)", (i, n, REGIONS[i % 4], rnd.choice([60_000, 80_000, 100_000])))
        reps.append(i)

    start = today - timedelta(days=540)
    accounts = []
    for i in range(1, 121):
        size = rnd.choices(SIZES, [0.5, 0.35, 0.15])[0]
        created = start + timedelta(days=rnd.randint(0, 500))
        name = f"{rnd.choice(COMPANY_A)} {rnd.choice(COMPANY_B)} {i}"
        conn.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)",
                     (i, name, rnd.choice(INDUSTRIES), size, rnd.choice(REGIONS), rnd.choice(reps), iso(created)))
        for _ in range(rnd.randint(1, 3)):
            fn, ln = rnd.choice(FIRST), rnd.choice(LAST)
            conn.execute("INSERT INTO contacts (account_id,name,email,title) VALUES (?,?,?,?)",
                         (i, f"{fn} {ln}", f"{fn}.{ln}@{name.split()[0].lower()}{i}.com".lower(),
                          rnd.choice(["CEO", "CTO", "VP Sales", "Ops Manager", "Procurement"])))
        accounts.append((i, size, created))

    # Opportunities (seasonality + gentle growth)
    oid = 0
    for _ in range(420):
        aid, size, acc_created = rnd.choice(accounts)
        created = max(acc_created, start) + timedelta(days=rnd.randint(0, 480))
        if created > today:
            created = today - timedelta(days=rnd.randint(0, 30))
        src = rnd.choice(SOURCES)
        lo, hi = SIZE_AMT[size]
        amount = round(rnd.uniform(lo, hi), -2)
        cycle = rnd.randint(14, 120) if size != "Enterprise" else rnd.randint(45, 200)
        close_date = created + timedelta(days=cycle)
        oid += 1
        owner = rnd.choice(reps)
        if close_date <= today:
            win = rnd.random() < SRC_WIN[src]
            stage, closed = ("Closed Won", close_date) if win else ("Closed Lost", close_date)
            closed_at, exp = iso(closed), iso(close_date)
        else:
            stage = rnd.choices(["Prospecting", "Qualification", "Proposal", "Negotiation"], [0.3, 0.3, 0.25, 0.15])[0]
            closed_at, exp = None, iso(close_date)
        conn.execute("INSERT INTO opportunities VALUES (?,?,?,?,?,?,?,?,?,?)",
                     (oid, f"Deal {oid}", aid, owner, stage, amount, src, iso(created), exp, closed_at))

    # Leads
    for i in range(1, 801):
        created = start + timedelta(days=rnd.randint(0, 539))
        src = rnd.choice(SOURCES)
        converted = rnd.random() < SRC_WIN[src] * 0.8
        status = "Converted" if converted else rnd.choice(["New", "Contacted", "Unqualified"])
        conv_at = iso(min(today, created + timedelta(days=rnd.randint(2, 45)))) if converted else None
        conn.execute("INSERT INTO leads VALUES (?,?,?,?,?,?,?,?)",
                     (i, f"{rnd.choice(FIRST)} {rnd.choice(LAST)}", f"lead{i}@example.com", src, status,
                      rnd.choice(reps), iso(created), conv_at))

    # Activities — most accounts active, some deliberately gone quiet (at-risk demo)
    quiet = set(rnd.sample(range(1, 121), 25))
    for aid, _, acc_created in accounts:
        horizon = today - timedelta(days=rnd.randint(70, 200)) if aid in quiet else today
        span = (horizon - max(acc_created, start)).days
        if span <= 0:
            continue
        for _ in range(rnd.randint(3, 25)):
            d = max(acc_created, start) + timedelta(days=rnd.randint(0, span))
            conn.execute("INSERT INTO activities (type,rep_id,account_id,occurred_at,notes) VALUES (?,?,?,?,?)",
                         (rnd.choice(["Call", "Email", "Meeting", "Demo"]), rnd.choice(reps), aid, iso(d), ""))
    conn.commit()
    return conn


if __name__ == "__main__":
    seed()
    print(f"Seeded database at {DB_PATH}")
