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


class SynthesizeSourceRequest(BaseModel):
    source_id: str


@router.get("/graph")
def get_graph():
    _, db = require_active_db()
    return GraphBuilderService.build_graph_payload(db)


@router.post("/ingest/pdf")
async def upload_and_digest_pdf(source_id: str = Form(""), file: UploadFile = File(...)):
    bundle_dir, db = require_active_db()
    with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as tmp:
        tmp.write(await file.read())
        tmp_path = Path(tmp.name)

    try:
        pdf_name = workspace.attach_pdf_to_project(bundle_dir, tmp_path, dest_filename=file.filename)
        parsed = PDFParser.extract_document(bundle_dir / "pdfs" / pdf_name)
    finally:
        tmp_path.unlink(missing_ok=True)

    if source_id:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Target source not found.")
        rec = dict(row)
        rec["pdf_filename"] = pdf_name
        if not rec["doi"] and parsed["primary_doi"]:
            rec["doi"] = parsed["primary_doi"]
        if not rec["abstract"] and parsed["abstract"]:
            rec["abstract"] = parsed["abstract"]
        db.upsert_source(rec)
        target_id = source_id
        title = rec["title"]
        existing_abstract = rec["abstract"]
    else:
        title = parsed["title"] or Path(file.filename).stem
        cite_key = LibraryIO._generate_cite_key(parsed["authors"], "", title)
        target_id = LibraryIO._make_record_id(parsed["primary_doi"], cite_key, title)
        existing_abstract = parsed["abstract"]
        db.upsert_source({
            "id": target_id,
            "cite_key": cite_key,
            "title": title,
            "authors": parsed["authors"] or "Unknown",
            "doi": parsed["primary_doi"],
            "abstract": existing_abstract,
            "pdf_filename": pdf_name,
        })

    db.set_source_tag(target_id, "#Meta:PDF_Available", origin="imported", is_active=True)

    settings = db.get_all_settings()
    provider_name = settings.get("nlp_provider", "llm_bridge")
    nlp = get_nlp_provider(provider_name, settings=settings)

    digest_corpus = parsed["body_text"] or existing_abstract or title
    digest = nlp.summarize_and_tag(title, digest_corpus)
    emb = nlp.embed_texts([f"{title}. {existing_abstract or digest['summary']}"])[0].tobytes()

    if hasattr(nlp, "induce_corpus_ontology"):
        try:
            induced = nlp.induce_corpus_ontology([{"id": target_id, "title": title, "abstract": existing_abstract or digest["summary"]}])
            for t in induced.get(target_id, []):
                db.set_source_tag(target_id, t, origin="nlp", is_active=True)
        except Exception:
            pass

    db.save_nlp_output(
        source_id=target_id,
        summary=digest["summary"],
        auto_tags=digest["tags"],
        concepts=[],
        embedding_bytes=emb,
        model_used=provider_name,
        quotes=digest.get("quotes") or "",
    )

    DynamicOntologyService.rebuild_ontology(db, mode=settings.get("ontology_mode", "hybrid"))
    return {"status": "digested", "source_id": target_id, "graph": GraphBuilderService.build_graph_payload(db)}



@router.post("/ingest/pdfs-batch")
async def upload_pdfs_batch(files: list[UploadFile] = File(...)):
    """Batch-ingests dropped PDFs, matches them to existing records, and extracts in-text citation contexts."""
    bundle_dir, db = require_active_db()
    settings = db.get_all_settings()
    provider_name = settings.get("nlp_provider", "llm_bridge")
    nlp = get_nlp_provider(provider_name, settings=settings)

    matched_count = 0
    created_count = 0
    citations_extracted = 0

    for f in files:
        if not (f.filename or "").lower().endswith(".pdf"):
            continue
        with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as tmp:
            tmp.write(await f.read())
            tmp_path = Path(tmp.name)

        try:
            pdf_name = workspace.attach_pdf_to_project(bundle_dir, tmp_path, dest_filename=f.filename)
            parsed = PDFParser.extract_document(bundle_dir / "pdfs" / pdf_name)
        finally:
            tmp_path.unlink(missing_ok=True)

        stem = Path(f.filename or "document").stem
        existing_id = CitationContextExtractor.match_existing_source(db, parsed, stem)

        if existing_id:
            row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (existing_id,)).fetchone()
            rec = dict(row)
            rec["pdf_filename"] = pdf_name
            if not rec.get("doi") and parsed.get("primary_doi"):
                rec["doi"] = parsed["primary_doi"]
            if not rec.get("abstract") and parsed.get("abstract"):
                rec["abstract"] = parsed["abstract"]
            db.upsert_source(rec)
            target_id = existing_id
            title = rec["title"]
            existing_abstract = rec.get("abstract") or ""
            matched_count += 1
        else:
            title = parsed.get("title") or stem
            cite_key = LibraryIO._generate_cite_key(parsed.get("authors") or "", "", title)
            target_id = LibraryIO._make_record_id(parsed.get("primary_doi") or "", cite_key, title)
            existing_abstract = parsed.get("abstract") or ""
            db.upsert_source({
                "id": target_id,
                "cite_key": cite_key,
                "title": title,
                "authors": parsed.get("authors") or "Unknown",
                "doi": parsed.get("primary_doi") or "",
                "abstract": existing_abstract,
                "pdf_filename": pdf_name,
            })
            created_count += 1

        db.set_source_tag(target_id, "#Meta:PDF_Available", origin="imported", is_active=True)

        body_text = parsed.get("body_text") or ""
        citations_extracted += CitationContextExtractor.extract_and_link_citations(db, target_id, body_text)

        digest_corpus = body_text or existing_abstract or title
        digest = nlp.summarize_and_tag(title, digest_corpus)
        emb = nlp.embed_texts([f"{title}. {existing_abstract or digest['summary']}"])[0].tobytes()
        db.save_nlp_output(
            source_id=target_id,
            summary=digest["summary"],
            auto_tags=digest["tags"],
            concepts=[],
            embedding_bytes=emb,
            model_used=provider_name,
            quotes=digest.get("quotes") or "",
        )

    DynamicOntologyService.rebuild_ontology(db, mode=settings.get("ontology_mode", "hybrid"))
    return {
        "status": "batch_ingested",
        "matched": matched_count,
        "created": created_count,
        "citations_extracted": citations_extracted,
        "graph": GraphBuilderService.build_graph_payload(db),
    }

@router.post("/sources/synthesize")
def synthesize_single_source(req: SynthesizeSourceRequest):
    """Generates an on-demand GenAI synthesis & empirical quotes for one specific source using PDF or open-access text."""
    bundle_dir, db = require_active_db()
    row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (req.source_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found.")
    s = dict(row)

    full_text = ""
    if s["pdf_filename"]:
        pdf_file = bundle_dir / "pdfs" / s["pdf_filename"]
        if pdf_file.exists():
            try:
                full_text = PDFParser.extract_document(pdf_file)["body_text"]
            except Exception:
                pass

    # If no local PDF is attached, try fetching open-access full text / abstract from Semantic Scholar
    if not full_text and s.get("doi"):
        try:
            client = ScholarlyAPIClients()
            s2_list = client.fetch_s2_batch([s["doi"]])
            if s2_list:
                s2_abs = (s2_list[0].get("abstract") or "").strip()
                if s2_abs and len(s2_abs) > len(s.get("abstract") or ""):
                    db.upsert_source({**s, "abstract": s2_abs})
                    s["abstract"] = s2_abs
        except Exception:
            pass

    corpus = full_text or s.get("abstract") or s.get("notes") or s["title"]
    settings = db.get_all_settings()
    provider_name = settings.get("nlp_provider", "llm_bridge")
    nlp = get_nlp_provider(provider_name, settings=settings)

    digest = nlp.summarize_and_tag(s["title"], corpus)
    emb = nlp.embed_texts([f"{s['title']}. {corpus[:1500]}"])[0].tobytes()

    db.save_nlp_output(
        source_id=s["id"],
        summary=digest["summary"],
        auto_tags=[],
        concepts=[],
        embedding_bytes=emb,
        model_used=provider_name,
        quotes=digest.get("quotes") or s.get("quotes") or "",
    )
    return {"status": "synthesized", "source_id": s["id"], "graph": GraphBuilderService.build_graph_payload(db)}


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
    if req.online_sync:
        rep = enrichment_service.enrich_project(db, apply_taxonomy_tags=True)
        suggestions = rep.get("hydrated_suggestions", [])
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
        LLMOntologyAuditor.audit_corpus(db)
        steps_log.append("LLM Ontology Consistency Audit")

    if req.claim_prov:
        from services.nlp.claim_provenance import ClaimProvenanceService
        with db._lock:
            all_srcs = [dict(r) for r in db.conn.execute("SELECT * FROM sources").fetchall()]
            nlp_map = {r["source_id"]: (r["generated_summary"] or "") for r in db.conn.execute("SELECT source_id, generated_summary FROM source_nlp").fetchall()}
        total_claims = 0
        for s_row in all_srcs:
            c_list = ClaimProvenanceService.extract_claims_from_source(s_row, summary="", bundle_dir=bundle_dir)
            if c_list:
                db.replace_source_claims(s_row["id"], c_list, replace_origin=True)
                total_claims += len(c_list)
        steps_log.append(f"Claim Cataloguing ({total_claims} claims catalogued)")

    return {
        "status": "ok",
        "receipt": " -> ".join(steps_log) if steps_log else "No modules executed.",
        "suggestions": suggestions,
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





class StrataImportRequest(BaseModel):
    manifest: dict

class WorkflowParseRequest(BaseModel):
    filename: str = "Makefile"
    content: str

@router.get("/sources/{source_id:path}/claims")
def get_source_claims_endpoint(source_id: str):
    _, db = require_active_db()
    with db._lock:
        row = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (source_id,)).fetchone()
    manifest = json.loads(row["strata_manifest_json"] or "{}") if row and row["strata_manifest_json"] else {}
    return {"source_id": source_id, "claims": db.get_source_claims(source_id), "cohort_samples": manifest.get("cohort_samples") or [], "workflow": manifest.get("workflow") or [], "strata_repo": manifest.get("repo") or ""}

@router.post("/sources/{source_id:path}/claims/extract")
def extract_source_claims_endpoint(source_id: str):
    from services.nlp.claim_provenance import ClaimProvenanceService
    _, db = require_active_db()
    with db._lock:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        nlp_row = db.conn.execute("SELECT generated_summary FROM source_nlp WHERE source_id = ?", (source_id,)).fetchone()
    if not row:
        return {"status": "not_found", "claims": []}
    claims = ClaimProvenanceService.extract_claims_from_source(dict(row), summary="", bundle_dir=bundle_dir)
    db.replace_source_claims(source_id, claims, replace_origin=True)
    samples = ClaimProvenanceService.extract_cohort_samples(dict(row), summary="")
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










