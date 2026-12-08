import tempfile
from pathlib import Path
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import FileResponse

from core.database import ProjectDatabase
from core.library_io import LibraryIO
from core.session import (
    ACTIVE_SESSION,
    OpenProjectRequest,
    SettingsUpdateRequest,
    require_active_db,
    workspace,
)
from services.graph_builder import GraphBuilderService
from services.ontology import DynamicOntologyService
from services.pdf_parser import PDFParser

router = APIRouter(prefix="/api")


@router.get("/projects")
def list_projects():
    active_path = str(ACTIVE_SESSION["bundle_dir"]) if ACTIVE_SESSION["bundle_dir"] else None
    return {
        "workspace_dir": str(workspace.workspace_dir),
        "active_project": active_path,
        "projects": workspace.list_available_projects(),
    }


@router.post("/projects/open")
def open_project(req: OpenProjectRequest):
    if isinstance(ACTIVE_SESSION.get("db"), ProjectDatabase):
        ACTIVE_SESSION["db"].close()
    bundle_dir, db = workspace.open_project(req.bundle_path)
    ACTIVE_SESSION["bundle_dir"] = bundle_dir
    ACTIVE_SESSION["db"] = db
    return {"status": "opened", "project_name": bundle_dir.stem, "graph": GraphBuilderService.build_graph_payload(db)}


@router.post("/projects/save")
def save_project_to_disk():
    bundle_dir, db = require_active_db()
    saved_path = workspace.commit_session_to_disk(bundle_dir, db)
    return {"status": "saved", "saved_path": str(saved_path), "project_name": saved_path.stem}


@router.post("/projects/create")
async def create_project(
    project_name: str = Form(...),
    target_dir: str = Form(""),
    ontology_mode: str = Form("hybrid"),
    file: UploadFile | None = File(None),
):
    if isinstance(ACTIVE_SESSION.get("db"), ProjectDatabase):
        ACTIVE_SESSION["db"].close()

    parent_dir = Path(target_dir) if target_dir.strip() else None
    bundle_dir, db = workspace.create_project(project_name, target_parent_dir=parent_dir)
    db.set_setting("ontology_mode", ontology_mode)

    imported_count = 0
    if file and file.filename:
        suffix = Path(file.filename).suffix.lower()
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(await file.read())
            tmp_path = Path(tmp.name)

        try:
            if suffix == ".pdf":
                pdf_name = workspace.attach_pdf_to_project(bundle_dir, tmp_path, dest_filename=file.filename)
                parsed = PDFParser.extract_document(bundle_dir / "pdfs" / pdf_name)
                title = parsed["title"] or Path(file.filename).stem
                cite_key = LibraryIO._generate_cite_key(parsed["authors"], "", title)
                rec_id = LibraryIO._make_record_id(parsed["primary_doi"], cite_key, title)
                db.upsert_source({
                    "id": rec_id,
                    "cite_key": cite_key,
                    "title": title,
                    "authors": parsed["authors"] or "Unknown",
                    "doi": parsed["primary_doi"],
                    "abstract": parsed["abstract"],
                    "pdf_filename": pdf_name,
                })
                db.set_source_tag(rec_id, "#Meta:PDF_Available", origin="imported", is_active=True)
                imported_count = 1
            else:
                imported_count = LibraryIO.import_file(tmp_path, db)
        finally:
            tmp_path.unlink(missing_ok=True)

    DynamicOntologyService.rebuild_ontology(db, mode=ontology_mode)
    ACTIVE_SESSION["bundle_dir"] = bundle_dir
    ACTIVE_SESSION["db"] = db

    return {
        "status": "created",
        "project_name": bundle_dir.stem,
        "bundle_path": str(bundle_dir),
        "imported_count": imported_count,
        "graph": GraphBuilderService.build_graph_payload(db),
    }


@router.post("/settings")
def update_settings(req: SettingsUpdateRequest):
    _, db = require_active_db()
    rebuild = bool(req.settings.pop("rebuild", False))
    for k, v in req.settings.items():
        db.set_setting(k, v)
    if rebuild:
        mode = req.settings.get("ontology_mode") or db.get_setting("ontology_mode", "hybrid")
        DynamicOntologyService.rebuild_ontology(db, mode=mode)
    return {"status": "saved", "rebuilt": rebuild, "graph": GraphBuilderService.build_graph_payload(db)}


@router.get("/export")
def export_bundle(
    include_project_data: bool = True,
    include_bibliography: bool = True,
    bib_format: str = "ris",
    include_pdfs: bool = True,
):
    bundle_dir, db = require_active_db()
    with db.conn:
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
    bib_bytes = None
    bib_filename = f"library.{bib_format}"
    if include_bibliography:
        bib_bytes, bib_filename = LibraryIO.export_library(db, fmt=bib_format)

    tmp_zip = Path(tempfile.gettempdir()) / f"{bundle_dir.stem}_export.zip"
    workspace.export_project_bundle(
        bundle_dir=bundle_dir,
        output_zip_path=tmp_zip,
        include_project_data=include_project_data,
        bibliography_export_bytes=bib_bytes,
        bibliography_filename=bib_filename,
        include_pdfs=include_pdfs,
    )
    return FileResponse(
        path=str(tmp_zip),
        filename=f"{bundle_dir.stem}_export.zip",
        media_type="application/zip",
    )
