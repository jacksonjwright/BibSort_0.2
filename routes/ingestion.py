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

    db.set_source_tag(target_id, "#Meta:Attachments", origin="imported", is_active=True)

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

        db.set_source_tag(target_id, "#Meta:Attachments", origin="imported", is_active=True)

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



@router.post("/ingest/sources-batch")
async def ingest_sources_batch(files: list[UploadFile] = File(...)):
    """Appends .ris, .bib, .csl.json, .csv, and/or .pdf files into the currently active project."""
    bundle_dir, db = require_active_db()
    bib_files = [f for f in files if f.filename and Path(f.filename).suffix.lower() in {".ris", ".bib", ".json", ".csv"}]
    pdf_files = [f for f in files if f.filename and Path(f.filename).suffix.lower() == ".pdf"]

    imported_bib_count = 0
    for bf in bib_files:
        suffix = Path(bf.filename).suffix.lower()
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(await bf.read())
            tmp_path = Path(tmp.name)
        try:
            imported_bib_count += int(LibraryIO.import_file(tmp_path, db) or 0)
        finally:
            tmp_path.unlink(missing_ok=True)

    if imported_bib_count > 0:
        mode = db.get_all_settings().get("ontology_mode", "taxonomy")
        DynamicOntologyService.rebuild_ontology(db, mode=mode)

    pdf_res = {"matched": 0, "created": 0, "citations_extracted": 0}
    if pdf_files:
        pdf_res = await upload_pdfs_batch(pdf_files)

    return {
        "status": "ok",
        "bib_imported": imported_bib_count,
        "pdf_matched": pdf_res.get("matched", 0),
        "pdf_created": pdf_res.get("created", 0),
        "citations_extracted": pdf_res.get("citations_extracted", 0),
        "graph": GraphBuilderService.build_graph_payload(db),
    }


from fastapi.responses import FileResponse

@router.get("/projects/active/files/{filename:path}")
def serve_project_attachment(filename: str):
    bundle_dir, _ = require_active_db()
    target = (bundle_dir / "pdfs" / Path(filename).name).resolve()
    if not target.exists() or target.parent != (bundle_dir / "pdfs").resolve():
        raise HTTPException(status_code=404, detail="Attachment not found")
    return FileResponse(target)

@router.post("/sources/{source_id:path}/attachments/upload")
async def upload_source_attachment(source_id: str, file: UploadFile = File(...)):
    bundle_dir, db = require_active_db()
    row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    suffix = Path(file.filename or "doc.pdf").suffix or ".pdf"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = Path(tmp.name)
    try:
        stored_name = workspace.attach_pdf_to_project(bundle_dir, tmp_path, dest_filename=file.filename or f"attachment{suffix}")
    finally:
        tmp_path.unlink(missing_ok=True)

    rec = dict(row)
    manifest = json.loads(rec.get("strata_manifest_json") or "{}") if rec.get("strata_manifest_json") else {}
    atts = list(manifest.get("attachments") or [])
    if rec.get("pdf_filename") and not any(a.get("stored_name") == rec["pdf_filename"] for a in atts):
        atts.insert(0, {"stored_name": rec["pdf_filename"], "display_name": rec["pdf_filename"]})
    atts.append({"stored_name": stored_name, "display_name": file.filename or stored_name})
    manifest["attachments"] = atts
    db.save_strata_manifest(source_id, manifest)

    if not rec.get("pdf_filename") and suffix.lower() == ".pdf":
        rec["pdf_filename"] = stored_name
        db.upsert_source(rec)
        db.set_source_tag(source_id, "#Meta:Attachments", origin="imported", is_active=True)

    return {"status": "attached", "attachments": atts, "graph": GraphBuilderService.build_graph_payload(db)}

class RemoveAttachmentRequest(BaseModel):
    stored_name: str

@router.post("/sources/{source_id:path}/attachments/remove")
def remove_source_attachment(source_id: str, req: RemoveAttachmentRequest):
    _, db = require_active_db()
    row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    rec = dict(row)
    manifest = json.loads(rec.get("strata_manifest_json") or "{}") if rec.get("strata_manifest_json") else {}
    atts = list(manifest.get("attachments") or [])
    if rec.get("pdf_filename") and not any(a.get("stored_name") == rec["pdf_filename"] for a in atts):
        atts.insert(0, {"stored_name": rec["pdf_filename"], "display_name": rec["pdf_filename"]})
    atts = [a for a in atts if a.get("stored_name") != req.stored_name]
    manifest["attachments"] = atts
    db.save_strata_manifest(source_id, manifest)

    if rec.get("pdf_filename") == req.stored_name:
        next_pdf = next((a["stored_name"] for a in atts if a["stored_name"].lower().endswith(".pdf")), "")
        rec["pdf_filename"] = next_pdf
        db.upsert_source(rec)
        if not next_pdf:
            db.conn.execute("DELETE FROM source_tags WHERE source_id = ? AND tag = '#Meta:Attachments'", (source_id,))
            db.conn.commit()

    return {"status": "removed", "attachments": atts, "graph": GraphBuilderService.build_graph_payload(db)}

@router.get("/sources/attachment/{filename}/pages")
def get_pdf_attachment_pages(filename: str):
    import fitz
    bundle_dir, _ = require_active_db()
    target = (bundle_dir / "pdfs" / Path(filename).name).resolve()
    if not target.exists() or target.parent != (bundle_dir / "pdfs").resolve():
        raise HTTPException(status_code=404, detail="Attachment not found")
    doc = fitz.open(str(target))
    pages = []
    for idx, page in enumerate(doc):
        rect = page.rect
        w_tot = max(float(rect.width), 1.0)
        h_tot = max(float(rect.height), 1.0)
        svg_markup = page.get_svg_image(text_as_path=False)
        words = [
            {"x0": round(w[0], 2), "y0": round(w[1], 2), "x1": round(w[2], 2), "y1": round(w[3], 2), "text": w[4]}
            for w in page.get_text("words")
        ]
        pages.append({
            "page": idx + 1,
            "width": round(w_tot, 2),
            "height": round(h_tot, 2),
            "svg": svg_markup,
            "words": words,
        })
    doc.close()
    return {"filename": Path(filename).name, "page_count": len(pages), "pages": pages}

class LocateQuotesRequest(BaseModel):
    quotes: list[str] = []

@router.post("/sources/attachment/{filename}/locate-quotes")
def locate_pdf_quotes(filename: str, req: LocateQuotesRequest):
    import fitz
    bundle_dir, _ = require_active_db()
    target = (bundle_dir / "pdfs" / Path(filename).name).resolve()
    if not target.exists() or target.parent != (bundle_dir / "pdfs").resolve():
        raise HTTPException(status_code=404, detail="Attachment not found")
    doc = fitz.open(str(target))
    results = []
    for raw_q in (req.quotes or []):
        q = " ".join(str(raw_q or "").split()).strip()
        if len(q) < 6:
            continue
        found_page = None
        rects = []
        # Try full normalized quote first, then 65-char prefix fallback if punctuation/ligature differs
        candidates = [q]
        if len(q) > 70:
            candidates.append(q[:65])
        for page_idx, page in enumerate(doc):
            for cand in candidates:
                hits = page.search_for(cand, quads=False)
                if hits:
                    found_page = page_idx + 1
                    for r in hits:
                        rects.append({"x0": round(r.x0, 2), "y0": round(r.y0, 2), "x1": round(r.x1, 2), "y1": round(r.y1, 2)})
                    break
            if found_page:
                break
        if found_page:
            results.append({"quote_text": raw_q, "page": found_page, "rects": rects})
    doc.close()
    return {"filename": Path(filename).name, "matches": results}

