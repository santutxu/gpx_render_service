import sqlite3, os, httpx, json
from pathlib import Path
db = Path(os.environ.get("GPX_DB_PATH", "gpx_render.db"))
if not db.exists():
    import glob
    for p in glob.glob("**/gpx_render.db", recursive=True):
        print("candidate db:", p)
    # try default in gpx_render_service
    db = Path("gpx_render_service/gpx_render.db")

# Usa el mismo store
from app.polar.store import PolarStore
from app.config import get_settings
s = get_settings()
store = PolarStore(s.db_path)
# lista cuentas
import sqlite3
with sqlite3.connect(s.db_path) as conn:
    conn.row_factory = sqlite3.Row
    for r in conn.execute("SELECT user_id, polar_user_id, access_token FROM polar_accounts"):
        print(f"ACCOUNT user_id={r['user_id']} polar_user_id={r['polar_user_id']} token={r['access_token'][:20]}...")
        token = r["access_token"]
        for url in [
            "https://www.polaraccesslink.com/v3/exercises",
            f"https://www.polaraccesslink.com/v3/users/{r['polar_user_id']}/exercise-transactions",
            f"https://www.polaraccesslink.com/v3/users/{r['polar_user_id']}/exercises",
        ]:
            try:
                resp = httpx.get(url, headers={"Authorization": f"Bearer {token}", "Accept":"application/json"}, timeout=20)
                print(f" GET {url} -> {resp.status_code} {resp.text[:800]}")
            except Exception as e:
                print(f" ERR {url}: {e}")
