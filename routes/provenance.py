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
    return {"source_id": source_id, "claims": db.get_source_claims(source_id), "notes": manifest.get("notes") or [], "cohort_samples": manifest.get("cohort_samples") or [], "evidence_table": manifest.get("evidence_table") or None, "workflow": manifest.get("workflow") or [], "strata_repo": manifest.get("repo") or ""}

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

class CustomClaimRequest(BaseModel):
    source_id: str = ""
    claim_text: str
    quote_text: str = ""
    quote_source: str = ""
    pdf_filename: str = ""
    page_num: int = 1
    verification_status: str = "custom"

@router.post("/sources/claims/custom")
def create_custom_source_claim(req: CustomClaimRequest):
    import uuid
    _, db = require_active_db()
    sid = req.source_id.strip()
    with db._lock:
        row = db.conn.execute("SELECT id FROM sources WHERE id = ?", (sid,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    claim_id = f"{sid}::custom::{uuid.uuid4().hex[:8]}"
    step_loc = f"pdf:{req.pdf_filename.strip()}:p{int(req.page_num or 1)}" if (req.quote_source == "pdf" and req.pdf_filename.strip()) else ("abstract" if req.quote_text.strip() else "custom")
    db.replace_source_claims(
        sid,
        [{
            "id": claim_id,
            "source_id": sid,
            "claim_text": req.claim_text.strip(),
            "metric_label": "",
            "metric_value": "",
            "evidence_quote": req.quote_text.strip(),
            "workflow_step": step_loc,
            "verification_status": "custom",
            "strata_ref": req.pdf_filename.strip(),
        }],
        replace_origin=False,
    )
    db.set_source_tag(sid, "#Meta:Provenance:Catalogued_Claims", origin="manual", is_active=True)
    return {"status": "ok", "claims": db.get_source_claims(sid), "graph": GraphBuilderService.build_graph_payload(db)}

class NoteDeleteRequest(BaseModel):
    source_id: str
    note_id: str

class NoteCreateWithIdRequest(BaseModel):
    source_id: str
    text: str
    quote_text: str = ""
    quote_source: str = ""
    pdf_filename: str = ""
    page_num: int = 1

@router.post("/sources/notes/add")
def add_source_note_body(req: NoteCreateWithIdRequest):
    import uuid
    from datetime import datetime, timezone
    _, db = require_active_db()
    sid = req.source_id.strip()
    with db._tx():
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (sid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Source not found")
        manifest = json.loads(row["strata_manifest_json"] or "{}") if row["strata_manifest_json"] else {}
        notes = list(manifest.get("notes") or [])
        notes.append({
            "id": f"note_{uuid.uuid4().hex[:10]}",
            "text": req.text.strip(),
            "quote_text": req.quote_text.strip(),
            "quote_source": req.quote_source.strip(),
            "pdf_filename": req.pdf_filename.strip(),
            "page_num": int(req.page_num or 1),
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        manifest["notes"] = notes
        db.conn.execute("UPDATE sources SET strata_manifest_json = ? WHERE id = ?", (json.dumps(manifest), sid))
    db.set_source_tag(sid, "#Meta:Annotated", origin="manual", is_active=True)
    return {"status": "ok", "notes": notes, "graph": GraphBuilderService.build_graph_payload(db)}

@router.post("/sources/notes/delete")
def delete_source_note_body(req: NoteDeleteRequest):
    _, db = require_active_db()
    sid = req.source_id.strip()
    nid = req.note_id.strip()
    with db._tx():
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (sid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Source not found")
        manifest = json.loads(row["strata_manifest_json"] or "{}") if row["strata_manifest_json"] else {}
        notes = [n for n in (manifest.get("notes") or []) if str(n.get("id")) != nid]
        manifest["notes"] = notes
        db.conn.execute("UPDATE sources SET strata_manifest_json = ? WHERE id = ?", (json.dumps(manifest), sid))
    if not notes:
        with db._tx():
            db.conn.execute("DELETE FROM source_tags WHERE source_id = ? AND tag = ?", (sid, "#Meta:Annotated"))
    return {"status": "ok", "notes": notes, "graph": GraphBuilderService.build_graph_payload(db)}

class ClaimUpdateRequest(BaseModel):
    source_id: str
    claim_id: str
    claim_text: str

class NoteUpdateRequest(BaseModel):
    source_id: str
    note_id: str
    text: str

@router.post("/sources/claims/update")
def update_source_claim_body(req: ClaimUpdateRequest):
    _, db = require_active_db()
    with db._tx():
        db.conn.execute(
            "UPDATE source_claims SET claim_text = ? WHERE id = ? AND source_id = ?",
            (req.claim_text.strip(), req.claim_id.strip(), req.source_id.strip()),
        )
    return {"status": "ok", "claims": db.get_source_claims(req.source_id.strip())}

@router.post("/sources/notes/update")
def update_source_note_body(req: NoteUpdateRequest):
    _, db = require_active_db()
    sid = req.source_id.strip()
    nid = req.note_id.strip()
    with db._tx():
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (sid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Source not found")
        manifest = json.loads(row["strata_manifest_json"] or "{}") if row["strata_manifest_json"] else {}
        notes = list(manifest.get("notes") or [])
        for n in notes:
            if str(n.get("id")) == nid:
                n["text"] = req.text.strip()
        manifest["notes"] = notes
        db.conn.execute("UPDATE sources SET strata_manifest_json = ? WHERE id = ?", (json.dumps(manifest), sid))
    return {"status": "ok", "notes": notes}

class ClaimDeleteRequest(BaseModel):
    source_id: str
    claim_id: str

@router.post("/sources/claims/delete")
def delete_source_claim_body(req: ClaimDeleteRequest):
    _, db = require_active_db()
    sid = req.source_id.strip()
    cid = req.claim_id.strip()
    with db._tx():
        db.conn.execute("DELETE FROM source_claims WHERE id = ? AND source_id = ?", (cid, sid))
    remaining = db.get_source_claims(sid)
    if not remaining:
        with db._tx():
            db.conn.execute("DELETE FROM source_tags WHERE source_id = ? AND tag = ?", (sid, "#Meta:Provenance:Catalogued_Claims"))
    return {"status": "ok", "claims": remaining, "graph": GraphBuilderService.build_graph_payload(db)}

class SourceEvidenceSaveRequest(BaseModel):
    source_id: str
    evidence: dict

class SourceEvidenceGateRequest(BaseModel):
    source_id: str
    enabled: bool

@router.post("/sources/evidence/toggle-gate")
def toggle_source_evidence_gate(req: SourceEvidenceGateRequest):
    _, db = require_active_db()
    sid = req.source_id.strip()
    if req.enabled:
        db.set_source_tag(sid, "#Meta:Empirical_Evidence", origin="manual", is_active=True)
    else:
        with db._tx():
            db.conn.execute("DELETE FROM source_tags WHERE source_id = ? AND tag = ?", (sid, "#Meta:Empirical_Evidence"))
    return {"status": "ok", "enabled": req.enabled, "graph": GraphBuilderService.build_graph_payload(db)}

@router.post("/sources/evidence/extract")
def extract_source_evidence_route(req: SourceEvidenceGateRequest):
    from services.nlp.claim_provenance import ClaimProvenanceService
    bundle_dir, db = require_active_db()
    sid = req.source_id.strip()
    with db._lock:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (sid,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    src = dict(row)
    ev = ClaimProvenanceService.extract_structured_evidence(src, db=db, bundle_dir=bundle_dir)
    manifest = json.loads(src.get("strata_manifest_json") or "{}") if src.get("strata_manifest_json") else {}
    manifest["evidence_table"] = ev
    db.save_strata_manifest(sid, manifest)
    db.set_source_tag(sid, "#Meta:Empirical_Evidence", origin="enrichment", is_active=True)
    return {"status": "ok", "evidence": ev, "graph": GraphBuilderService.build_graph_payload(db)}

@router.post("/sources/evidence/save")
def save_source_evidence_route(req: SourceEvidenceSaveRequest):
    _, db = require_active_db()
    sid = req.source_id.strip()
    with db._lock:
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (sid,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    manifest = json.loads(row["strata_manifest_json"] or "{}") if row["strata_manifest_json"] else {}
    manifest["evidence_table"] = req.evidence
    db.save_strata_manifest(sid, manifest)
    return {"status": "ok", "evidence": req.evidence}

