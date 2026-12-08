"""Debug Polar — pega tu cookie"""
import os, sys
os.environ.setdefault("GPX_POLAR_ENABLED","1")
from app.polar.store import PolarStore
from app.polar import client as pc
from app.config import get_settings
from pathlib import Path

# Ajusta DB path si estás en local
db = Path(os.environ.get("GPX_DB_PATH", "/tmp/gpx_render_output/gpx_render.db"))
if not db.exists():
    db = Path("gpx_render.db")
    if not db.exists():
        # busca
        import glob
        found = glob.glob("**/gpx_render.db", recursive=True)
        print("DB encontradas:", found)
        sys.exit(0)

store = PolarStore(db)
# lista usuarios vinculados
import sqlite3
with sqlite3.connect(db) as conn:
    for row in conn.execute("SELECT user_id, polar_user_id, created_at, last_sync_at FROM polar_accounts"):
        print("ACCOUNT", dict(row))
    for row in conn.execute("SELECT user_id, polar_exercise_id FROM polar_imports LIMIT 5"):
        print("IMPORT", dict(row))

# Si tienes un token a mano, descomenta:
# token="TU_ACCESS_TOKEN"
# print(pc.list_exercises(token)[:2])
