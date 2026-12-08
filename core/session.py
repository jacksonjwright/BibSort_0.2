from pathlib import Path
from fastapi import HTTPException
from pydantic import BaseModel

from core.database import ProjectDatabase
from core.workspace import WorkspaceManager
from services.enrichment import OnlineEnrichmentService

workspace = WorkspaceManager()
enrichment_service = OnlineEnrichmentService()

ACTIVE_SESSION: dict[str, Path | ProjectDatabase | None] = {
    "bundle_dir": None,
    "db": None,
}


def require_active_db() -> tuple[Path, ProjectDatabase]:
    bundle_dir = ACTIVE_SESSION.get("bundle_dir")
    db = ACTIVE_SESSION.get("db")
    if not isinstance(bundle_dir, Path) or not isinstance(db, ProjectDatabase):
        raise HTTPException(status_code=400, detail="No active project loaded. Open or create a project first.")
    return bundle_dir, db


class OpenProjectRequest(BaseModel):
    bundle_path: str


class TagMutationRequest(BaseModel):
    source_id: str
    tag: str
    is_active: bool


class StanceMutationRequest(BaseModel):
    source_from: str
    source_to: str
    manual_stance: str
    rationale: str = ""


class SettingsUpdateRequest(BaseModel):
    settings: dict


class AddSuggestedWorkRequest(BaseModel):
    title: str
    authors: str
    year: str
    doi: str = ""
    abstract: str = ""
    citation_count: int = 0
