from fastapi import APIRouter, HTTPException
from core.session import require_active_db
from core.state import history_manager
from services.graph_builder import GraphBuilderService

router = APIRouter(prefix="/api/history", tags=["history"])


def _safe_db():
    try:
        _, db = require_active_db(); return db
    except Exception:
        return None


@router.get("/status")
def history_status():
    db = _safe_db()
    if not db:
        return {"can_undo": False, "can_redo": False}
    return {"can_undo": history_manager.can_undo(db), "can_redo": history_manager.can_redo(db)}


@router.post("/undo")
def undo_last_action():
    db = _safe_db()
    if not db:
        raise HTTPException(status_code=400, detail="No active project")
    if not history_manager.undo(db):
        raise HTTPException(status_code=400, detail="Nothing to undo")
    return {
        "graph": GraphBuilderService.build_graph_payload(db),
        "can_undo": history_manager.can_undo(db),
        "can_redo": history_manager.can_redo(db),
    }


@router.post("/redo")
def redo_last_action():
    db = _safe_db()
    if not db:
        raise HTTPException(status_code=400, detail="No active project")
    if not history_manager.redo(db):
        raise HTTPException(status_code=400, detail="Nothing to redo")
    return {
        "graph": GraphBuilderService.build_graph_payload(db),
        "can_undo": history_manager.can_undo(db),
        "can_redo": history_manager.can_redo(db),
    }

