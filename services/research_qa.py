import json, re
from pathlib import Path
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from services.api_clients import ScholarlyAPIClients
from services.pdf_parser import PDFParser
from services.nlp.llm_bridge import OpenAICompatibleLLMProvider

OPPOSING_RE = re.compile(
    r"\b(no\s+(?:positive\s+|significant\s+|clinical\s+|beneficial\s+)?(?:effect|benefit|difference|improvement|evidence)|"
    r"did\s+not\s+(?:slow|improve|reduce|differ|show)|failed\s+to|lack\s+of\s+(?:efficacy|evidence)|"
    r"mixed\s+results|contradict|inconclusive|null\s+result|however|conversely|no\s+unequivocal)\b",
    re.I,
)

class ResearchQAService:
    """Retrieves supporting/opposing passages from local PDFs, abstracts, catalogued claims & OpenAlex."""

    @classmethod
    def collect_passages(cls, question: str, db, bundle_dir: Path | None = None, scope: str = "library") -> tuple[list[dict], int, int]:
        passages, full_papers, abs_papers = [], 0, 0
        if scope in ("library", "both") and db is not None:
            with db._lock:
                rows = [dict(r) for r in db.conn.execute("SELECT * FROM sources").fetchall()]
                claim_rows = [dict(r) for r in db.conn.execute("SELECT * FROM source_claims").fetchall()]
            claims_by_src: dict[str, list[dict]] = {}
            for c in claim_rows:
                claims_by_src.setdefault(c["source_id"], []).append(c)

            for src in rows:
                ck = src.get("cite_key") or src["id"]
                for c in claims_by_src.get(src["id"], [])[:8]:
                    ctext = (c.get("claim_text") or "").strip()
                    if len(ctext) >= 25:
                        passages.append({"source_id": src["id"], "in_library": True, "cite_key": ck, "title": src.get("title") or ck, "year": str(src.get("year") or ""), "doi": src.get("doi") or "", "read_mode": "catalogued_claim", "is_retracted": False, "passage": (c.get("evidence_quote") or ctext)[:1800]})

                pdf_name = (src.get("pdf_filename") or "").strip()
                body = ""
                if pdf_name and bundle_dir and (Path(bundle_dir) / "pdfs" / pdf_name).exists():
                    try:
                        parsed = PDFParser.extract_document(Path(bundle_dir) / "pdfs" / pdf_name)
                        body = (parsed.get("body_text") or "").strip()
                    except Exception:
                        body = ""
                if body:
                    full_papers += 1
                    chunks = [c.strip() for c in re.split(r"\n{2,}|(?<=[.!?])\s+(?=[A-Z])", body[:50000]) if len(c.strip()) >= 80]
                    for ch in chunks[:35]:
                        passages.append({"source_id": src["id"], "in_library": True, "cite_key": ck, "title": src.get("title") or ck, "year": str(src.get("year") or ""), "doi": src.get("doi") or "", "read_mode": "full_text", "is_retracted": False, "passage": ch[:1800]})
                elif (src.get("abstract") or "").strip():
                    abs_papers += 1
                    passages.append({"source_id": src["id"], "in_library": True, "cite_key": ck, "title": src.get("title") or ck, "year": str(src.get("year") or ""), "doi": src.get("doi") or "", "read_mode": "abstract_only", "is_retracted": False, "passage": (src.get("abstract") or "").strip()[:2200]})

        if scope in ("external", "both"):
            seen_dois = {re.sub(r"^https?://(dx\.)?doi\.org/", "", (p.get("doi") or "").strip(), flags=re.I).lower() for p in passages if p.get("doi")}
            seen_titles = {re.sub(r"[^a-z0-9]", "", (p.get("title") or "").lower()) for p in passages if p.get("title")}
            ext = ScholarlyAPIClients().search_literature(question, limit=15)
            for it in ext.get("results") or []:
                if not it.get("abstract"):
                    continue
                d_low = re.sub(r"^https?://(dx\.)?doi\.org/", "", (it.get("doi") or "").strip(), flags=re.I).lower()
                t_norm = re.sub(r"[^a-z0-9]", "", (it.get("title") or "").lower())
                if (d_low and d_low in seen_dois) or (len(t_norm) >= 10 and t_norm in seen_titles):
                    continue
                if d_low:
                    seen_dois.add(d_low)
                if t_norm:
                    seen_titles.add(t_norm)
                abs_papers += 1
                last = (it["authors"].split(";")[0].split(",")[0].strip() or "Author")
                passages.append({"source_id": it["doi"] or it["openalex_id"], "in_library": False, "cite_key": f"{last}{it['year']}", "title": it["title"], "year": it["year"], "doi": it["doi"], "read_mode": "abstract_only", "is_retracted": it["is_retracted"], "passage": it["abstract"][:2200], "authors": it["authors"], "citation_count": it["citation_count"]})

        return passages, full_papers, abs_papers

    @classmethod
    def answer_question(cls, question: str, db, bundle_dir: Path | None = None, scope: str = "library", max_passages: int = 10, llm_override: dict | None = None) -> dict:
        import math, numpy as np
        from sklearn.feature_extraction.text import CountVectorizer
        from services.nlp.local_lite import LocalLiteNLPProvider

        q = (question or "").strip()
        if not q:
            return {"question": "", "engine_mode": "offline_extractive", "llm_error": "", "sentences": [], "gaps": [], "passages": [], "stats": {}}

        passages, full_n, abs_n = cls.collect_passages(q, db, bundle_dir, scope)
        if not passages:
            return {"question": q, "engine_mode": "offline_extractive", "llm_error": "", "sentences": [], "gaps": [], "passages": [], "stats": {"retrieved_passages": 0, "full_text_papers": 0, "abstract_only_papers": 0, "retrieval_engine": "BM25+ (IDF²)"}}

        for p in passages:
            p["passage"] = re.sub(r"\s+", " ", p["passage"]).strip()

        cv = CountVectorizer(stop_words="english", ngram_range=(1, 1), max_features=6000)
        indexed_docs = [f"{p['title']}. {p['passage']}" for p in passages]
        tf_mat = cv.fit_transform([q] + indexed_docs).toarray()
        q_vec, doc_mat = tf_mat[0], tf_mat[1:]
        q_nz = np.where(q_vec > 0)[0]
        if len(q_nz) == 0:
            return {"question": q, "engine_mode": "offline_extractive", "llm_error": "", "sentences": [], "gaps": [], "passages": [], "stats": {"retrieved_passages": len(passages), "full_text_papers": full_n, "abstract_only_papers": abs_n, "retrieval_engine": "BM25 + SVD"}}

        N = len(passages)
        doc_lens = np.maximum(doc_mat.sum(axis=1), 1)
        avgdl = float(doc_lens.mean())
        k1, b = 1.5, 0.75
        bm25_scores = np.zeros(N, dtype=np.float64)
        for term_i in q_nz:
            df = int((doc_mat[:, term_i] > 0).sum())
            if df > 0:
                idf = math.log(1.0 + (N - df + 0.5) / (df + 0.5))
                tf = doc_mat[:, term_i]
                bm25_scores += (idf ** 2) * ((tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * (doc_lens / avgdl))))

        candidate_ids = [i for i in np.argsort(bm25_scores)[::-1] if bm25_scores[i] > 0][:28]
        if not candidate_ids:
            return {"question": q, "engine_mode": "offline_extractive", "llm_error": "", "sentences": [], "gaps": [], "passages": [], "stats": {"retrieved_passages": len(passages), "full_text_papers": full_n, "abstract_only_papers": abs_n, "retrieval_engine": "BM25+ (IDF²)"}}

        cand_texts = [f"{passages[i]['title']}. {passages[i]['passage']}" for i in candidate_ids]
        retrieval_engine = "BM25+ (IDF²) + SVD"
        try:
            import importlib.util
            if importlib.util.find_spec("sentence_transformers") is None:
                raise RuntimeError("no st")
            if not hasattr(cls, "_cached_embedder") or cls._cached_embedder is None:
                cls._cached_embedder = LocalLiteNLPProvider()
            vecs = cls._cached_embedder.embed_texts([q] + cand_texts)
            sem_sims = (vecs[1:] @ vecs[0]).flatten()
            retrieval_engine = "BM25+ (IDF²) + MiniLM-L6"
        except Exception:
            from sklearn.decomposition import TruncatedSVD
            tfidf_sub = TfidfVectorizer(stop_words="english", ngram_range=(1, 2), max_features=3000).fit_transform([q] + cand_texts)
            n_comp = min(32, tfidf_sub.shape[0] - 1, tfidf_sub.shape[1] - 1)
            if n_comp >= 2:
                svd_vecs = TruncatedSVD(n_components=n_comp, random_state=42).fit_transform(tfidf_sub)
                sem_sims = cosine_similarity(svd_vecs[0:1], svd_vecs[1:]).flatten()
            else:
                sem_sims = cosine_similarity(tfidf_sub[0:1], tfidf_sub[1:]).flatten()

        sem_rank = {pos: r for r, pos in enumerate(np.argsort(sem_sims)[::-1], start=1)}
        rrf_ranked = sorted(
            [((0.70 / (20.0 + bm25_r)) + (0.30 / (20.0 + sem_rank[pos])), candidate_ids[pos]) for bm25_r, pos in enumerate(range(len(candidate_ids)), start=1)],
            key=lambda x: x[0],
            reverse=True,
        )

        mode_prio = {"catalogued_claim": 0, "abstract_only": 1, "full_text": 2}
        best_by_source: dict[str, tuple[float, dict]] = {}
        for rrf_score, idx in rrf_ranked:
            p_obj = passages[idx]
            sid = p_obj["source_id"]
            if sid not in best_by_source:
                best_by_source[sid] = (rrf_score, p_obj)
            else:
                prev_score, prev_obj = best_by_source[sid]
                if mode_prio.get(p_obj["read_mode"], 9) < mode_prio.get(prev_obj["read_mode"], 9) and rrf_score >= prev_score * 0.85:
                    best_by_source[sid] = (rrf_score, p_obj)

        lib_items = [x for x in best_by_source.values() if x[1].get("in_library")][:max_passages]
        ext_items = [x for x in best_by_source.values() if not x[1].get("in_library")][:max_passages]
        selected_items = (lib_items + ext_items) if scope == "both" else list(best_by_source.values())[:max_passages]
        top_passages = []
        for rrf_score, p_obj in selected_items:
            sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", p_obj["passage"]) if len(s.strip()) >= 30]
            if len(sents) > 2:
                q_words = set(re.findall(r"[a-z0-9]{4,}", q.lower()))
                scored_s = sorted(
                    enumerate(sents),
                    key=lambda iv: len(q_words & set(re.findall(r"[a-z0-9]{4,}", iv[1].lower()))) + (0.6 if re.search(r"\b(conclud|found|showed|result|significan|no\s+positive|no\s+effect|no\s+evidence|improv|p\s*=)\b", iv[1], re.I) else 0) - (0.5 if re.match(r"^(?:summary\s+)?(?:background|introduction|methods|objective)\b", iv[1], re.I) else 0),
                    reverse=True,
                )
                best_i = scored_s[0][0]
                focused = " ".join(sents[best_i : min(len(sents), best_i + 2)])
            else:
                focused = p_obj["passage"]
            top_passages.append(dict(p_obj, ref_num=len(top_passages) + 1, relevance=round(float(rrf_score), 4), focused_quote=focused, full_passage=p_obj["passage"]))

        sentences, gaps, llm_error = [], [], ""
        engine_mode = "offline_extractive"
        ov = llm_override or {}
        if (ov.get("api_key") or "").strip() and db:
            db.set_setting("nlp_provider", "llm_bridge")
            db.set_setting("llm_api_key", ov["api_key"].strip())
            if (ov.get("base_url") or "").strip(): db.set_setting("llm_base_url", ov["base_url"].strip())
            if (ov.get("model") or "").strip(): db.set_setting("llm_model", ov["model"].strip())
        mode = "llm_bridge" if (ov.get("api_key") or "").strip() else (db.get_setting("nlp_provider", "llm_bridge") if db else "local_lite")
        key = ((ov.get("api_key") or "") or (db.get_setting("llm_api_key", "") if db else "")).strip()
        url = (db.get_setting("llm_base_url", "https://googleapis.com") if db else "").strip()
        mdl = (db.get_setting("llm_model", "gemini-3.5-flash-lite") if db else "").strip()

        if mode == "llm_bridge" and (key or "localhost" in url or "127.0.0.1" in url):
            try:
                llm = OpenAICompatibleLLMProvider(base_url=url, model=mdl, api_key=key)
                ev = [{"ref_num": p["ref_num"], "cite_key": p["cite_key"], "passage": p["focused_quote"]} for p in top_passages]
                prompt = (
                    "Synthesize the numbered evidence passages to answer the research question. "
                    "Classify each claim sentence into polarity 'consensus' (supports/confirms positive effect or dominant agreement) "
                    "or 'opposing' (null result, contradicts consensus, mixed/caveat). Also list 1-3 missing perspectives or research gaps "
                    "with a concrete keyword query to search OpenAlex. Return JSON strictly:\n"
                    '{"sentences": [{"text": "Claim.", "polarity": "consensus|opposing", "refs": [1]}], "gaps": [{"gap": "Missing perspective...", "search_query": "keywords"}]}\n\n'
                    f"Question: {q}\nPassages:\n{json.dumps(ev, ensure_ascii=False)}"
                )
                res = llm._chat_json(prompt, timeout=60)
                rmap = {p["ref_num"]: p for p in top_passages}
                for s in res.get("sentences") or []:
                    txt = str(s.get("text") or "").strip()
                    pol = "opposing" if str(s.get("polarity") or "").lower() == "opposing" else "consensus"
                    refs = [int(r) for r in (s.get("refs") or []) if int(r) in rmap]
                    if txt and refs:
                        sentences.append({"text": txt, "polarity": pol, "citations": [{"ref_num": r, "source_id": rmap[r]["source_id"], "in_library": rmap[r]["in_library"], "cite_key": rmap[r]["cite_key"], "title": rmap[r]["title"], "doi": rmap[r]["doi"], "read_mode": rmap[r]["read_mode"], "already_saved": (rmap[r]["read_mode"] == "catalogued_claim"), "is_retracted": rmap[r]["is_retracted"], "supporting_passage": rmap[r]["focused_quote"], "full_passage": rmap[r]["full_passage"], "authors": rmap[r].get("authors", ""), "year": rmap[r].get("year", ""), "citation_count": rmap[r].get("citation_count", 0)} for r in refs]})
                for g in (res.get("gaps") or [])[:3]:
                    if isinstance(g, dict) and g.get("gap"):
                        gaps.append({"gap": str(g["gap"]).strip(), "search_query": str(g.get("search_query") or q).strip()})
                if sentences:
                    engine_mode = f"genai ({mdl})"
            except Exception as exc:
                llm_error = str(exc)

        if not sentences:
            q_terms = set(re.findall(r"[a-z0-9]{4,}", q.lower()))
            cue_re = re.compile(r"\b(conclud|found|showed|demonstrat|no\s+effect|no\s+positive|no\s+evidence|improv|slow|progress|significan|efficacy|benefit|trial|patient)\b", re.I)
            for p in top_passages[:8]:
                sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", p["passage"]) if len(s.strip()) >= 35]
                if not sents:
                    continue
                best_s = max(sents, key=lambda s: (len(q_terms & set(re.findall(r"[a-z0-9]{4,}", s.lower()))) / max(len(q_terms), 1)) + (0.35 if cue_re.search(s) else 0.0) - (0.45 if re.match(r"^(?:summary\s+)?(?:background|introduction|methods|objective)\b", s.strip(), re.I) else 0.0))
                pol = "opposing" if OPPOSING_RE.search(best_s) or OPPOSING_RE.search(p["passage"]) else "consensus"
                sentences.append({"text": best_s, "polarity": pol, "citations": [{"ref_num": p["ref_num"], "source_id": p["source_id"], "in_library": p["in_library"], "cite_key": p["cite_key"], "title": p["title"], "doi": p["doi"], "read_mode": p["read_mode"], "already_saved": (p["read_mode"] == "catalogued_claim"), "is_retracted": p["is_retracted"], "supporting_passage": p["focused_quote"], "full_passage": p["full_passage"], "authors": p.get("authors", ""), "year": p.get("year", ""), "citation_count": p.get("citation_count", 0)}]})

            if not any(s["polarity"] == "opposing" for s in sentences):
                gaps.append({"gap": "No null, negative, or contradictory findings surfaced — search for negative trials.", "search_query": f"{q} null OR negative OR no effect"})
            if full_n == 0:
                gaps.append({"gap": "All checked passages came from abstracts rather than full-text PDFs.", "search_query": q})

        return {
            "question": q,
            "engine_mode": engine_mode,
            "llm_error": llm_error,
            "sentences": sentences,
            "gaps": gaps,
            "passages": top_passages,
            "stats": {"retrieved_passages": len(passages), "cited_passages": len(top_passages), "full_text_papers": full_n, "abstract_only_papers": abs_n, "retrieval_engine": retrieval_engine},
        }

    @classmethod
    def screen_candidates(cls, criteria: str, papers: list[dict], db=None) -> dict:
        crit = (criteria or "").strip()
        if not crit or not papers:
            return {"criteria": crit, "engine_mode": "offline", "decisions": {}}

        decisions: dict[str, dict] = {}
        engine_mode = "offline_matcher"
        ov = llm_override or {}
        if (ov.get("api_key") or "").strip() and db:
            db.set_setting("nlp_provider", "llm_bridge")
            db.set_setting("llm_api_key", ov["api_key"].strip())
            if (ov.get("base_url") or "").strip(): db.set_setting("llm_base_url", ov["base_url"].strip())
            if (ov.get("model") or "").strip(): db.set_setting("llm_model", ov["model"].strip())
        mode = "llm_bridge" if (ov.get("api_key") or "").strip() else (db.get_setting("nlp_provider", "llm_bridge") if db else "local_lite")
        key = ((ov.get("api_key") or "") or (db.get_setting("llm_api_key", "") if db else "")).strip()
        url = (db.get_setting("llm_base_url", "https://googleapis.com") if db else "").strip()
        mdl = (db.get_setting("llm_model", "gemini-3.5-flash-lite") if db else "").strip()

        items = []
        for idx, p in enumerate(papers[:40]):
            key_id = str(p.get("doi") or p.get("openalex_id") or idx)
            items.append({
                "key_id": key_id,
                "title": str(p.get("title") or ""),
                "year": str(p.get("year") or ""),
                "work_type": str(p.get("work_type") or ""),
                "abstract": str(p.get("abstract") or "")[:1400],
            })

        if mode == "llm_bridge" and (key or "localhost" in url or "127.0.0.1" in url):
            try:
                llm = OpenAICompatibleLLMProvider(base_url=url, model=mdl, api_key=key)
                prompt = (
                    "Screen each candidate paper against the user's inclusion/exclusion criteria. "
                    "For each paper, return verdict 'keep', 'exclude', or 'uncertain', plus the single most decisive verbatim sentence "
                    "from its title or abstract that justifies the verdict. Return JSON strictly:\n"
                    '{"decisions": [{"key_id": "...", "verdict": "keep|exclude|uncertain", "verdict_quote": "Exact sentence..."}]}\n\n'
                    f"Criteria: {crit}\nCandidates:\n{json.dumps(items, ensure_ascii=False)}"
                )
                res = llm._chat_json(prompt, timeout=60)
                for d in res.get("decisions") or []:
                    kid = str(d.get("key_id") or "").strip()
                    v = str(d.get("verdict") or "uncertain").lower()
                    if v not in ("keep", "exclude", "uncertain"):
                        v = "uncertain"
                    if kid:
                        decisions[kid] = {"verdict": v, "verdict_quote": str(d.get("verdict_quote") or "").strip()}
                if decisions:
                    engine_mode = f"genai ({mdl})"
            except Exception as exc:
                print(f"[SCREEN LLM FALLBACK] {exc}")

        if not decisions:
            # Deterministic offline sentence matcher
            excl_match = re.search(r"\b(?:exclude|not|without|no)\s+([a-z0-9\s\-]{3,40})", crit, re.I)
            excl_terms = set(re.findall(r"[a-z0-9]{4,}", excl_match.group(1).lower())) if excl_match else set()
            incl_terms = set(re.findall(r"[a-z0-9]{4,}", crit.lower())) - excl_terms - {"include", "exclude", "only", "must", "studies", "papers", "with", "from", "that"}

            for it in items:
                full = f"{it['title']}. {it['abstract']}".strip()
                sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", full) if len(s.strip()) >= 20] or [it["title"]]
                best_s = sents[0]
                best_score = -999.0
                verdict = "uncertain"

                for s in sents:
                    s_words = set(re.findall(r"[a-z0-9]{4,}", s.lower()))
                    ex_hits = len(excl_terms & s_words)
                    in_hits = len(incl_terms & s_words)
                    if ex_hits > 0:
                        verdict = "exclude"
                        best_s = s
                        break
                    sc = in_hits / max(len(incl_terms), 1)
                    if sc > best_score:
                        best_score = sc
                        best_s = s
                if verdict != "exclude":
                    verdict = "keep" if best_score >= 0.35 else "uncertain"
                decisions[it["key_id"]] = {"verdict": verdict, "verdict_quote": best_s}

        return {"criteria": crit, "engine_mode": engine_mode, "decisions": decisions}



