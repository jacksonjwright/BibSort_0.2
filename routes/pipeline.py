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
                    db.conn.execute("DELETE FROM source_tags WHERE origin IN ('nlp', 'cluster', 'taxonomy')")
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

    # Compute embeddings only (leave summaries for PDF upload or single-source ✨ Synthesize button)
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
    report = enrichment_service.enrich_project(db, apply_taxonomy_tags=(mode in ("taxonomy", "hybrid")))
    DynamicOntologyService.rebuild_ontology(db, mode=mode)
    return {
        "status": "enriched",
        "report": report,
        "suggestions": report["hydrated_suggestions"],
        "graph": GraphBuilderService.build_graph_payload(db),
    }
