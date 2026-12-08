import json
from pathlib import Path
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from services.nlp.taxonomy.mesh_matcher import slugify_tag

BASE_DIR = Path(__file__).resolve().parent.parent.parent.parent / "core"
TOPICS_PATH = BASE_DIR / "openalex_topics.json"
SUBFIELDS_PATH = BASE_DIR / "openalex_taxonomy.json"

BIOMEDICAL_DOMAINS = {"life sciences", "health sciences"}
BIOMEDICAL_FIELDS = {
    "medicine",
    "neuroscience",
    "psychology",
    "pharmacology, toxicology and pharmaceutics",
    "immunology and microbiology",
    "biochemistry, genetics and molecular biology",
    "nursing",
    "health professions",
    "dentistry",
    "veterinary",
}


class OpenAlexMatcher:
    """TF-IDF matcher over OpenAlex's ~4,500 Topics, 252 Subfields, and 26 Fields."""

    _vectorizer: TfidfVectorizer | None = None
    _matrix = None
    _entries: list[dict] = []
    _has_topics: bool = False

    @classmethod
    def ensure_index(cls) -> bool:
        if cls._matrix is not None and cls._entries:
            return True

        raw_entries = []
        if TOPICS_PATH.exists():
            raw_entries = json.loads(TOPICS_PATH.read_text(encoding="utf-8"))
            cls._has_topics = True
        elif SUBFIELDS_PATH.exists():
            raw_entries = json.loads(SUBFIELDS_PATH.read_text(encoding="utf-8"))
            cls._has_topics = False

        if not raw_entries:
            return False

        docs = []
        for item in raw_entries:
            top = item.get("topic", "")
            sf = item.get("subfield", "")
            fld = item.get("field", "")
            dom = item.get("domain", "")
            desc = item.get("description", "")
            raw_kws = item.get("keywords") or item.get("topics") or []; kws = " ".join(k.get("display_name", "") if isinstance(k, dict) else str(k) for k in raw_kws)
            docs.append(f"{top} {top} {top} {kws} {kws} {sf} {fld} {dom} {desc}")

        vec = TfidfVectorizer(
            ngram_range=(1, 2),
            stop_words="english",
            max_features=35000,
            sublinear_tf=True,
        )
        cls._matrix = vec.fit_transform(docs)
        cls._vectorizer = vec
        cls._entries = raw_entries
        return True

    @classmethod
    def classify_batch(cls, paper_texts: list[str]) -> list[tuple[list[str], bool, set[str]]]:
        if not cls.ensure_index():
            return [([], False, set()) for _ in paper_texts]

        paper_vecs = cls._vectorizer.transform(paper_texts)
        sim_matrix = (paper_vecs @ cls._matrix.T).toarray()
        results: list[tuple[list[str], bool, set[str]]] = []

        for row_idx in range(len(paper_texts)):
            scores = sim_matrix[row_idx]
            top_indices = np.argsort(scores)[::-1][:3]
            assigned: list[str] = []
            is_biomedical = False
            matched_fields: set[str] = set()

            for rank, entry_idx in enumerate(top_indices):
                score = float(scores[entry_idx])
                if score < 0.055:
                    continue
                entry = cls._entries[int(entry_idx)]
                dom_name = (entry.get("domain") or "").lower()
                fld_name = (entry.get("field") or "").lower()
                if fld_name:
                    matched_fields.add(fld_name)
                if dom_name in BIOMEDICAL_DOMAINS or fld_name in BIOMEDICAL_FIELDS:
                    is_biomedical = True

                domain_slug = slugify_tag(entry.get("domain", ""))
                field_slug = slugify_tag(entry.get("field", ""))
                subfield_slug = slugify_tag(entry.get("subfield", ""))
                topic_slug = slugify_tag(entry.get("topic", ""))

                if rank == 0 and field_slug:
                    d_tag = f"#Domain:{domain_slug}:{field_slug}" if domain_slug else f"#Domain:{field_slug}"
                    if d_tag not in assigned:
                        assigned.append(d_tag)

                if subfield_slug and (rank == 0 or score >= 0.08):
                    if cls._has_topics and topic_slug and (rank == 0 or score >= 0.095):
                        s_tag = f"#Subject:{subfield_slug}:{topic_slug}"
                    else:
                        s_tag = f"#Subject:{subfield_slug}"
                    if s_tag not in assigned:
                        assigned.append(s_tag)

            results.append((assigned, is_biomedical, matched_fields))
        return results



