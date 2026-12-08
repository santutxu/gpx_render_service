"""Almacén de rutas (GPX guardado + métricas). Sin vídeo hasta que el usuario lo pida."""
from __future__ import annotations
import json
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
import uuid

_SCHEMA = """
CREATE TABLE IF NOT EXISTS routes (
    route_id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    owner_id INTEGER,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    gpx_path TEXT NOT NULL,
    metrics_json TEXT NOT NULL,
    track_points_json TEXT,
    has_video INTEGER DEFAULT 0,
    last_video_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_routes_owner ON routes(owner);
"""

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()

class RouteStore:
    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self._lock = threading.Lock()
        self._init()

    def _init(self):
        with closing(sqlite3.connect(self.db_path, check_same_thread=False)) as conn:
            conn.executescript(_SCHEMA)
            conn.commit()

    def _connect(self):
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def create(self, owner: str, owner_id: Optional[int], title: str, gpx_path: str, metrics: dict, track_points: list | None = None) -> str:
        route_id = uuid.uuid4().hex[:12]
        with self._lock, closing(self._connect()) as conn:
            conn.execute(
                "INSERT INTO routes(route_id, owner, owner_id, title, created_at, gpx_path, metrics_json, track_points_json) VALUES(?,?,?,?,?,?,?,?)",
                (route_id, owner, owner_id, title[:120], _now(), gpx_path, json.dumps(metrics, ensure_ascii=False, default=str), json.dumps(track_points) if track_points else None),
            )
            conn.commit()
        return route_id

    def list_for(self, owner: str, is_admin: bool = False) -> list[dict]:
        with closing(self._connect()) as conn:
            if is_admin:
                rows = conn.execute("SELECT * FROM routes ORDER BY created_at DESC").fetchall()
            else:
                rows = conn.execute("SELECT * FROM routes WHERE owner=? ORDER BY created_at DESC", (owner,)).fetchall()
            return [dict(r) for r in rows]

    def get(self, route_id: str) -> Optional[dict]:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT * FROM routes WHERE route_id=?", (route_id,)).fetchone()
            return dict(row) if row else None

    def delete(self, route_id: str):
        with self._lock, closing(self._connect()) as conn:
            row = conn.execute("SELECT gpx_path FROM routes WHERE route_id=?", (route_id,)).fetchone()
            conn.execute("DELETE FROM routes WHERE route_id=?", (route_id,))
            conn.commit()
            return dict(row) if row else None

    def mark_video(self, route_id: str, video_id: str):
        with self._lock, closing(self._connect()) as conn:
            conn.execute("UPDATE routes SET has_video=1, last_video_id=? WHERE route_id=?", (video_id, route_id))
            conn.commit()
