import json
import tempfile
from pathlib import Path
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from core.library_io import LibraryIO
from core.session import enrichment_service, require_active_db, workspace
from services.api_clients import ScholarlyAPIClients
from services.graph_builder import GraphBuilderService
from services.nlp import get_nlp_provider
from services.ontology import DynamicOntologyService
from services.pdf_parser import PDFParser
from services.citation_context import CitationContextExtractor

router = APIRouter(prefix="/api")



class StrataImportRequest(BaseModel):
    manifest: dict

class WorkflowParseRequest(BaseModel):
    filename: str = "Makefile"
    content: str

@router.get("/sources/{source_id:path}/claims")
def get_source_claims_endpoint(source_id: str):
    bundle_dir, db = require_active_db()
    with db._lock:
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (source_id,)).fetchone()
    manifest = json.loads(row["strata_manifest_json"] or "{}") if row and row["strata_manifest_json"] else {}
    return {"source_id": source_id, "claims": db.get_source_claims(source_id), "cohort_samples": manifest.get("cohort_samples") or [], "workflow": manifest.get("workflow") or [], "strata_repo": manifest.get("repo") or ""}

@router.post("/sources/{source_id:path}/claims/extract")
def extract_source_claims_endpoint(source_id: str):
    from services.nlp.claim_provenance import ClaimProvenanceService
    bundle_dir, db = require_active_db()
    with db._lock:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        nlp_row = db.conn.execute("SELECT generated_summary FROM source_nlp WHERE source_id = ?", (source_id,)).fetchone()
    if not row:
        return {"status": "not_found", "claims": []}
    claims = ClaimProvenanceService.extract_claims_from_source(dict(row), summary="", bundle_dir=bundle_dir)
    db.replace_source_claims(source_id, claims, replace_origin=True)
    samples = ClaimProvenanceService.extract_cohort_samples(dict(row), summary="", bundle_dir=bundle_dir)
    manifest = json.loads(row["strata_manifest_json"] or "{}") if row["strata_manifest_json"] else {}
    manifest["cohort_samples"] = samples
    db.save_strata_manifest(source_id, manifest)
    return {"status": "ok", "count": len(claims), "claims": db.get_source_claims(source_id), "cohort_samples": samples}

@router.post("/sources/{source_id:path}/strata/import")
def import_source_strata_endpoint(source_id: str, req: StrataImportRequest):
    from services.nlp.claim_provenance import ClaimProvenanceService
    _, db = require_active_db()
    stats = ClaimProvenanceService.import_strata_manifest(db, source_id, req.manifest)
    return {"status": "imported", **stats, "claims": db.get_source_claims(source_id)}

@router.post("/sources/{source_id:path}/strata/workflow")
def attach_source_workflow_endpoint(source_id: str, req: WorkflowParseRequest):
    from services.nlp.claim_provenance import ClaimProvenanceService
    _, db = require_active_db()
    steps = ClaimProvenanceService.parse_workflow_file(req.content, req.filename)
    with db._lock:
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (source_id,)).fetchone()
    manifest = json.loads(row["strata_manifest_json"] or "{}") if row and row["strata_manifest_json"] else {}
    manifest["workflow"] = steps
    db.save_strata_manifest(source_id, manifest)
    return {"status": "ok", "steps": steps}

@router.get("/sources/{source_id:path}/strata/export")
def export_source_strata_endpoint(source_id: str):
    from services.nlp.claim_provenance import ClaimProvenanceService
    _, db = require_active_db()
    return ClaimProvenanceService.export_strata_manifest(db, source_id)












