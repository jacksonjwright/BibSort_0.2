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
                if not (28 <= len(sent) <= 340) or sent.lower() in seen:
                    continue
                nums = [m for m in METRIC_RE.finditer(sent) if not re.fullmatch(r"(?:19|20)\d{2}", (m.group("value") or m.group("pct") or "").strip())]
                if not nums and not CUE_RE.search(sent):
                    continue
                seen.add(sent.lower())
                lbl = (nums[0].group("label") or "metric").strip(" :=<>≤≥") if nums else "finding"
                val = (nums[0].group("value") or nums[0].group("pct") or "").strip() if nums else ""
                is_emp = tier in ("pdf_fulltext", "empirical_quotes")
                claims.append({"id": f"{sid}::claim::{len(claims)+1}", "source_id": sid, "claim_text": sent, "metric_label": lbl, "metric_value": val, "evidence_quote": sent[:220] if is_emp else "", "workflow_step": tier, "verification_status": "verified" if is_emp else "unverified", "strata_ref": pdf_name})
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













