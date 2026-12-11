import shutil
from datetime import datetime
from pathlib import Path

from core.database import ProjectDatabase

_active_db: ProjectDatabase | None = None

def get_active_db() -> ProjectDatabase | None:
    return _active_db

def set_active_db(db: ProjectDatabase | None):
    global _active_db
    _active_db = db

class ProjectHistoryManager:
    """Stores compact labeled byte snapshots of project.db for multi-step Undo / Redo / History Jump."""

    def __init__(self, max_steps: int = 20):
        self.max_steps = max_steps
        self._undo: dict[str, list[dict]] = {}
        self._redo: dict[str, list[dict]] = {}

    def _read_db_bytes(self, db) -> bytes:
        with db._lock:
            db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            return Path(db.db_path).read_bytes()

    def _restore_db_bytes(self, db, snapshot: bytes):
        db_path = Path(db.db_path)
        with db._lock:
            db.conn.close()
            for suffix in ("-wal", "-shm"):
                sidecar = Path(str(db_path) + suffix)
                if sidecar.exists():
                    sidecar.unlink()
            db_path.write_bytes(snapshot)
            import sqlite3
            db.conn = sqlite3.connect(str(db_path), check_same_thread=False, isolation_level=None)
            db.conn.row_factory = sqlite3.Row
            db.conn.execute("PRAGMA foreign_keys = ON;")
            db.conn.execute("PRAGMA journal_mode = WAL;")
            db.conn.execute("PRAGMA busy_timeout = 5000;")

    def record_before_mutation(self, db, label: str = "Edit"):
        key = str(db.db_path)
        stack = self._undo.setdefault(key, [])
        ts = datetime.now().strftime("%I:%M:%S %p").lstrip("0")
        stack.append({"bytes": self._read_db_bytes(db), "label": label, "ts": ts})
        if len(stack) > self.max_steps:
            stack.pop(0)
        self._redo[key] = []

    def can_undo(self, db) -> bool:
        return len(self._undo.get(str(db.db_path), [])) > 0

    def can_redo(self, db) -> bool:
        return len(self._redo.get(str(db.db_path), [])) > 0

    def get_entries(self, db) -> dict:
        key = str(db.db_path)
        u_stack = self._undo.get(key, [])
        r_stack = self._redo.get(key, [])
        return {
            "undo": [{"index": i, "label": e.get("label", "Edit"), "ts": e.get("ts", "")} for i, e in enumerate(u_stack)],
            "redo": [{"index": i, "label": e.get("label", "Edit"), "ts": e.get("ts", "")} for i, e in enumerate(r_stack)],
        }

    def undo(self, db) -> bool:
        key = str(db.db_path)
        u_stack = self._undo.get(key, [])
        if not u_stack:
            return False
        prev = u_stack.pop()
        self._redo.setdefault(key, []).append({
            "bytes": self._read_db_bytes(db),
            "label": prev.get("label", "Edit"),
            "ts": prev.get("ts", ""),
        })
        self._restore_db_bytes(db, prev["bytes"])
        return True

    def redo(self, db) -> bool:
        key = str(db.db_path)
        r_stack = self._redo.get(key, [])
        if not r_stack:
            return False
        nxt = r_stack.pop()
        self._undo.setdefault(key, []).append({
            "bytes": self._read_db_bytes(db),
            "label": nxt.get("label", "Edit"),
            "ts": nxt.get("ts", ""),
        })
        self._restore_db_bytes(db, nxt["bytes"])
        return True

    def jump_undo(self, db, target_index: int) -> bool:
        key = str(db.db_path)
        u_stack = self._undo.get(key, [])
        if target_index < 0 or target_index >= len(u_stack):
            return False
        while len(u_stack) > target_index:
            if not self.undo(db):
                return False
        return True

    def jump_redo(self, db, target_index: int) -> bool:
        key = str(db.db_path)
        r_stack = self._redo.get(key, [])
        if target_index < 0 or target_index >= len(r_stack):
            return False
        while len(r_stack) > target_index:
            if not self.redo(db):
                return False
        return True


history_manager = ProjectHistoryManager(max_steps=20)
