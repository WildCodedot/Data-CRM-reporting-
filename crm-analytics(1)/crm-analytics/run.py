"""One-command launcher:  python run.py   (opens the dashboard in your browser)"""
import sys, threading, time, webbrowser

if sys.version_info < (3, 8):
    sys.exit("Python 3.8+ is required.")
try:
    import uvicorn, fastapi  # noqa: F401
except ImportError:
    sys.exit("Missing packages. Run:  pip install -r requirements.txt")

HOST, PORT = "127.0.0.1", 8000
threading.Thread(target=lambda: (time.sleep(1.5), webbrowser.open(f"http://{HOST}:{PORT}")), daemon=True).start()
uvicorn.run("app.main:app", host=HOST, port=PORT)
