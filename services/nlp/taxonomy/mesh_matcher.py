import json
import re
from pathlib import Path

MESH_PATH = Path(__file__).resolve().parent.parent.parent.parent / "data" / "taxonomies" / "mesh_descriptors.json"

GENERIC_MESH_BLOCKLIST = {
    "humans", "animals", "male", "female", "adult", "middle aged", "aged", "adolescent",
    "child", "infant", "mice", "rats", "disease", "syndrome", "patients", "diagnosis",
    "therapy", "treatment outcome", "risk factors", "time factors", "prognosis", "models",
    "analysis", "research", "methods", "health", "medicine", "science", "data",
}


def slugify_tag(label: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9\s\-&/]", "", label or "")
    parts = [w for w in re.split(r"[\s\-/]+", cleaned) if w]
    return "_".join(w[0].upper() + w[1:] if len(w) > 1 else w.upper() for w in parts)


def _norm_phrase(text: str) -> str:
    s = re.sub(r"['’]s\b", "", (text or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _uninvert_mesh(term: str) -> str:
    if "," in term:
        parts = [p.strip() for p in term.split(",") if p.strip()]
        if len(parts) == 2 and len(parts[1].split()) <= 2:
            return f"{parts[1]} {parts[0]}"
    return term


class MeSHMatcher:
    """Fast O(1) n-gram phrase matcher over NLM MeSH descriptors and synonyms."""

    _phrase_map: dict[str, str] | None = None

    @classmethod
    def _ensure_index(cls) -> dict[str, str]:
        if cls._phrase_map is not None:
            return cls._phrase_map
        phrase_map: dict[str, str] = {}
        if MESH_PATH.exists():
            try:
                mesh_items = json.loads(MESH_PATH.read_text(encoding="utf-8"))
                for item in mesh_items:
                    raw_term = (item.get("term") or "").strip()
                    if not raw_term:
                        continue
                    display_term = _uninvert_mesh(raw_term)
                    canonical_slug = slugify_tag(display_term)
                    if not canonical_slug:
                        continue

                    candidates = [raw_term, display_term] + (item.get("synonyms") or [])
                    for cand in candidates:
                        norm = _norm_phrase(cand)
                        if len(norm) < 6 or norm in GENERIC_MESH_BLOCKLIST:
                            continue
                        if " " not in norm and len(norm) < 9:
                            continue
                        phrase_map.setdefault(norm, canonical_slug)
            except Exception:
                pass
        cls._phrase_map = phrase_map
        return phrase_map

    @classmethod
    def extract_subjects(cls, title: str, abstract: str, limit: int = 4) -> list[str]:
        phrase_map = cls._ensure_index()
        if not phrase_map:
            return []

        norm_title = _norm_phrase(title)
        norm_full = _norm_phrase(f"{title} {abstract}")
        tokens = norm_full.split()
        if not tokens:
            return []

        scored_hits: dict[str, int] = {}
        n_tok = len(tokens)
        for i in range(n_tok):
            for span in (4, 3, 2, 1):
                if i + span > n_tok:
                    continue
                gram = " ".join(tokens[i : i + span])
                slug = phrase_map.get(gram)
                if slug:
                    in_title = gram in norm_title
                    weight = (6 if in_title else 2) + span
                    scored_hits[slug] = scored_hits.get(slug, 0) + weight

        ranked = sorted(scored_hits.items(), key=lambda kv: (kv[1], len(kv[0])), reverse=True)
        return [f"#Topic:{slug}" for slug, _ in ranked[:limit]]


