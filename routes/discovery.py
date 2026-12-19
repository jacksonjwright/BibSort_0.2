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












class VerifyDraftRequest(BaseModel):
    draft_text: str
    llm_api_key: str = ""
    rate_limit_guard: bool = True
    llm_base_url: str = ""
    llm_model: str = ""


@router.post("/verify-draft")
def verify_manuscript_draft(req: VerifyDraftRequest):
    from pathlib import Path
    from services.nlp.llm_bridge import OpenAICompatibleLLMProvider
    bundle_dir, db = require_active_db()
    raw_in = (req.draft_text or "").strip()
    parse_only = raw_in.startswith("__PARSE_ONLY__")
    text = raw_in[len("__PARSE_ONLY__"):].strip() if parse_only else raw_in
    if not text:
        return {"items": [], "stats": {"total_claims": 0, "supported": 0, "contradicted": 0, "unverified": 0}}

    if (req.llm_api_key or "").strip():
        db.set_setting("nlp_provider", "llm_bridge")
        db.set_setting("llm_api_key", req.llm_api_key.strip())
        if (req.llm_base_url or "").strip():
            db.set_setting("llm_base_url", req.llm_base_url.strip())
        if (req.llm_model or "").strip():
            db.set_setting("llm_model", req.llm_model.strip())

    with db._lock:
        src_rows = [dict(r) for r in db.conn.execute("SELECT id, cite_key, title, authors, year, doi, abstract, quotes, pdf_filename, strata_manifest_json FROM sources").fetchall()]

    # Index library sources by (surname_lower, year) and cite_key
    import unicodedata
    def _norm_surname(raw: str) -> str:
        s = unicodedata.normalize("NFKD", raw or "").encode("ascii", "ignore").decode("ascii").lower()
        return re.sub(r"\s+", " ", re.sub(r"[^a-z\-\s]", "", s)).strip()

    particles = {"van", "von", "de", "del", "della", "di", "da", "dos", "du", "le", "la", "der", "den", "ten", "ter"}
    import unicodedata
    def _norm_surname(raw: str) -> str:
        s = unicodedata.normalize("NFKD", raw or "").encode("ascii", "ignore").decode("ascii").lower()
        return re.sub(r"\s+", " ", re.sub(r"[^a-z\-\s]", "", s)).strip()

    particles = {"van", "von", "de", "del", "della", "di", "da", "dos", "du", "le", "la", "der", "den", "ten", "ter"}
    by_author_year: dict[tuple[str, str], list[dict]] = {}
    by_cite_key: dict[str, dict] = {}
    for s in src_rows:
        ck = (s.get("cite_key") or "").strip().lower()
        if ck:
            by_cite_key[ck] = s
        yr = str(s.get("year") or "").strip()[:4]
        auths = [a.strip() for a in re.split(r"[;&]|\band\b", s.get("authors") or "", flags=re.I) if a.strip()]
        for a in auths:
            if "," in a:
                raw_sur = a.split(",")[0].strip()
            else:
                parts = a.split()
                idx_p = len(parts) - 1
                while idx_p > 0 and parts[idx_p - 1].lower().rstrip(".") in particles:
                    idx_p -= 1
                raw_sur = " ".join(parts[idx_p:])
            sur = _norm_surname(raw_sur)
            if sur and yr:
                by_author_year.setdefault((sur, yr), []).append(s)
                last_tok = sur.split()[-1]
                if last_tok != sur:
                    by_author_year.setdefault((last_tok, yr), []).append(s)

    norm_text = re.sub(r"([a-zA-Z\u00C0-\u017F])-\s*\n\s*([a-zA-Z\u00C0-\u017F])", r"\1-\2", text)
    body_text = re.split(r"\n\s*(?:References|Bibliography|Works Cited|Literature Cited)\s*\n", norm_text, maxsplit=1, flags=re.I)[0]
    raw_sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\u201c\"(\[])", re.sub(r"\s+", " ", body_text)) if len(s.strip()) >= 15]
    sur_pat = r"(?:(?:[Vv]an|[Vv]on|[Dd]e|[Dd]el|[Dd]ella|[Dd]i|[Dd]a|[Dd]os|[Dd]u|[Ll]e|[Ll]a|[Dd]er|[Dd]en|[Tt]en|[Tt]er)\s+)*[A-Z\u00C0-\u017F][a-zA-Z\u00C0-\u017F\-']{1,}(?:\s+[A-Z\u00C0-\u017F][a-zA-Z\u00C0-\u017F\-']{1,})?"
    paren_re = re.compile(r"[\(\[]([^()\[\]]*?\b(?:19|20)\d{2}[a-z]?\b[^()\[\]]*?)[\)\]]")
    narr_re = re.compile(rf"\b({sur_pat})(?:\s+et\s+al\.|\s+(?:&|and)\s+{sur_pat})?\s*[\(\[]((?:19|20)\d{{2}}[a-z]?)[\)\]]")
    item_re = re.compile(rf"({sur_pat})(?:\s+et\s+al\.|\s+(?:&|and)\s+{sur_pat})?[,\s]+((?:19|20)\d{{2}}[a-z]?)")
    has_llm = (not parse_only) and bool((db.get_setting("llm_api_key") or "").strip()) and db.get_setting("nlp_provider", "llm_bridge") == "llm_bridge"
    llm = None
    if has_llm:
        llm = OpenAICompatibleLLMProvider(
            base_url=(db.get_setting("llm_base_url", "https://googleapis.com") or "").strip(),
            model=(db.get_setting("llm_model", "gemini-3.5-flash-lite") or "").strip(),
            api_key=(db.get_setting("llm_api_key", "") or "").strip(),
        )

    def _get_source_passage(src: dict, claim: str) -> tuple[str, str]:
        pdf_text = ""
        pdf_name = (src.get("pdf_filename") or "").strip()
        if pdf_name and bundle_dir and (Path(bundle_dir) / "pdfs" / pdf_name).exists():
            try:
                from services.pdf_parser import PDFParser
                parsed = PDFParser.extract_document(Path(bundle_dir) / "pdfs" / pdf_name)
                pdf_text = (parsed.get("body_text") or "").strip()[:36000]
            except Exception:
                pass
        read_mode = "full_text" if pdf_text else ("abstract_only" if (src.get("abstract") or "").strip() else "metadata_only")
        corpus = "\n".join(x for x in [src.get("quotes") or "", pdf_text, src.get("abstract") or "", src.get("title") or ""] if x).strip()
        sents = [x.strip() for x in re.split(r"(?<=[.!?])\s+", re.sub(r"\s+", " ", corpus)) if len(x.strip()) >= 25]
        if not sents:
            return src.get("title") or "", read_mode
        q_words = set(re.findall(r"[a-z0-9]{4,}", claim.lower()))
        scored = sorted(
            enumerate(sents),
            key=lambda iv: len(q_words & set(re.findall(r"[a-z0-9]{4,}", iv[1].lower()))) + (0.4 if re.search(r"\b(found|showed|result|significan|no\s+effect|no\s+evidence|improv|increas|decreas|reduc|heterogeneit|develop|social|environment)\b", iv[1], re.I) else 0),
            reverse=True,
        )
        chunks, used_idx = [], set()
        for bi, _ in scored:
            if any(abs(bi - u) <= 2 for u in used_idx):
                continue
            used_idx.add(bi)
            chunks.append(" ".join(sents[bi : min(len(sents), bi + 2)]))
            if len(chunks) >= 3:
                break
        return (" [...] ".join(chunks))[:1350], read_mode

    results_out = []
    counts = {"supported": 0, "contradicted": 0, "unverified": 0}

    for sent in raw_sents:
        cited_pairs = []
        seen_cits = set()
        prev_end = 0
        for pm in paren_re.finditer(sent):
            grp = pm.group(1)
            seg = sent[prev_end:pm.start()]
            seg = re.split(r"(?<=[.!?])\s+", seg)[-1]
            clause_before = re.sub(r"\s+", " ", paren_re.sub("", seg)).strip(" ,;:")
            if not clause_before:
                clause_before = re.sub(r"\s+", " ", paren_re.sub("", sent[:pm.start()])).strip(" ,;:")
            prev_end = pm.end()
            for im in item_re.finditer(grp):
                au, yr = im.group(1).strip(), im.group(2).strip()[:4]
                k = (au.lower(), yr)
                if k not in seen_cits:
                    seen_cits.add(k)
                    cited_pairs.append((au, yr, f"{au}, {yr}", im.group(0).strip(), clause_before))
        for nm in narr_re.finditer(sent):
            au, yr = nm.group(1).strip(), nm.group(2).strip()[:4]
            k = (au.lower(), yr)
            if k not in seen_cits:
                seen_cits.add(k)
                full_clean = re.sub(r"\s+", " ", paren_re.sub("", sent)).strip()
                cited_pairs.append((au, yr, f"{au} ({yr})", nm.group(0).strip(), full_clean))

        if not cited_pairs:
            continue

        for au, yr, disp_cit, raw_span, clean_claim in cited_pairs:
            matches = by_author_year.get((_norm_surname(au), yr), [])
            if len(matches) > 1:
                span_low = _norm_surname(raw_span)
                co_hits = [m for m in matches if any(tok in span_low for tok in _norm_surname(m.get("authors") or "").split() if len(tok) >= 4 and tok != _norm_surname(au))]
                if co_hits:
                    matches = co_hits
            if not matches:
                counts["unverified"] += 1
                results_out.append({
                    "claim": clean_claim,
                    "citation_label": disp_cit,
                "raw_span": raw_span,
                    "raw_span": raw_span,
                    "author": au,
                    "year": yr,
                    "in_library": False,
                    "source_id": "",
                    "title": "",
                    "verdict": "unverified",
                    "read_mode": "missing",
                    "rationale": f"No paper matching {au} ({yr}) was found in your active project.",
                    "quote": "",
                })
                continue

            src = matches[0]
            passage, read_mode = _get_source_passage(src, clean_claim)
            if read_mode == "metadata_only":
                counts["unverified"] += 1
                results_out.append({
                    "claim": clean_claim,
                    "citation_label": disp_cit,
                    "raw_span": raw_span,
                    "author": au,
                    "year": yr,
                    "in_library": True,
                    "source_id": src["id"],
                    "title": src.get("title") or src["id"],
                    "verdict": "unverified",
                    "read_mode": "metadata_only",
                    "rationale": "No abstract or PDF is stored for this source yet — open the source and run Enrich or attach its PDF to verify.",
                    "quote": "",
                })
                continue
            verdict = "unverified"
            rationale = "Pending semantic audit."
            quote = passage

            if llm and passage and not req.rate_limit_guard:
                try:
                    v_prompt = (
                        "Audit whether the cited scholarly source supports, contradicts, or fails to substantiate the manuscript claim.\n"
                        "Return JSON strictly with keys: verdict ('supported' | 'contradicted' | 'unverified'), rationale (1 concise sentence), quote (exact verbatim sentence from the source excerpt).\n\n"
                        f"Manuscript Claim: {clean_claim}\n"
                        f"Cited Source: {src.get('title')} ({yr})\n"
                        f"Source Excerpt: {passage}"
                    )
                    vres = llm._chat_json(v_prompt, timeout=30, rate_limit_guard=False)
                    if isinstance(vres, dict) and vres.get("verdict") in ("supported", "contradicted", "unverified"):
                        verdict = vres["verdict"]
                        rationale = str(vres.get("rationale") or rationale).strip()
                        if str(vres.get("quote") or "").strip():
                            quote = str(vres["quote"]).strip()
                except Exception:
                    pass
            elif not llm and not parse_only:
                c_toks = set(re.findall(r"[a-z0-9]{4,}", clean_claim.lower()))
                p_toks = set(re.findall(r"[a-z0-9]{4,}", passage.lower()))
                overlap = len(c_toks & p_toks) / max(1, len(c_toks))
                has_neg_diff = bool(re.search(r"\b(no\s+positive|no\s+evidence|no\s+effect|failed\s+to|did\s+not)\b", passage, re.I)) != bool(re.search(r"\b(no\s+positive|no\s+evidence|no\s+effect|failed\s+to|did\s+not)\b", clean_claim, re.I))
                if has_neg_diff and overlap >= 0.2:
                    verdict = "contradicted"
                    rationale = "Polarity mismatch detected between claim and source text (offline heuristic)."
                elif overlap >= 0.22:
                    verdict = "supported"
                    rationale = f"Lexical claim overlap ({int(overlap * 100)}%) confirmed in source text."
                else:
                    verdict = "unverified"
                    rationale = "Low direct overlap in available abstract/PDF excerpt."

            counts[verdict] = counts.get(verdict, 0) + 1
            results_out.append({
                "claim": clean_claim,
                "citation_label": disp_cit,
                "raw_span": raw_span,
                "author": au,
                "year": yr,
                "in_library": True,
                "source_id": src["id"],
                "title": src.get("title") or src["id"],
                "verdict": verdict,
                "read_mode": read_mode,
                "rationale": rationale,
                "quote": quote,
            })

    # Single-call batch LLM audit when Rate-Limit Guard is enabled
    if llm and req.rate_limit_guard:
        matched_indices = [i for i, item in enumerate(results_out) if item.get("in_library") and item.get("quote")]
        for b_start in range(0, len(matched_indices), 8):
            chunk_idxs = matched_indices[b_start : b_start + 8]
            batch_payload = [
                {
                    "idx": i,
                    "claim": results_out[i]["claim"],
                    "source": f"{results_out[i]['title']} ({results_out[i]['year']})",
                    "excerpt": results_out[i]["quote"],
                }
                for i in chunk_idxs
            ]
            b_prompt = (
                "Evaluate EACH item independently against its OWN `claim` and `excerpt` ONLY — NEVER carry context from other items. IMPORTANT: Sentences often synthesize multiple citations where each source supports one specific construct or sub-claim (for example, a paper titled 'Gender identity: the subjective fit account' cited in a sentence mentioning 'subjective fit' and 'free energy' is cited specifically for 'subjective fit'). Mark verdict=\"supported\" if the excerpt substantiates the overall claim OR the specific construct/mechanism attributable to that source; mark verdict=\"contradicted\" ONLY if the excerpt directly refutes the claim; mark verdict=\"unverified\" only if the excerpt does not support any relevant part of the claim.\n"
                "Return JSON strictly with schema: {\"audits\": [{\"idx\": <int>, \"verdict\": \"supported\"|\"contradicted\"|\"unverified\", \"rationale\": \"<1 concise sentence>\", \"quote\": \"<verbatim sentence from excerpt>\"}]}\n\n"
                f"Items:\n{json.dumps(batch_payload, ensure_ascii=False)}"
            )
            try:
                bres = llm._chat_json(b_prompt, timeout=75, rate_limit_guard=True)
                audit_map = {int(a["idx"]): a for a in (bres.get("audits") or []) if isinstance(a, dict) and "idx" in a}
                for i in chunk_idxs:
                    a = audit_map.get(i)
                    if not a:
                        continue
                    v = str(a.get("verdict") or "").lower().strip()
                    if v in ("supported", "contradicted", "unverified"):
                        old_v = results_out[i]["verdict"]
                        counts[old_v] = max(0, counts.get(old_v, 0) - 1)
                        counts[v] = counts.get(v, 0) + 1
                        results_out[i]["verdict"] = v
                    if str(a.get("rationale") or "").strip():
                        results_out[i]["rationale"] = str(a["rationale"]).strip()
                    if str(a.get("quote") or "").strip():
                        results_out[i]["quote"] = str(a["quote"]).strip()
            except Exception as exc:
                print(f"[BATCH VERIFY FALLBACK] {exc}")

    return {
        "items": results_out,
        "engine_mode": f"genai: {db.get_setting('llm_model', 'llm')}" if llm else "offline_heuristic",
        "stats": {
            "total_claims": len(results_out),
            "supported": counts["supported"],
            "contradicted": counts["contradicted"],
            "unverified": counts["unverified"],
        },
    }



from fastapi import UploadFile, File

@router.post("/extract-draft-text")
async def extract_draft_file_text(file: UploadFile = File(...)):
    import base64, fitz
    raw = await file.read()
    fname = (file.filename or "draft").lower()
    rendered_pages = []
    if fname.endswith(".pdf"):
        doc = fitz.open(stream=raw, filetype="pdf")
        pages = []
        for idx, page in enumerate(doc):
            pages.append(page.get_text("text"))
            if idx < 25:
                pix = page.get_pixmap(dpi=135, alpha=False)
                b64 = base64.b64encode(pix.tobytes("png")).decode("ascii")
                words = [{"x0": round(w[0] * (135/72), 1), "y0": round(w[1] * (135/72), 1), "x1": round(w[2] * (135/72), 1), "y1": round(w[3] * (135/72), 1), "text": w[4]} for w in page.get_text("words")]
                rendered_pages.append({
                    "page": idx + 1,
                    "width": pix.width,
                    "height": pix.height,
                    "image_data_url": f"data:image/png;base64,{b64}",
                    "words": words,
                })
        text = "\n\n".join(p.strip() for p in pages if p.strip())
    else:
        text = raw.decode("utf-8", errors="replace").strip()
    return {"filename": file.filename, "text": text[:60000], "pages": rendered_pages}



from fastapi.responses import StreamingResponse

@router.post("/verify-draft-stream")
def verify_manuscript_draft_stream(req: VerifyDraftRequest):
    import json as _json
    from services.nlp.llm_bridge import OpenAICompatibleLLMProvider

    def event_stream():
        # Reuse verify_manuscript_draft preparation by running single-item/small-batch NDJSON stream
        bundle_dir, db = require_active_db()
        if (req.llm_api_key or "").strip():
            db.set_setting("nlp_provider", "llm_bridge")
            db.set_setting("llm_api_key", req.llm_api_key.strip())
            if (req.llm_base_url or "").strip():
                db.set_setting("llm_base_url", req.llm_base_url.strip())
            if (req.llm_model or "").strip():
                db.set_setting("llm_model", req.llm_model.strip())

        # First parse & resolve all citations locally (instantaneous)
        local_req = VerifyDraftRequest(draft_text=req.draft_text, llm_api_key="", rate_limit_guard=False)
        # Temporarily force local parse by passing internal flag via draft_text prefix
        parsed = verify_manuscript_draft(VerifyDraftRequest(draft_text="__PARSE_ONLY__" + req.draft_text, rate_limit_guard=False))
        items = parsed.get("items") or []
        yield _json.dumps({"type": "init", "total": len(items), "items": items}) + "\n"

        has_llm = bool((db.get_setting("llm_api_key") or "").strip()) and db.get_setting("nlp_provider", "llm_bridge") == "llm_bridge"
        if not has_llm:
            yield _json.dumps({"type": "done", "items": items}) + "\n"
            return

        llm = OpenAICompatibleLLMProvider(
            base_url=(db.get_setting("llm_base_url", "https://googleapis.com") or "").strip(),
            model=(db.get_setting("llm_model", "gemini-3.5-flash-lite") or "").strip(),
            api_key=(db.get_setting("llm_api_key", "") or "").strip(),
        )
        auditable = [i for i, it in enumerate(items) if it.get("in_library") and it.get("read_mode") != "metadata_only" and it.get("quote")]
        b_size = 4 if req.rate_limit_guard else 1
        for start in range(0, len(auditable), b_size):
            chunk = auditable[start : start + b_size]
            payload = [
                {
                    "idx": i,
                    "claim": items[i]["claim"],
                    "source": f"{items[i]['title']} ({items[i]['year']})",
                    "excerpt": items[i]["quote"],
                }
                for i in chunk
            ]
            prompt = (
                "For EACH item, check strictly whether the cited source `excerpt` supports the exact `claim` that immediately precedes that citation in the manuscript. "
                "Sentences often synthesize multiple citations where each source supports one specific construct or sub-claim attributable to that author. "
                "Mark verdict=\"supported\" if the excerpt substantiates the claim OR the specific construct/mechanism attributable to that source; "
                "mark verdict=\"contradicted\" ONLY if the excerpt directly refutes the claim; "
                "mark verdict=\"unverified\" if the excerpt does not support any relevant part of the claim.\n"
                "Return JSON strictly with schema: {\"audits\": [{\"idx\": <int>, \"verdict\": \"supported\"|\"contradicted\"|\"unverified\", \"rationale\": \"<1 concise sentence>\", \"quote\": \"<verbatim sentence from excerpt>\"}]}\n\n"
                f"Items:\n{_json.dumps(payload, ensure_ascii=False)}"
            )
            updates = []
            try:
                bres = llm._chat_json(prompt, timeout=60, rate_limit_guard=req.rate_limit_guard)
                amap = {int(a["idx"]): a for a in (bres.get("audits") or []) if isinstance(a, dict) and "idx" in a}
                for i in chunk:
                    a = amap.get(i)
                    if a:
                        v = str(a.get("verdict") or "").lower().strip()
                        if v in ("supported", "contradicted", "unverified"):
                            items[i]["verdict"] = v
                        if str(a.get("rationale") or "").strip():
                            items[i]["rationale"] = str(a["rationale"]).strip()
                        if str(a.get("quote") or "").strip():
                            items[i]["quote"] = str(a["quote"]).strip()
                    updates.append({"idx": i, "item": items[i]})
            except Exception as exc:
                for i in chunk:
                    items[i]["rationale"] = f"Audit retry skipped ({exc})"
                    updates.append({"idx": i, "item": items[i]})
            yield _json.dumps({"type": "batch", "updates": updates, "completed": min(len(auditable), start + len(chunk)), "auditable_total": len(auditable)}) + "\n"

        yield _json.dumps({"type": "done", "items": items}) + "\n"

    return StreamingResponse(event_stream(), media_type="application/x-ndjson")

