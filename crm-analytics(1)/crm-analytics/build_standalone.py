"""Build ONE self-contained HTML file (no server, no internet needed):  python build_standalone.py
Output: dist/crm-analytics.html — double-click it to open."""
import os, re

HERE = os.path.dirname(os.path.abspath(__file__))
S = os.path.join(HERE, "app", "static")
read = lambda *p: open(os.path.join(S, *p), encoding="utf-8").read()

html = read("index.html")
css, chart, engine, app = read("style.css"), read("vendor", "chart.umd.js"), read("standalone-api.js"), read("app.js")
xlsx, icore, iui = read("vendor", "xlsx.full.min.js"), read("import-core.js"), read("import-ui.js")
def safe(js):
    """Make JS safe to inline in <script>: neutralise any </script (any case) and <!-- sequences."""
    js = re.sub(r"</(script)", r"<\\/\1", js, flags=re.I)
    return js.replace("<!--", "<\\!--")

html = html.replace('<link rel="stylesheet" href="/static/style.css">', f"<style>{css}</style>")
html = html.replace('<script src="/static/vendor/chart.umd.js"></script>', f"<script>{safe(chart)}</script>")
html = html.replace('<script src="/static/vendor/xlsx.full.min.js"></script>', f"<script>{safe(xlsx)}</script>")
html = html.replace('<script src="/static/app.js"></script>', f"<script>{safe(engine)}</script>\n<script>{safe(app)}</script>")
html = html.replace('<script src="/static/import-core.js"></script>', f"<script>{safe(icore)}</script>")
html = html.replace('<script src="/static/import-ui.js"></script>', f"<script>{safe(iui)}</script>")
assert "/static/" not in html, "unreplaced asset reference"

os.makedirs(os.path.join(HERE, "dist"), exist_ok=True)
out = os.path.join(HERE, "dist", "crm-analytics.html")
open(out, "w", encoding="utf-8").write(html)
print(f"Wrote {out} ({len(html)//1024} KB)")
