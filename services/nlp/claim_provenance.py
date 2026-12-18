import json, re
from datetime import datetime, timezone
from pathlib import Path

METRIC_RE = re.compile(r"(?P<label>\b(?:HR|OR|RR|AUC|p|mean difference|effect size|sensitivity|specificity|accuracy|r|R2|R²)\b\s*(?:=|<|>|≤|≥|:)?\s*)(?P<value>-?\d+(?:[.\u00b7]\d+)?(?:\s*%)?)|(?<!\b9[059])(?P<pct>-?\d+(?:[.\u00b7]\d+)?\s*%)(?!\s*CI\b)", re.I)
CUE_RE = re.compile(r"\b(?:we\s+(?:show|demonstrate|found|find|observed|report|identified)|(?:results|findings|data)\s+(?:show|demonstrate|indicate|reveal|confirm)|significantly\s+(?:increased|decreased|reduced|improved|associated))\b", re.I)

SAMPLE_RE = re.compile(r"(?:(?:\((?P<paren>[A-Za-z0-9\-/]{2,16})\)|(?P<phrase>[A-Za-z][A-Za-z0-9\s\-/]{2,32}?))\s*)?\(\s*[nN]\s*=\s*(?P<count>\d[\d,]*)\s*\)")

class ClaimProvenanceService:
    @classmethod
    def extract_cohort_samples(cls, source_row: dict, summary: str = "", bundle_dir: Path | None = None) -> list[dict]:
        pdf_text = ""
        pdf_name = (source_row.get("pdf_filename") or "").strip()
        if pdf_name and bundle_dir and (Path(bundle_dir) / "pdfs" / pdf_name).exists():
            try:
                from services.pdf_parser import PDFParser
                parsed = PDFParser.extract_document(Path(bundle_dir) / "pdfs" / pdf_name)
                pdf_text = (parsed.get("body_text") or parsed.get("abstract") or "").strip()[:30000]
            except Exception:
                pass
        text = "\n".join(x for x in [pdf_text, source_row.get("quotes") or "", source_row.get("abstract") or ""] if x)
        samples, seen = [], set()
        for m in SAMPLE_RE.finditer(text):
            cnt = m.group("count").strip()
            raw_grp = (m.group("paren") or m.group("phrase") or "Cohort").strip()
            grp = re.sub(r"^.*?\b(?:with|of|in|for|among|versus|vs\.?|between|and|or|the|a|an)\s+", "", raw_grp, flags=re.I)
            grp = grp[-34:].strip(" ,;:-") or "Cohort"
            key = f"{grp.lower()}::{cnt}"
            if key not in seen:
                seen.add(key)
                samples.append({"group": grp, "n": cnt})
            if len(samples) >= 8:
                break
        return samples
    @staticmethod
    def parse_workflow_file(content: str, filename: str = "Makefile") -> list[dict]:
        steps = []
        if "snakefile" in (filename or "").lower() or re.search(r"^\s*rule\s+\w+\s*:", content, re.M):
            for b in re.split(r"(?=^\s*rule\s+\w+\s*:)", content, flags=re.M):
                m = re.match(r"^\s*rule\s+(\w+)\s*:", b)
                if m:
                    mi, mo = re.search(r"input:\s*(.+)", b), re.search(r"output:\s*(.+)", b)
                    steps.append({"step": m.group(1), "kind": "snakemake", "inputs": [x.strip().strip("\"'") for x in (mi.group(1).split(",") if mi else []) if x.strip()], "outputs": [x.strip().strip("\"'") for x in (mo.group(1).split(",") if mo else []) if x.strip()]})
            return steps
        for line in content.splitlines():
            if not line.startswith(("\t", " ", "#")) and ":" in line and "=" not in line.split(":", 1)[0]:
                t, d = line.split(":", 1)
                if t.strip() and not t.strip().startswith("."):
                    steps.append({"step": t.strip(), "kind": "makefile", "inputs": [x.strip() for x in d.split() if x.strip() and not x.startswith("#")], "outputs": [t.strip()]})
        return steps

    @classmethod
    def extract_claims_from_source(cls, source_row: dict, summary: str = "", bundle_dir: Path | None = None) -> list[dict]:
        sid, pdf_text = source_row["id"], ""
        pdf_name = (source_row.get("pdf_filename") or "").strip()
        if pdf_name and bundle_dir and (Path(bundle_dir) / "pdfs" / pdf_name).exists():
            try:
                from services.pdf_parser import PDFParser
                parsed = PDFParser.extract_document(Path(bundle_dir) / "pdfs" / pdf_name)
                pdf_text = (parsed.get("body_text") or parsed.get("abstract") or "").strip()
            except Exception:
                pass
        tiers = [(k, v) for k, v in [("pdf_fulltext", pdf_text[:45000]), ("empirical_quotes", (source_row.get("quotes") or "").strip()), ("abstract", (source_row.get("abstract") or "").strip())] if v]
        claims, seen = [], set()
        for tier, block in tiers:
            for sent in re.split(r"(?<=[.!?])\s+", re.sub(r"\s+", " ", block)):
                sent = sent.strip()
                if not (28 <= len(sent) <= 950) or sent.lower() in seen:
                    continue
                nums = [m for m in METRIC_RE.finditer(sent) if not re.fullmatch(r"(?:19|20)\d{2}", (m.group("value") or m.group("pct") or "").strip())]
                if not nums and not CUE_RE.search(sent):
                    continue
                seen.add(sent.lower())
                lbl = (nums[0].group("label") or "metric").strip(" :=<>≤≥") if nums else "finding"
                val = (nums[0].group("value") or nums[0].group("pct") or "").strip() if nums else ""
                is_emp = tier in ("pdf_fulltext", "empirical_quotes")
                claims.append({"id": f"{sid}::claim::{len(claims)+1}", "source_id": sid, "claim_text": sent, "metric_label": lbl, "metric_value": val, "evidence_quote": sent, "workflow_step": tier, "verification_status": "verified" if is_emp else "unverified", "strata_ref": pdf_name})
                if len(claims) >= 8:
                    return claims
        return claims

    @classmethod
    def import_strata_manifest(cls, db, source_id: str, manifest: dict) -> dict:
        db.save_strata_manifest(source_id, manifest)
        repo = manifest.get("repo") or ""
        items = [{"id": f"{source_id}::strata::{i+1}", "source_id": source_id, "claim_text": rc if isinstance(rc, str) else (rc.get("claim") or rc.get("text") or ""), "metric_label": str(rc.get("metric") or "") if isinstance(rc, dict) else "", "metric_value": str(rc.get("value") or "") if isinstance(rc, dict) else "", "evidence_quote": str(rc.get("evidence") or "") if isinstance(rc, dict) else "", "workflow_step": str(rc.get("target") or "") if isinstance(rc, dict) else "", "verification_status": "verified", "strata_ref": repo} for i, rc in enumerate(manifest.get("claims") or [])]
        if items:
            db.replace_source_claims(source_id, items, replace_origin=True)
        return {"imported_claims": len(items), "workflow_steps": len(manifest.get("workflow") or [])}

    @classmethod
    def export_strata_manifest(cls, db, source_id: str) -> dict:
        with db._lock:
            row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        if not row:
            return {}
        src = dict(row)
        ex = json.loads(src.get("strata_manifest_json") or "{}")
        return {"schema": "bibsort-provenance-v1", "exported_at": datetime.now(timezone.utc).isoformat(), "paper": {k: src.get(k) or "" for k in ("id", "cite_key", "title", "authors", "year", "doi")}, "workflow": ex.get("workflow") or [], "claims": [{"id": c["id"], "claim": c["claim_text"], "metric": c["metric_label"], "value": c["metric_value"], "evidence": c["evidence_quote"], "target": c["workflow_step"], "status": c["verification_status"]} for c in db.get_source_claims(source_id)]}

    EMPIRICAL_GATE_RE = re.compile(
        r"\b(randomi[sz]ed|double[- ]blind|placebo[- ]controlled|clinical\s+trial|cohort|cross[- ]sectional|"
        r"longitudinal|case[- ]control|participants|patients\s+were|n\s*=\s*\d+|rodent\s+model|in\s+vivo|survey\s+of)\b",
        re.I,
    )

    @classmethod
    def is_empirical_source(cls, source_row: dict, existing_tags: list[str] | None = None) -> bool:
        tags = set(existing_tags or [])
        if "#Meta:Empirical_Evidence" in tags or "#Type:Empirical_Study" in tags or "#Medium:Empirical_Study" in tags or "#Type:Clinical_Trial" in tags:
            return True
        if any(t in tags for t in ("#Type:Theoretical_Conceptual", "#Type:Review_Synthesis", "#Medium:Theoretical_Conceptual", "#Medium:Review_Synthesis")):
            return False
        blob = f"{source_row.get('title') or ''} {source_row.get('abstract') or ''} {source_row.get('quotes') or ''}"
        return bool(cls.EMPIRICAL_GATE_RE.search(blob) or SAMPLE_RE.search(blob))

    @classmethod
    def extract_structured_evidence(cls, source_row: dict, db=None, bundle_dir: Path | None = None) -> dict:
        pdf_text = ""
        pdf_name = (source_row.get("pdf_filename") or "").strip()
        if pdf_name and bundle_dir and (Path(bundle_dir) / "pdfs" / pdf_name).exists():
            try:
                from services.pdf_parser import PDFParser
                parsed = PDFParser.extract_document(Path(bundle_dir) / "pdfs" / pdf_name)
                pdf_text = (parsed.get("body_text") or "").strip()[:24000]
            except Exception:
                pass

        context = "\n".join(x for x in [source_row.get("title") or "", source_row.get("abstract") or "", source_row.get("quotes") or "", pdf_text] if x).strip()
        mode = db.get_setting("nlp_provider", "llm_bridge") if db else "local_lite"
        key = (db.get_setting("llm_api_key", "") if db else "").strip()
        url = (db.get_setting("llm_base_url", "https://googleapis.com") if db else "").strip()
        mdl = (db.get_setting("llm_model", "gemini-3.5-flash-lite") if db else "").strip()

        if mode == "llm_bridge" and (key or "localhost" in url or "127.0.0.1" in url):
            try:
                from services.nlp.llm_bridge import OpenAICompatibleLLMProvider
                llm = OpenAICompatibleLLMProvider(base_url=url, model=mdl, api_key=key)
                prompt = (
                    "Extract a structured PICO / empirical study evidence table from this scholarly paper. "
                    "Return JSON strictly with keys: study_design, sample_population, intervention, comparator, follow_up, primary_outcome, key_metric, supporting_quote.\n\n"
                    f"Paper:\n{context[:14000]}"
                )
                res = llm._chat_json(prompt, timeout=45)
                if isinstance(res, dict) and any(res.values()):
                    return {
                        "study_design": str(res.get("study_design") or "").strip(),
                        "sample_population": str(res.get("sample_population") or "").strip(),
                        "intervention": str(res.get("intervention") or "").strip(),
                        "comparator": str(res.get("comparator") or "").strip(),
                        "primary_outcome": str(res.get("primary_outcome") or "").strip(),
                        "key_metric": str(res.get("key_metric") or "").strip(),
                        "follow_up": str(res.get("follow_up") or "").strip(),
                        "supporting_quote": str(res.get("supporting_quote") or "").strip(),
                        "field_quotes": {str(k): str(v).strip() for k, v in (res.get("field_quotes") or {}).items() if v},
                    }
            except Exception as exc:
                print(f"[EVIDENCE LLM FALLBACK] {exc}")

        # Deterministic offline extraction fallback
        clean = re.sub(r"\s+", " ", context)
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", clean) if len(s.strip()) >= 25]
        design_m = re.search(r"\b(phase\s*\d[^.;,]*trial|double[- ]blind[^.;,]*trial|randomi[sz]ed[^.;,]*trial|cohort\s+study|cross[- ]sectional\s+study|case[- ]control\s+study|rodent\s+model)\b", clean, re.I)
        samples = cls.extract_cohort_samples(source_row, bundle_dir=bundle_dir)
        sample_str = ", ".join(f"{s['group']} (n={s['n']})" for s in samples[:3])
        metric_sents = [s for s in sents if METRIC_RE.search(s)]
        outcome_sents = [s for s in sents if re.search(r"\b(primary\s+end\s*point|primary\s+outcome|assessed|measured|score)\b", s, re.I)]
        conc_sents = [s for s in sents if re.search(r"\b(conclud|resulted\s+in|no\s+positive|no\s+evidence|significantly\s+improv)\b", s, re.I)]

        return {
            "_offline_fallback": True,
            "study_design": design_m.group(0) if design_m else "Empirical Study",
            "sample_population": sample_str,
            "intervention": "",
            "comparator": "Placebo / Control" if re.search(r"\bplacebo\b", clean, re.I) else "",
            "primary_outcome": outcome_sents[0][:220] if outcome_sents else "",
            "key_metric": metric_sents[0][:220] if metric_sents else "",
            "supporting_quote": (conc_sents[0] if conc_sents else (metric_sents[0] if metric_sents else (sents[0] if sents else "")))[:450],
        }





