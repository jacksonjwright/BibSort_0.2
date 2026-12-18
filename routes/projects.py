import csv
import io
from fastapi.responses import Response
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



@router.post("/projects/import-drop")
async def import_dropped_bundle(
    files: list[UploadFile] = File(...),
    rel_paths: list[str] = Form([]),
    auto_open: bool = Form(True),
):
    from fastapi import HTTPException
    import shutil
    from datetime import datetime

    if not files:
        raise HTTPException(status_code=400, detail="No files uploaded.")

    bundle_dir = None
    if len(files) == 1 and Path(files[0].filename).suffix.lower() in (".zip", ".bibsort"):
        suffix = Path(files[0].filename).suffix.lower()
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(await files[0].read())
            tmp_path = Path(tmp.name)
        try:
            named_tmp = tmp_path.parent / files[0].filename
            if named_tmp != tmp_path:
                named_tmp.unlink(missing_ok=True)
                tmp_path.rename(named_tmp)
                tmp_path = named_tmp
            bundle_dir = workspace.import_archive_bundle(tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)
        if bundle_dir is None:
            raise HTTPException(status_code=400, detail="Archive missing project.db.")
    else:
        staging_dir = Path(tempfile.mkdtemp(prefix="bibsort_drop_"))
        try:
            paths_list = rel_paths if len(rel_paths) == len(files) else [f.filename for f in files]
            for up_file, rel in zip(files, paths_list):
                clean_rel = rel.replace("\\", "/").lstrip("/")
                dest = (staging_dir / clean_rel).resolve()
                if not str(dest).startswith(str(staging_dir.resolve())):
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                with open(dest, "wb") as out_f:
                    out_f.write(await up_file.read())

            db_matches = list(staging_dir.rglob("project.db"))
            if not db_matches:
                raise HTTPException(status_code=400, detail="Dropped folder missing project.db.")

            src_bundle = db_matches[0].parent
            base_name = src_bundle.name[:-8] if src_bundle.name.lower().endswith(".bibsort") else src_bundle.name
            safe_name = "".join(c for c in base_name if c.isalnum() or c in (" ", "-", "_")).strip() or "Imported_Project"
            target_bundle = workspace.workspace_dir / f"{safe_name}.bibsort"
            if target_bundle.exists():
                target_bundle = workspace.workspace_dir / f"{safe_name}_{datetime.now().strftime('%H%M%S')}.bibsort"

            shutil.copytree(src_bundle, target_bundle)
            (target_bundle / "pdfs").mkdir(exist_ok=True)
            workspace.register_project_path(target_bundle)
            bundle_dir = target_bundle
        finally:
            shutil.rmtree(staging_dir, ignore_errors=True)

    if auto_open:
        if isinstance(ACTIVE_SESSION.get("db"), ProjectDatabase):
            ACTIVE_SESSION["db"].close()
        opened_dir, db = workspace.open_project(bundle_dir)
        ACTIVE_SESSION["bundle_dir"] = opened_dir
        ACTIVE_SESSION["db"] = db
        return {"status": "opened", "project_name": opened_dir.stem, "bundle_path": str(bundle_dir), "graph": GraphBuilderService.build_graph_payload(db)}

    return {"status": "imported", "project_name": bundle_dir.stem, "bundle_path": str(bundle_dir)}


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
                db.set_source_tag(rec_id, "#Meta:Attachments", origin="imported", is_active=True)
                imported_count = 1
            else:
                imported_count = LibraryIO.import_file(tmp_path, db)
        finally:
            tmp_path.unlink(missing_ok=True)

    existing_tags = db.conn.execute("SELECT COUNT(*) FROM source_tags WHERE tag NOT LIKE '#Meta:%'").fetchone()[0]
    if imported_count > 0 and existing_tags == 0:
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



@router.get("/export/sheets-csv")
def export_google_sheets_csv():
    """Exports the active library, ontology tags, notes, quotes, and citation stances as a Google Sheets-ready CSV."""
    bundle_dir, db = require_active_db()

    sources = db.conn.execute("SELECT * FROM sources ORDER BY year DESC, title ASC").fetchall()
    nlp_by_id = {r["source_id"]: (r["generated_summary"] or "") for r in db.conn.execute("SELECT source_id, generated_summary FROM source_nlp").fetchall()}
    id_to_key = {s["id"]: (s["cite_key"] or s["id"]) for s in sources}

    tags_by_id: dict[str, list[str]] = {}
    for tr in db.conn.execute("SELECT source_id, tag FROM source_tags WHERE is_active = 1 ORDER BY tag").fetchall():
        tags_by_id.setdefault(tr["source_id"], []).append(tr["tag"])

    cites_by_id: dict[str, list[str]] = {}
    cited_by_id: dict[str, list[str]] = {}
    stances_by_id: dict[str, list[str]] = {}

    for er in db.conn.execute("SELECT * FROM edges WHERE is_directed_citation = 1").fetchall():
        src, dst = er["source_from"], er["source_to"]
        src_k, dst_k = id_to_key.get(src, src), id_to_key.get(dst, dst)
        cites_by_id.setdefault(src, []).append(dst_k)
        cited_by_id.setdefault(dst, []).append(src_k)
        stance = er["manual_stance"] if er["manual_stance"] not in (None, "", "none") else (er["citation_stance"] or "neutral")
        rat = (er["stance_rationale"] or "").strip()
        if stance != "neutral" or rat:
            entry = f"{dst_k} [{stance}]" + (f": {rat}" if rat else "")
            stances_by_id.setdefault(src, []).append(entry)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "cite_key", "title", "authors", "year", "doi",
        "citation_count", "local_citations", "pdf_attached",
        "ontology_tags", "cites", "cited_by", "citation_stances",
        "abstract", "generated_summary", "notes", "quotes",
    ])

    for s in sources:
        sid = s["id"]
        writer.writerow([
            s["cite_key"] or "",
            s["title"] or "",
            s["authors"] or "",
            s["year"] or "",
            s["doi"] or "",
            s["citation_count"] or 0,
            len(cited_by_id.get(sid, [])),
            "Yes" if s["pdf_filename"] else "No",
            "; ".join(tags_by_id.get(sid, [])),
            "; ".join(cites_by_id.get(sid, [])),
            "; ".join(cited_by_id.get(sid, [])),
            " | ".join(stances_by_id.get(sid, [])),
            s["abstract"] or "",
            s["notes"] or "",
            s["quotes"] or "",
        ])

    csv_bytes = buf.getvalue().encode("utf-8-sig")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{bundle_dir.stem}_google_sheets.csv"'},
    )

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
    import zipfile, json
    from services.nlp.claim_provenance import ClaimProvenanceService

    with zipfile.ZipFile(tmp_zip, "a", zipfile.ZIP_DEFLATED) as zf:
        all_claims = [dict(r) for r in db.conn.execute("SELECT * FROM source_claims ORDER BY source_id, rowid").fetchall()]
        zf.writestr("catalogued_claims.json", json.dumps(all_claims, indent=2))
        for sr in db.conn.execute("SELECT id, cite_key, strata_manifest_json FROM sources").fetchall():
            if sr["strata_manifest_json"] or any(c["source_id"] == sr["id"] for c in all_claims):
                manifest = ClaimProvenanceService.export_strata_manifest(db, sr["id"])
                slug = (sr["cite_key"] or sr["id"]).replace(":", "_").replace("/", "_")
                zf.writestr(f"strata_manifests/{slug}.strata.json", json.dumps(manifest, indent=2))

    return FileResponse(
        path=str(tmp_zip),
        filename=f"{bundle_dir.stem}_export.zip",
        media_type="application/zip",
    )










