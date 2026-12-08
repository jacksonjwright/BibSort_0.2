import re
import numpy as np
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS, TfidfVectorizer
from core.database import ProjectDatabase


class CorpusSubjectExtractor:
    """Extracts shared #Subject:* concepts across the entire library corpus (min_df=2) as an offline fallback."""

    UNIVERSAL_FILLER = ENGLISH_STOP_WORDS.union({
        "study", "studies", "paper", "article", "book", "chapter", "review",
        "account", "accounts", "theory", "theories", "model", "models",
        "approach", "approaches", "analysis", "analyses", "perspective", "perspectives",
        "framework", "frameworks", "evidence", "finding", "findings", "result", "results",
        "effect", "effects", "role", "roles", "process", "processes", "system", "systems",
        "human", "humans", "individual", "individuals", "patient", "patients",
        "participant", "participants", "people", "group", "groups", "based", "using",
        "used", "new", "novel", "recent", "current", "within", "between", "beyond",
        "toward", "towards", "implications", "critique", "rethinking", "understanding",
        "development", "research", "science", "sciences", "scientific", "journal",
        "university", "press", "oxford", "cambridge", "springer", "wiley", "elsevier",
    })

    @classmethod
    def extract_corpus_subjects(cls, db: ProjectDatabase, max_tags_per_doc: int = 4):
        rows = db.conn.execute("SELECT id, title, abstract, notes FROM sources").fetchall()
        if len(rows) < 2:
            return

        with db.conn:
            db.conn.execute(
                "DELETE FROM source_tags WHERE origin = 'nlp' AND (tag LIKE '#Topic:%' OR tag LIKE '#Subject:%')"
            )

        doc_ids = [r["id"] for r in rows]
        corpus = [
            f"{r['title']}. {r['title']}. {r['abstract'] or ''} {r['notes'] or ''}"
            for r in rows
        ]

        min_docs = 2 if len(rows) >= 3 else 1
        max_frac = 0.85 if len(rows) >= 6 else 1.0

        try:
            vec = TfidfVectorizer(
                ngram_range=(1, 2),
                min_df=min_docs,
                max_df=max_frac,
                stop_words=list(cls.UNIVERSAL_FILLER),
                max_features=120,
                token_pattern=r"(?u)\b[a-zA-Z][a-zA-Z0-9\-]{2,}\b",
            )
            tfidf = vec.fit_transform(corpus)
        except ValueError:
            return

        terms = vec.get_feature_names_out()
        dense = tfidf.toarray()

        for row_idx, sid in enumerate(doc_ids):
            scores = dense[row_idx]
            nonzero = np.where(scores > 0)[0]
            if nonzero.size == 0:
                continue

            ranked_idx = nonzero[np.argsort(scores[nonzero])[::-1]]
            chosen_terms: list[str] = []

            for idx in ranked_idx:
                term = terms[idx]
                if any(term in existing.split() or existing in term.split() for existing in chosen_terms):
                    continue
                chosen_terms.append(term)
                if len(chosen_terms) >= max_tags_per_doc:
                    break

            for term in chosen_terms:
                slug = "_".join(w.capitalize() for w in re.split(r"[\s\-]+", term))
                db.set_source_tag(sid, f"#Subject:{slug}", origin="nlp", is_active=True)
