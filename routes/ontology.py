from services.nlp.claim_provenance import ClaimProvenanceService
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



@router.post("/pipeline/run-nlp")
def run_nlp_batch():
    """Runs fast whole-library GenAI 4-axis ontology induction, embeddings, and edge stance classification (no per-paper summaries)."""
    _, db = require_active_db()
    settings = db.get_all_settings()
    provider_name = settings.get("nlp_provider", "llm_bridge")
    nlp = get_nlp_provider(provider_name, settings=settings)

    sources = [dict(r) for r in db.conn.execute("SELECT * FROM sources").fetchall()]
    if not sources:
        return {"status": "empty", "processed": 0, "graph": GraphBuilderService.build_graph_payload(db)}

    tag_rows = db.conn.execute("SELECT source_id, tag FROM source_tags WHERE is_active = 1").fetchall()
    existing_by_id: dict[str, list[str]] = {}
    for tr in tag_rows:
        if not tr["tag"].startswith("#Meta:"):
            existing_by_id.setdefault(tr["source_id"], []).append(tr["tag"])
    for s in sources:
        s["existing_tags"] = existing_by_id.get(s["id"], [])

    corpus_tag_map: dict[str, list[str]] = {}
    if hasattr(nlp, "induce_corpus_ontology"):
        try:
            print(f"[GENAI] Inducing 4-axis ontology across {len(sources)} papers via {nlp.model}...")
            for start in range(0, len(sources), 60):
                batch = sources[start : start + 60]
                corpus_tag_map.update(nlp.induce_corpus_ontology(batch))

            if corpus_tag_map:
                with db.conn:
                    db.conn.execute("DELETE FROM source_tags WHERE origin != 'manual' AND tag NOT LIKE '#Meta:%'")
                    db.conn.execute("DELETE FROM ontology_palette")
                for sid, tags in corpus_tag_map.items():
                    for t in tags:
                        db.set_source_tag(sid, t, origin="nlp", is_active=True)
                print(f"[GENAI] Clean 4-axis ontology assigned to {len(corpus_tag_map)} sources.")
        except Exception as exc:
            import traceback
            traceback.print_exc()
            print(f"[GENAI ERROR] {exc}. Falling back to offline local_lite.")
            nlp = get_nlp_provider("local_lite")
            provider_name = "local_lite"

    # Compute embeddings only (leave summaries for PDF upload or single-source âœ¨ Synthesize button)
    texts = [f"{s['title']}. {s['abstract'] or ''}" for s in sources]
    vecs = nlp.embed_texts(texts)
    for s, vec in zip(sources, vecs):
        per_doc_tags = []
        if s["id"] not in corpus_tag_map:
            per_doc_tags = nlp.summarize_and_tag(s["title"], s["abstract"] or s["title"]).get("tags", [])
        db.save_nlp_output(
            source_id=s["id"],
            summary="",
            auto_tags=per_doc_tags,
            concepts=[],
            embedding_bytes=vec.tobytes(),
            model_used=provider_name,
        )

    edges = db.conn.execute("SELECT * FROM edges").fetchall()
    src_map = {s["id"]: s for s in sources}
    for e in edges:
        a = src_map.get(e["source_from"])
        b = src_map.get(e["source_to"])
        if not a or not b:
            continue
        res = nlp.classify_stance(
            f"{a['title']} {a['abstract'] or ''}",
            f"{b['title']} {b['abstract'] or ''}",
            citation_context=e["stance_rationale"] or "",
        )
        db.upsert_edge(
            source_from=e["source_from"],
            source_to=e["source_to"],
            is_directed_citation=bool(e["is_directed_citation"]),
            citation_stance=e["citation_stance"],
            nlp_stance=res["stance"],
            rationale=res["rationale"],
        )

    DynamicOntologyService.rebuild_ontology(db, mode=settings.get("ontology_mode", "hybrid"))
    return {"status": "nlp_complete", "processed": len(sources), "graph": GraphBuilderService.build_graph_payload(db)}


@router.post("/pipeline/enrich-online")
def enrich_online():
    _, db = require_active_db()
    mode = db.get_setting("ontology_mode", "hybrid")
    report = enrichment_service.enrich_project(db, apply_taxonomy_tags=(db.get_setting("online_taxonomy_sync", True) is not False and mode in ("taxonomy", "hybrid")))
    DynamicOntologyService.rebuild_ontology(db, mode=mode)
    return {
        "status": "enriched",
        "report": report,
        "suggestions": report["hydrated_suggestions"],
        "graph": GraphBuilderService.build_graph_payload(db),
    }





class UnifiedPipelineRequest(BaseModel):
    execution_mode: str = "rebuild"  # "rebuild" | "modify"
    preserve_custom: bool = True
    offline_tax: bool = True
    online_sync: bool = False
    fetch_oa_pdfs: bool = True
    genai_llm: bool = False
    llm_audit: bool = False
    claim_prov: bool = True
    min_cluster_size: int = 0
    llm_base_url: str = ""
    llm_model: str = ""
    llm_api_key: str = ""


@router.post("/pipeline/execute")
def execute_unified_ontology_pipeline(req: UnifiedPipelineRequest):
    """Single unified entry point driven by the 2D 8-bit PCB circuit state."""
    bundle_dir, db = require_active_db()
    steps_log: list[str] = []

    db.set_setting("min_cluster_size", int(req.min_cluster_size or 0))
    db.set_setting("llm_ontology_audit", bool(req.llm_audit))
    db.set_setting("online_taxonomy_sync", bool(req.online_sync))
    if req.llm_base_url:
        db.set_setting("llm_base_url", req.llm_base_url.strip())
    if req.llm_model:
        db.set_setting("llm_model", req.llm_model.strip())
    if req.llm_api_key:
        db.set_setting("llm_api_key", req.llm_api_key.strip())

    any_active = req.preserve_custom or req.offline_tax or req.online_sync or req.genai_llm or req.llm_audit or req.claim_prov

    if req.execution_mode == "rebuild":
        with db.conn:
            if req.preserve_custom:
                db.conn.execute("DELETE FROM source_tags WHERE origin != 'manual' AND tag NOT LIKE '#Meta:%'")
            else:
                db.conn.execute("DELETE FROM source_tags WHERE tag NOT LIKE '#Meta:%'")
        steps_log.append("Wiped auto-tags (preserved custom tags)" if req.preserve_custom else "Wiped ALL ontology tags (including custom tags)")
        if not any_active:
            return {
                "status": "cleared",
                "receipt": "Cleared all ontology tags (all 5 modules OFF).",
                "suggestions": [],
                "graph": GraphBuilderService.build_graph_payload(db),
            }

    if req.offline_tax:
        db.set_setting("ontology_mode", "taxonomy")
        DynamicOntologyService.rebuild_ontology(db, mode="taxonomy")
        steps_log.append("Offline Taxonomy (OpenAlex Subfields + MeSH + Rules)")

    suggestions = []
    healing_suggestions = []
    if req.online_sync:
        db.set_setting("auto_fetch_oa_pdfs", bool(req.fetch_oa_pdfs))
        rep = enrichment_service.enrich_project(db, apply_taxonomy_tags=True, bundle_dir=bundle_dir, fetch_oa_pdfs=bool(req.fetch_oa_pdfs))
        suggestions = rep.get("hydrated_suggestions", [])
        healing_suggestions = rep.get("healing_suggestions", [])
        steps_log.append(f"Online Sync (enriched {rep.get('records_enriched', 0)}, linked {rep.get('directed_citations_linked', 0)} citations)")

    if req.genai_llm:
        settings = db.get_all_settings()
        has_key = "localhost" in (settings.get("llm_base_url") or "") or bool((settings.get("llm_api_key") or "").strip())
        if has_key:
            db.set_setting("nlp_provider", "llm_bridge")
            run_nlp_batch()
            steps_log.append(f"GenAI LLM ({settings.get('llm_model') or 'configured'})")
        else:
            steps_log.append("GenAI LLM skipped (no API key configured)")

    if req.llm_audit:
        from services.nlp.taxonomy.llm_auditor import LLMOntologyAuditor
        db.set_setting("llm_ontology_audit", True); LLMOntologyAuditor.audit_tags(db)
        steps_log.append("LLM Ontology Consistency Audit")

    if req.claim_prov:
        with db._lock:
            all_srcs = [dict(r) for r in db.conn.execute("SELECT * FROM sources").fetchall()]
            nlp_map = {r["source_id"]: (r["generated_summary"] or "") for r in db.conn.execute("SELECT source_id, generated_summary FROM source_nlp").fetchall()}
        total_claims = 0
        for s_row in all_srcs:
            c_list = ClaimProvenanceService.extract_claims_from_source(s_row, summary=nlp_map.get(s_row["id"], ""), bundle_dir=bundle_dir)
            if c_list:
                db.replace_source_claims(s_row["id"], c_list, replace_origin=True)
                total_claims += len(c_list)
        steps_log.append(f"Claim Cataloguing ({total_claims} claims catalogued)")

    with db._lock:
        all_srcs = [dict(r) for r in db.conn.execute("SELECT * FROM sources").fetchall()]
        tag_rows = db.conn.execute("SELECT source_id, tag FROM source_tags WHERE is_active = 1").fetchall()
    tags_by_src = {}
    for tr in tag_rows:
        tags_by_src.setdefault(tr["source_id"], []).append(tr["tag"])
    with db._tx():
        db.conn.execute("DELETE FROM source_tags WHERE tag IN ('#Meta:Has_PDF', '#Meta:No_PDF')")
    for srow in all_srcs:
        pdf_fn = (srow.get("pdf_filename") or "").strip()
        manifest = json.loads(srow.get("strata_manifest_json") or "{}") if srow.get("strata_manifest_json") else {}
        has_att = bool(pdf_fn or (manifest.get("attachments") or []))
        if has_att:
            db.set_source_tag(srow["id"], "#Meta:Open_Access", origin="pipeline", is_active=True)
            db.set_source_tag(srow["id"], "#Meta:Attachments", origin="pipeline", is_active=True)
        if ClaimProvenanceService.is_empirical_source(srow, tags_by_src.get(srow["id"], [])):
            db.set_source_tag(srow["id"], "#Meta:Empirical_Evidence", origin="pipeline", is_active=True)
            if not manifest.get("evidence_rows"):
                ev_rows = ClaimProvenanceService.extract_structured_evidence(srow, db=db, bundle_dir=bundle_dir)
                manifest["evidence_rows"] = ev_rows
                db.save_strata_manifest(srow["id"], manifest)
    return {
        "status": "ok",
        "receipt": " -> ".join(steps_log) if steps_log else "No modules executed.",
        "suggestions": suggestions,
        "healing_suggestions": healing_suggestions,
        "graph": GraphBuilderService.build_graph_payload(db),
    }








class PurgePipelineRequest(BaseModel):
    wipe_auto_tags: bool = False
    wipe_custom_tags: bool = False
    wipe_citations: bool = False
    wipe_genai: bool = False
    wipe_claims: bool = False


@router.post("/pipeline/purge")
def purge_pipeline_layer(req: PurgePipelineRequest):
    """Surgically purges only the checked data layers while preserving all unchecked layers."""
    _, db = require_active_db()
    cleared: list[str] = []

    with db.conn:
        if req.wipe_auto_tags:
            db.conn.execute("DELETE FROM source_tags WHERE origin != 'manual' AND tag NOT LIKE '#Meta:%'")
            cleared.append("Auto-Tags")
        if req.wipe_custom_tags:
            db.conn.execute("DELETE FROM source_tags WHERE origin = 'manual' AND tag NOT LIKE '#Meta:%'")
            cleared.append("Custom Tags")
        if req.wipe_citations:
            db.conn.execute("DELETE FROM edges WHERE is_directed_citation = 1")
            db.conn.execute("UPDATE sources SET citation_count = 0")
            cleared.append("Online Citations & Counts")
        if req.wipe_genai:
            db.conn.execute("DELETE FROM source_nlp")
            db.conn.execute("UPDATE sources SET quotes = ''")
            db.conn.execute("DELETE FROM source_tags WHERE origin = 'nlp'")
            db.conn.execute("UPDATE edges SET nlp_stance = 'neutral', stance_rationale = '' WHERE manual_stance IN ('', 'none') OR manual_stance IS NULL")
            cleared.append("GenAI Summaries & Auto-Stances")
        if req.wipe_claims:
            db.conn.execute("DELETE FROM source_claims")
            db.conn.execute("UPDATE sources SET strata_manifest_json = NULL")
            cleared.append("Claims & Workflows")

    msg = f"Purged: {', '.join(cleared)} (all unchecked layers preserved)." if cleared else "No layers selected to purge."
    return {"status": "purged", "receipt": msg, "graph": GraphBuilderService.build_graph_payload(db)}






















