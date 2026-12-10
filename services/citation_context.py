import re
from core.database import ProjectDatabase

FAVORABLE_CUES = (
    "consistent with", "in line with", "corroborat", "confirm", "support",
    "replicat", "demonstrat", "establish", "validate", "aligns with", "extend",
)
CRITICAL_CUES = (
    "however", "contrary to", "in contrast", "fail to replicate", "discrepanc",
    "contradict", "limitation", "inconsistent with", "challenge", "refut", "unlike",
)
MIXED_CUES = (
    "partially", "mixed results", "nuanced", "whereas", "although", "complex",
)


def _norm_text(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def _extract_first_surname(authors: str) -> str:
    if not authors:
        return ""
    first = authors.split(";")[0].split(" and ")[0].strip()
    if "," in first:
        surname = first.split(",")[0].strip()
    else:
        parts = [p for p in first.split() if p]
        surname = parts[-1] if parts else ""
    surname = re.sub(r"[^a-zA-Z\-]", "", surname)
    return surname if len(surname) >= 3 else ""


def classify_citation_sentence(sentence: str) -> str:
    low = sentence.lower()
    has_fav = any(c in low for c in FAVORABLE_CUES)
    has_crit = any(c in low for c in CRITICAL_CUES)
    has_mix = any(c in low for c in MIXED_CUES)
    if (has_fav and has_crit) or has_mix:
        return "mixed"
    if has_crit:
        return "critical"
    if has_fav:
        return "favorable"
    return "neutral"


class CitationContextExtractor:
    """Matches uploaded PDFs to library records and extracts grounded in-text citation contexts."""

    @classmethod
    def match_existing_source(cls, db: ProjectDatabase, parsed: dict, filename_stem: str) -> str | None:
        sources = db.conn.execute("SELECT id, doi, title, authors, year FROM sources").fetchall()
        if not sources:
            return None

        pdf_doi = (parsed.get("primary_doi") or "").strip().lower()
        if pdf_doi:
            for s in sources:
                if (s["doi"] or "").strip().lower() == pdf_doi:
                    return s["id"]

        cand_title = _norm_text(parsed.get("title") or filename_stem)
        cand_words = set(cand_title.split())
        if len(cand_words) >= 4:
            best_id = None
            best_score = 0.0
            for s in sources:
                t_words = set(_norm_text(s["title"] or "").split())
                if len(t_words) < 4:
                    continue
                overlap = len(cand_words & t_words) / max(len(cand_words), len(t_words))
                if overlap > best_score:
                    best_score = overlap
                    best_id = s["id"]
            if best_score >= 0.90:
                return best_id
        return None

    @classmethod
    def extract_and_link_citations(cls, db: ProjectDatabase, citing_id: str, body_text: str) -> int:
        if not body_text or len(body_text) < 200:
            return 0

        # Split body text before References section when identifiable
        ref_split = re.split(r"\n\s*(?:references|bibliography|works cited)\s*\n", body_text, maxsplit=1, flags=re.IGNORECASE)
        main_body = ref_split[0]
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", main_body) if 25 <= len(s.strip()) <= 650]
        if not sentences:
            return 0

        others = db.conn.execute(
            "SELECT id, authors, year, title FROM sources WHERE id != ?",
            (citing_id,),
        ).fetchall()

        linked = 0
        for target in others:
            surname = _extract_first_surname(target["authors"] or "")
            year = str(target["year"] or "").strip()[:4]
            if not surname or not year.isdigit():
                continue

            pat = re.compile(rf"\b{re.escape(surname)}\b[^.?!]{{0,35}}\b{re.escape(year)}\b", re.IGNORECASE)
            matching_sents = [s for s in sentences if pat.search(s)]
            if not matching_sents:
                continue

            best_sent = matching_sents[0]
            stance = classify_citation_sentence(best_sent)
            rationale = f'PDF Citation Context: "{best_sent}"'
            db.upsert_edge(
                source_from=citing_id,
                source_to=target["id"],
                is_directed_citation=True,
                citation_stance=stance,
                rationale=rationale,
            )
            linked += 1

        return linked

