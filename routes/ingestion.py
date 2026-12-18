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
    return {"status": "digested", "source_id": target_id, "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=set((db.get_setting("surf_layers_meta", {}) or {}).keys()) | ({lid} if lid else set()))}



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
    return {"status": "synthesized", "source_id": s["id"], "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=set((db.get_setting("surf_layers_meta", {}) or {}).keys()) | ({lid} if lid else set()))}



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

    return {"status": "attached", "attachments": atts, "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=set((db.get_setting("surf_layers_meta", {}) or {}).keys()) | ({lid} if lid else set()))}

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

    return {"status": "removed", "attachments": atts, "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=set((db.get_setting("surf_layers_meta", {}) or {}).keys()) | ({lid} if lid else set()))}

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

class SurfBibliographyRequest(BaseModel):
    source_id: str
    layer_id: str

@router.post("/sources/surf-bibliography")
def surf_source_bibliography(req: SurfBibliographyRequest):
    import hashlib, re, urllib.parse
    _, db = require_active_db()
    sid = req.source_id.strip()
    layer_tag = f"#Meta:SurfLayer:{req.layer_id.strip()}"
    with db._lock:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (sid,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    src = dict(row)
    client = ScholarlyAPIClients()

    doi = (src.get("doi") or "").strip()
    if not doi and src.get("title"):
        found = client.find_best_doi_by_title_author(src["title"], src.get("authors") or "")
        if found.get("best") and found["best"].get("doi"):
            doi = found["best"]["doi"].strip()
            with db._tx():
                db.conn.execute("UPDATE sources SET doi = ? WHERE id = ?", (doi, sid))

    refs = client.fetch_references_for_doi(doi) if doi else []

    def _norm_t(t: str) -> str:
        return re.sub(r"[^a-z0-9]", "", (t or "").lower())

    with db._lock:
        existing_rows = db.conn.execute("SELECT id, doi, title FROM sources").fetchall()
    doi_to_id = {}
    title_to_id = {}
    for r in existing_rows:
        if r["doi"]:
            clean_d = re.sub(r"^https?://(dx\.)?doi\.org/", "", r["doi"].strip(), flags=re.I).lower()
            doi_to_id[clean_d] = r["id"]
        nt = _norm_t(r["title"] or "")
        if len(nt) >= 10:
            title_to_id[nt] = r["id"]

    spawned_ids = []
    for r in refs[:120]:
        r_doi_low = re.sub(r"^https?://(dx\.)?doi\.org/", "", (r["doi"] or "").strip(), flags=re.I).lower()
        r_title_norm = _norm_t(r["title"])
        target_id = doi_to_id.get(r_doi_low) or (title_to_id.get(r_title_norm) if len(r_title_norm) >= 10 else None)
        if not target_id:
            seed = r_doi_low or r_title_norm
            target_id = f"surf_{hashlib.sha1(seed.encode('utf-8')).hexdigest()[:12]}"
            db.upsert_source({
                "id": target_id,
                "cite_key": target_id,
                "title": r["title"],
                "authors": r["authors"],
                "year": r["year"],
                "doi": r_doi_low,
                "abstract": "",
                "citation_count": r["citation_count"],
            })
            if r_doi_low:
                doi_to_id[r_doi_low] = target_id
            if len(r_title_norm) >= 10:
                title_to_id[r_title_norm] = target_id
        if target_id == sid:
            continue
        db.set_source_tag(target_id, layer_tag, origin="surf", is_active=True)
        with db._tx():
            db.conn.execute(
                """
                INSERT INTO edges (source_from, source_to, is_directed_citation, citation_stance, nlp_stance, manual_stance, stance_rationale)
                VALUES (?, ?, 1, 'neutral', 'neutral', 'none', 'Surfed reference')
                ON CONFLICT(source_from, source_to) DO UPDATE SET is_directed_citation = 1
                """,
                (sid, target_id),
            )
        spawned_ids.append(target_id)

    # Cross-reference all existing library DOIs against newly surfed DOIs in one OpenAlex batch query
    cross_edges = 0
    library_dois = [d for d, src_id in doi_to_id.items() if src_id != sid and d]
    if library_dois and spawned_ids:
        oa_to_local = {}
        for start in range(0, min(len(library_dois), 150), 50):
            chunk = library_dois[start:start + 50]
            filt = "|".join("https://doi." + "org/" + urllib.parse.quote(d, safe="/") for d in chunk)
            res = client.request_json("https://api.openalex." + f"org/works?filter=doi:{filt}&per-page=50&select=id,doi,referenced_works")
            for w in (res or {}).get("results") or []:
                wd = re.sub(r"^https?://(dx\.)?doi\.org/", "", str(w.get("doi") or ""), flags=re.I).lower().strip()
                local_id = doi_to_id.get(wd)
                oa_short = str(w.get("id") or "").split("/")[-1]
                if local_id and oa_short:
                    oa_to_local[oa_short] = (local_id, [rw.split("/")[-1] for rw in (w.get("referenced_works") or []) if "/" in str(rw)])
        local_to_oa = {loc_id: oa_id for oa_id, (loc_id, _) in oa_to_local.items()}
        spawned_set = set(spawned_ids)
        with db._tx():
            for oa_id, (from_id, ref_oa_ids) in oa_to_local.items():
                for ref_oa in ref_oa_ids:
                    to_tuple = oa_to_local.get(ref_oa)
                    if not to_tuple:
                        continue
                    to_id = to_tuple[0]
                    if from_id == to_id or (from_id not in spawned_set and to_id not in spawned_set):
                        continue
                    db.conn.execute(
                        """
                        INSERT INTO edges (source_from, source_to, is_directed_citation, citation_stance, nlp_stance, manual_stance, stance_rationale)
                        VALUES (?, ?, 1, 'neutral', 'neutral', 'none', 'Cross-referenced library citation')
                        ON CONFLICT(source_from, source_to) DO UPDATE SET is_directed_citation = 1
                        """,
                        (from_id, to_id),
                    )
                    cross_edges += 1

    return {
        "status": "ok",
        "source_id": sid,
        "layer_id": req.layer_id.strip(),
        "count": len(spawned_ids),
        "cross_edges": cross_edges,
        "node_ids": spawned_ids,
        "graph": GraphBuilderService.build_graph_payload(db),
    }
@router.delete("/sources/surf-layer/{layer_id}")
def delete_surf_layer(layer_id: str):
    _, db = require_active_db()
    lid = layer_id.strip()
    layer_tag = f"#Meta:SurfLayer:{lid}"
    deleted_stubs = 0
    with db._tx():
        tagged_sids = [r["source_id"] for r in db.conn.execute("SELECT DISTINCT source_id FROM source_tags WHERE tag = ?", (layer_tag,)).fetchall()]
        db.conn.execute("DELETE FROM source_tags WHERE tag = ?", (layer_tag,))
        db.conn.execute("DELETE FROM edges WHERE stance_rationale = ?", (f"SurfLayer:{lid}",))
        for m_sid in tagged_sids:
            rem_tags = [r["tag"] for r in db.conn.execute("SELECT tag FROM source_tags WHERE source_id = ? AND is_active = 1", (m_sid,)).fetchall()]
            has_real_tags = any(not str(t).startswith("#Meta:") for t in rem_tags)
            if not has_real_tags:
                db.conn.execute("DELETE FROM edges WHERE source_from = ? OR source_to = ?", (m_sid, m_sid))
                db.conn.execute("DELETE FROM source_tags WHERE source_id = ?", (m_sid,))
                db.conn.execute("DELETE FROM sources WHERE id = ?", (m_sid,))
                deleted_stubs += 1
    meta_map = db.get_setting("surf_layers_meta", {}) or {}
    if isinstance(meta_map, dict) and lid in meta_map:
        meta_map.pop(lid, None)
        db.set_setting("surf_layers_meta", meta_map)
    return {"status": "ok", "layer_id": lid, "deleted_stubs": deleted_stubs, "graph": GraphBuilderService.build_graph_payload(db)}
class SurfCandidatesRequest(BaseModel):
    source_id: str

class SurfCommitRequest(BaseModel):
    source_id: str
    mode: str = "new_layer"
    layer_id: str = ""
    parent_layer_id: str = "root"
    papers: list[dict] = []

@router.post("/sources/surf-candidates")
def fetch_surf_candidates(req: SurfCandidatesRequest):
    import re
    _, db = require_active_db()
    sid = req.source_id.strip()
    with db._lock:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (sid,)).fetchone()
        existing_rows = db.conn.execute("SELECT id, doi, title FROM sources").fetchall()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found")
    src = dict(row)
    client = ScholarlyAPIClients()

    doi = (src.get("doi") or "").strip()
    if not doi and src.get("title"):
        found = client.find_best_doi_by_title_author(src["title"], src.get("authors") or "")
        if found.get("best") and found["best"].get("doi"):
            doi = found["best"]["doi"].strip()
            with db._tx():
                db.conn.execute("UPDATE sources SET doi = ? WHERE id = ?", (doi, sid))

    refs = client.fetch_references_for_doi(doi) if doi else []
    citing = client.fetch_citing_works_for_doi(doi, limit=80) if doi else []
    _nt = lambda t: re.sub(r"[^a-z0-9]", "", (t or "").lower())
    doi_to_id = {re.sub(r"^https?://(dx\.)?doi\.org/", "", r["doi"].strip(), flags=re.I).lower(): r["id"] for r in existing_rows if r["doi"]}
    title_to_id = {_nt(r["title"]): r["id"] for r in existing_rows if len(_nt(r["title"])) >= 10}

    candidates, seen = [], set()
    for direction, pool in [("reference", refs), ("citing", citing)]:
        for p in pool[:100]:
            d_low = re.sub(r"^https?://(dx\.)?doi\.org/", "", (p.get("doi") or "").strip(), flags=re.I).lower()
            t_norm = _nt(p.get("title") or "")
            key = d_low or t_norm
            if not key or key in seen:
                continue
            seen.add(key)
            ex_id = doi_to_id.get(d_low) or (title_to_id.get(t_norm) if len(t_norm) >= 10 else None)
            if ex_id == sid:
                continue
            ex_layers = []
            if ex_id:
                t_rows = db.conn.execute("SELECT tag FROM source_tags WHERE source_id = ? AND is_active = 1", (ex_id,)).fetchall()
                t_list = [r["tag"] for r in t_rows]
                if any(not str(t).startswith("#Meta:") for t in t_list):
                    ex_layers.append("Base Layer")
                meta_map = db.get_setting("surf_layers_meta", {}) or {}
                for t in t_list:
                    if str(t).startswith("#Meta:SurfLayer:"):
                        l_key = str(t)[len("#Meta:SurfLayer:"):]
                        lbl = (meta_map.get(l_key) or {}).get("label") or f"Layer {l_key}"
                        if lbl not in ex_layers:
                            ex_layers.append(lbl)
            candidates.append({"doi": d_low, "title": p.get("title") or d_low, "authors": p.get("authors") or "", "year": str(p.get("year") or ""), "citation_count": int(p.get("citation_count") or 0), "direction": direction, "in_library_id": ex_id or "", "existing_layers": ex_layers})
    return {"status": "ok", "source_id": sid, "candidates": candidates}

class SurfMembershipRequest(BaseModel):
    source_id: str
    layer_id: str
    member: bool


@router.post("/sources/surf-membership")
def update_surf_layer_membership(req: SurfMembershipRequest):
    _, db = require_active_db()
    sid = req.source_id.strip()
    lid = req.layer_id.strip()
    row = db.conn.execute("SELECT id, title, abstract FROM sources WHERE LOWER(id) = LOWER(?)", (sid,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Source not found.")
    sid = row["id"]

    if lid == "root":
        db.set_source_tag(sid, "#Meta:Base_Layer", origin="user", is_active=bool(req.member))
        db.set_source_tag(sid, "#Meta:SurfLayer:Layer0", origin="user", is_active=bool(req.member))
        db.set_source_tag(sid, "#Meta:Excluded_Base", origin="user", is_active=not bool(req.member))
        if req.member:
            # Ensure promoted paper has at least one curated tag so Base Layer classifies & renders it cleanly
            cur_tags = [r["tag"] for r in db.conn.execute("SELECT tag FROM source_tags WHERE source_id = ? AND is_active = 1", (sid,)).fetchall()]
            if not any(not t.startswith("#Meta:") for t in cur_tags):
                try:
                    from services.nlp.dynamic_ontology import DynamicOntologyService
                    DynamicOntologyService.rebuild_ontology(db, mode=db.get_setting("ontology_mode", "hybrid"))
                except Exception:
                    pass

    else:
        tag = f"#Meta:SurfLayer:{lid}"
        db.set_source_tag(sid, tag, origin="user", is_active=bool(req.member))

    updated_tags = [r["tag"] for r in db.conn.execute("SELECT tag FROM source_tags WHERE source_id = ? AND is_active = 1", (sid,)).fetchall()]
    all_surf_ids = set((db.get_setting("surf_layers_meta", {}) or {}).keys()) | {t.split(":", 2)[2] for t in updated_tags if t.startswith("#Meta:SurfLayer:")}
    return {"status": "ok", "source_id": sid, "layer_id": lid, "member": bool(req.member), "tags": updated_tags, "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=all_surf_ids)}


@router.post("/sources/surf-commit")
def commit_surf_candidates(req: SurfCommitRequest):
    import hashlib, re, urllib.parse
    _, db = require_active_db()
    sid = req.source_id.strip()
    _srow = db.conn.execute("SELECT id FROM sources WHERE LOWER(id) = LOWER(?)", (sid,)).fetchone()
    if _srow: sid = _srow["id"]
    is_new_layer = (req.mode == "new_layer")
    lid = req.layer_id.strip()
    layer_tag = f"#Meta:SurfLayer:{lid}" if lid else ""
    if is_new_layer and layer_tag:
        db.set_source_tag(sid, layer_tag, origin="surf", is_active=True)
    _nt = lambda t: re.sub(r"[^a-z0-9]", "", (t or "").lower())

    with db._lock:
        existing_rows = db.conn.execute("SELECT id, doi, title FROM sources").fetchall()
    doi_to_id = {re.sub(r"^https?://(dx\.)?doi\.org/", "", r["doi"].strip(), flags=re.I).lower(): r["id"] for r in existing_rows if r["doi"]}
    title_to_id = {_nt(r["title"]): r["id"] for r in existing_rows if len(_nt(r["title"])) >= 10}

    spawned_ids = []
    for p in req.papers:
        d_low = re.sub(r"^https?://(dx\.)?doi\.org/", "", (p.get("doi") or "").strip(), flags=re.I).lower()
        t_norm = _nt(p.get("title") or "")
        target_id = doi_to_id.get(d_low) or (title_to_id.get(t_norm) if len(t_norm) >= 10 else None)
        if not target_id:
            seed = d_low or t_norm or str(len(spawned_ids))
            target_id = f"surf_{hashlib.sha1(seed.encode('utf-8')).hexdigest()[:12]}"
            db.upsert_source({"id": target_id, "cite_key": target_id, "title": p.get("title") or d_low, "authors": p.get("authors") or "", "year": str(p.get("year") or ""), "doi": d_low, "abstract": "", "citation_count": int(p.get("citation_count") or 0)})
            if d_low: doi_to_id[d_low] = target_id
            if len(t_norm) >= 10: title_to_id[t_norm] = target_id
        if target_id == sid:
            continue
        db.set_source_tag(target_id, layer_tag or "#Type:Surfed_Source", origin="surf", is_active=True)
        src_from, src_to = (target_id, sid) if (p.get("direction") == "citing") else (sid, target_id)
        rationale = f"SurfLayer:{lid}" if layer_tag else "Surfed citation"
        with db._tx():
            db.conn.execute("INSERT INTO edges (source_from, source_to, is_directed_citation, citation_stance, nlp_stance, manual_stance, stance_rationale) VALUES (?, ?, 1, 'neutral', 'neutral', 'none', ?) ON CONFLICT(source_from, source_to) DO NOTHING", (src_from, src_to, rationale))
        spawned_ids.append(target_id)

    if is_new_layer and lid and spawned_ids:
        client = ScholarlyAPIClients()
        lib_dois = [d for d, s_id in doi_to_id.items() if s_id != sid and d]
        oa_to_local = {}
        for start in range(0, min(len(lib_dois), 150), 50):
            filt = "|".join("https://doi." + "org/" + urllib.parse.quote(d, safe="/") for d in lib_dois[start:start + 50])
            res = client.request_json("https://api.openalex." + f"org/works?filter=doi:{filt}&per-page=50&select=id,doi,referenced_works")
            for w in (res or {}).get("results") or []:
                wd = re.sub(r"^https?://(dx\.)?doi\.org/", "", str(w.get("doi") or ""), flags=re.I).lower().strip()
                if doi_to_id.get(wd) and w.get("id"):
                    oa_to_local[str(w["id"]).split("/")[-1]] = (doi_to_id[wd], [rw.split("/")[-1] for rw in (w.get("referenced_works") or []) if "/" in str(rw)])
        spawned_set = set(spawned_ids)
        with db._tx():
            for _, (from_id, ref_oas) in oa_to_local.items():
                for roa in ref_oas:
                    to_id = oa_to_local.get(roa, (None,))[0]
                    if to_id and from_id != to_id and (from_id in spawned_set or to_id in spawned_set):
                        db.conn.execute("INSERT INTO edges (source_from, source_to, is_directed_citation, citation_stance, nlp_stance, manual_stance, stance_rationale) VALUES (?, ?, 1, 'neutral', 'neutral', 'none', ?) ON CONFLICT(source_from, source_to) DO NOTHING", (from_id, to_id, f"SurfLayer:{lid}"))
    if is_new_layer and lid:
        meta_map = db.get_setting("surf_layers_meta", {}) or {}
        if not isinstance(meta_map, dict):
            meta_map = {}
        used_nums = {int(v.get("layer_num", 0)) for v in meta_map.values() if isinstance(v, dict)}
        next_num = 1
        while next_num in used_nums:
            next_num += 1
        parent_id = (req.parent_layer_id or "root").strip() or "root"
        sibling_orders = [int(v.get("sort_order", 0)) for v in meta_map.values() if isinstance(v, dict) and (v.get("parent_layer_id") or "root") == parent_id]
        next_order = max([-1] + sibling_orders) + 1
        anchor_row = db.conn.execute("SELECT authors, year FROM sources WHERE id = ?", (sid,)).fetchone()
        first_a = (anchor_row["authors"] or "Paper").split(";")[0].split(",")[0].strip() if anchor_row else "Paper"
        yr_s = f", {anchor_row['year']}" if (anchor_row and anchor_row["year"]) else ""
        meta_map[lid] = {
            "anchor_id": sid,
            "parent_layer_id": parent_id,
            "layer_num": next_num,
            "sort_order": next_order,
            "label": f"Layer {next_num} [{first_a}{yr_s}]",
        }
        db.set_setting("surf_layers_meta", meta_map)
    return {"status": "ok", "source_id": sid, "mode": req.mode, "layer_id": lid, "count": len(spawned_ids), "node_ids": spawned_ids, "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=set((db.get_setting("surf_layers_meta", {}) or {}).keys()) | ({lid} if lid else set()))}
@router.get("/sources/surf-layer/{layer_id}")
def get_surf_layer_graph(layer_id: str, stack: str = ""):
    _, db = require_active_db()
    wanted = {x.strip() for x in stack.split(",") if x.strip()}
    if layer_id.strip():
        wanted.add(layer_id.strip())
    return {"status": "ok", "layer_id": layer_id, "graph": GraphBuilderService.build_graph_payload(db, include_surf_layers=wanted)}
class SurfReorderRequest(BaseModel):
    order_map: dict[str, int] = {}

@router.post("/sources/surf-layers/reorder")
def reorder_surf_layers(req: SurfReorderRequest):
    _, db = require_active_db()
    meta_map = db.get_setting("surf_layers_meta", {}) or {}
    if isinstance(meta_map, dict):
        for lid, ord_val in (req.order_map or {}).items():
            if lid in meta_map and isinstance(meta_map[lid], dict):
                meta_map[lid]["sort_order"] = int(ord_val)
        db.set_setting("surf_layers_meta", meta_map)
    return {"status": "ok"}
class SurfLayerPhysicsRequest(BaseModel):
    layer_id: str
    physics: dict = {}

@router.post("/sources/surf-layers/physics")
def save_surf_layer_physics(req: SurfLayerPhysicsRequest):
    _, db = require_active_db()
    lid = (req.layer_id or "").strip()
    if lid and lid != "root":
        meta_map = db.get_setting("surf_layers_meta", {}) or {}
        if isinstance(meta_map, dict) and lid in meta_map and isinstance(meta_map[lid], dict):
            meta_map[lid]["physics"] = req.physics or {}
            db.set_setting("surf_layers_meta", meta_map)
    return {"status": "ok"}











