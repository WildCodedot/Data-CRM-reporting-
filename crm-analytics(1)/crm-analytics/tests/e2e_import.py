"""Optional browser test (needs `pip install playwright` + Chrome):  python tests/e2e_import.py <url> <xlsx> [expected-revenue-text]
Uploads a real Excel file through the Import dialog and prints what the dashboard shows."""
import sys
from playwright.sync_api import sync_playwright

url, xlsx = sys.argv[1], sys.argv[2]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = b.new_page(viewport={"width": 1200, "height": 1000})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(url)
    page.wait_for_selector(".kpi")
    page.click("#importBtn")
    page.set_input_files("#impFile", xlsx)
    page.wait_for_selector("#impRun")
    page.click("#impRun")
    page.wait_for_selector("#impDone", timeout=15000)
    print("DIALOG:", " | ".join(page.inner_text("#impBody").split("\n")[:12]))
    page.click("#impDone")
    page.wait_for_timeout(800)
    print("KPIS:", " | ".join(k.replace("\n", " = ") for k in page.locator(".kpi").all_inner_texts()))
    page.screenshot(path="/tmp/e2e/pw_" + sys.argv[3] + ".png", full_page=False)
    page.reload(); page.wait_for_selector(".kpi"); page.wait_for_timeout(500)
    print("AFTER RELOAD (persisted?):", page.locator(".kpi .v").first.inner_text())
    print("JS ERRORS:", errors or "none")
    b.close()
