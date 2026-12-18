import json
import re
import json
import re
import re
from fastapi import APIRouter
from pydantic import BaseModel

from core.library_io import LibraryIO
from core.session import ACTIVE_SESSION, require_active_db
from services.api_clients import ScholarlyAPIClients
from services.graph_builder import GraphBuilderService
from services.ontology import DynamicOntologyService
from services.research_qa import ResearchQAService

router = APIRouter(prefix="/api/discover")


class LitSearchRequest(BaseModel):
    query: str
    year_from: int | None = None
    year_to: int | None = None
    open_access_only: bool = False
    limit: int = 20


class AskLibraryRequest(BaseModel):
    question: str
    scope: str = "library"  # "library", "external", or "both"
    max_passages: int = 10
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""


class ImportSearchHitsRequest(BaseModel):
    papers: list[dict]


@router.post("/search")
def discover_literature(req: LitSearchRequest):
    data = ScholarlyAPIClients().search_literature(
        query=req.query,
        year_from=req.year_from,
        year_to=req.year_to,
        open_access_only=req.open_access_only,
        limit=req.limit,
    )
    db = ACTIVE_SESSION.get("db")
    if db is not None:
        with db._lock:
            rows = db.conn.execute("SELECT id, doi, title FROM sources").fetchall()
        doi_map = {re.sub(r"^https?://(dx\.)?doi\.org/", "", (r["doi"] or "").strip(), flags=re.I).lower(): r["id"] for r in rows if r["doi"]}
        title_map = {re.sub(r"[^a-z0-9]", "", (r["title"] or "").lower()): r["id"] for r in rows if r["title"]}
        for item in data.get("results") or []:
            d_low = (item.get("doi") or "").lower()
            t_norm = re.sub(r"[^a-z0-9]", "", (item.get("title") or "").lower())
            item["in_library_id"] = doi_map.get(d_low) or (title_map.get(t_norm) if len(t_norm) >= 10 else "") or ""
    return data


@router.post("/ask")
def ask_research_question(req: AskLibraryRequest):
    bundle_dir = ACTIVE_SESSION.get("bundle_dir")
    db = ACTIVE_SESSION.get("db")
    return ResearchQAService.answer_question(
        question=req.question,
        db=db,
        bundle_dir=bundle_dir,
        scope=req.scope,
        max_passages=req.max_passages,
        llm_override={"api_key": req.llm_api_key, "base_url": req.llm_base_url, "model": req.llm_model},
    )


@router.post("/add")
def add_discovered_papers(req: ImportSearchHitsRequest):
    _, db = require_active_db()
    added_ids = []
    for p in req.papers or []:
        title = (p.get("title") or "").strip()
        if not title:
            continue
        authors = (p.get("authors") or "Unknown").strip()
        year = str(p.get("year") or "").strip()
        doi = (p.get("doi") or "").strip()
        ck = LibraryIO._generate_cite_key(authors, year, title)
        rec_id = LibraryIO._make_record_id(doi, ck, title)
        db.upsert_source({
            "id": rec_id,
            "cite_key": ck,
            "title": title,
            "authors": authors,
            "year": year,
            "doi": doi,
            "abstract": (p.get("abstract") or "").strip(),
            "citation_count": int(p.get("citation_count") or 0),
        })
        if p.get("is_retracted"):
            db.set_source_tag(rec_id, "#Meta:Retracted", origin="imported", is_active=True)
        added_ids.append(rec_id)

    if added_ids:
        mode = db.get_setting("ontology_mode", "hybrid")
        DynamicOntologyService.rebuild_ontology(db, mode=mode)

    return {
        "status": "added",
        "added_count": len(added_ids),
        "graph": GraphBuilderService.build_graph_payload(db),
    }

class SaveSynthesizedClaimRequest(BaseModel):
    source_id: str
    claim_text: str
    evidence_quote: str = ""
    polarity: str = "consensus"

@router.post("/save-claim")
def save_synthesized_claim(req: SaveSynthesizedClaimRequest):
    from datetime import datetime
    _, db = require_active_db()
    sid = req.source_id.strip()
    cid = f"{sid}::qa::{datetime.now().strftime('%H%M%S%f')}"
    existing = db.get_source_claims(sid)
    existing.append({
        "id": cid,
        "source_id": sid,
        "claim_text": req.claim_text.strip(),
        "metric_label": req.polarity,
        "metric_value": "",
        "evidence_quote": (req.evidence_quote or req.claim_text).strip(),
        "workflow_step": "ai_synthesis",
        "verification_status": "verified" if req.evidence_quote else "unverified",
        "strata_ref": "",
    })
    db.replace_source_claims(sid, existing, replace_origin=False)
    return {"status": "saved", "claim_id": cid}

class ScreenCandidatesRequest(BaseModel):
    criteria: str
    papers: list[dict]

@router.post("/screen")
def screen_discovered_papers(req: ScreenCandidatesRequest):
    db = ACTIVE_SESSION.get("db")
    return ResearchQAService.screen_candidates(
        criteria=req.criteria,
        papers=req.papers,
        db=db,
    )

class BuildEvidenceMatrixRequest(BaseModel):
    external_papers: list[dict] = []
    source_ids: list[str]
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""
    force_refresh: bool = False

@router.post("/evidence-table")
def build_synthesis_evidence_matrix(req: BuildEvidenceMatrixRequest):
    from services.nlp.claim_provenance import ClaimProvenanceService
    bundle_dir, db = require_active_db()
    rows_out = []
    for sid in dict.fromkeys(s.strip() for s in req.source_ids if s.strip()):
        with db._lock:
            row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (sid,)).fetchone()
            tag_rows = db.conn.execute("SELECT tag FROM source_tags WHERE source_id = ? AND is_active = 1", (sid,)).fetchall()
        if not row:
            continue
        src = dict(row)
        tags = [t["tag"] for t in tag_rows]
        if not ClaimProvenanceService.is_empirical_source(src, tags):
            continue
        manifest = json.loads(src.get("strata_manifest_json") or "{}") if src.get("strata_manifest_json") else {}
        ev = manifest.get("evidence_table")
        if (req.llm_api_key or "").strip():
            db.set_setting("nlp_provider", "llm_bridge")
            db.set_setting("llm_api_key", req.llm_api_key.strip())
            if (req.llm_base_url or "").strip(): db.set_setting("llm_base_url", req.llm_base_url.strip())
            if (req.llm_model or "").strip(): db.set_setting("llm_model", req.llm_model.strip())
        has_llm = bool((db.get_setting("llm_api_key") or "").strip()) and db.get_setting("nlp_provider", "llm_bridge") == "llm_bridge"
        is_sparse = isinstance(ev, dict) and (ev.get("_offline_fallback") or ev.get("study_design") == "Empirical Study" or not ev.get("intervention") or not ev.get("comparator"))
        if req.force_refresh or not ev or (has_llm and is_sparse):
            ev = ClaimProvenanceService.extract_structured_evidence(src, db=db, bundle_dir=bundle_dir)
            manifest["evidence_table"] = ev
            db.save_strata_manifest(sid, manifest)
            db.set_source_tag(sid, "#Meta:Empirical_Evidence", origin="enrichment", is_active=True)
        first_author = (src.get("authors") or "Unknown").split(";")[0].split(",")[0].strip()
        rows_out.append({"source_id": sid, "author_year": f"{first_author} {src.get('year') or ''}".strip(), "title": src.get("title") or sid, "evidence": ev})
    for idx_e, ep in enumerate(req.external_papers or []):
        if not isinstance(ep, dict) or not (ep.get("title") or "").strip():
            continue
        pseudo_src = {
            "id": ep.get("source_id") or f"oa_ext_{idx_e}",
            "title": (ep.get("title") or "").strip(),
            "authors": (ep.get("authors") or "Unknown").strip(),
            "year": str(ep.get("year") or "").strip(),
            "abstract": (ep.get("abstract") or "").strip(),
            "quotes": "",
            "pdf_filename": "",
        }
        if not ClaimProvenanceService.is_empirical_source(pseudo_src, []):
            continue
        ev_ext = ClaimProvenanceService.extract_structured_evidence(pseudo_src, db=db, bundle_dir=None)
        first_a = (pseudo_src["authors"] or "Unknown").split(";")[0].split(",")[0].strip()
        rows_out.append({"source_id": pseudo_src["id"], "is_external": True, "author_year": f"{first_a} {pseudo_src['year']}".strip(), "title": pseudo_src["title"], "evidence": ev_ext})
    return {"rows": rows_out}










