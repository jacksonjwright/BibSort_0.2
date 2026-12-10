import colorsys
import re
import numpy as np
from sklearn.cluster import AgglomerativeClustering
from sklearn.feature_extraction.text import TfidfVectorizer
from core.database import ProjectDatabase
from services.nlp.corpus_ontology import CorpusSubjectExtractor
from services.tag_normalizer import TagNormalizer
from services.nlp.offline_taxonomy import OfflineOpenAlexClassifier
from services.nlp.taxonomy.llm_auditor import LLMOntologyAuditor


class DynamicOntologyService:
    """Builds branch-aware palettes and preserves GenAI 4-axis ontologies without overwriting them."""

    BRANCH_HUES = {
        "Medium": 0.58,
        "Method": 0.46,
        "Domain": 0.76,
    }

    @classmethod
    def generate_branch_color(cls, tag: str, index: int) -> str:
        golden_ratio = 0.618033988749895
        clean = tag.lstrip("#")
        branch = clean.split(":", 1)[0] if ":" in clean else "Subject"

        if branch in cls.BRANCH_HUES:
            base_hue = cls.BRANCH_HUES[branch]
            hue = (base_hue + ((index * 0.037) % 0.10) - 0.05) % 1.0
            sat = 0.62 if index % 2 == 0 else 0.48
            val = 0.78 if index % 3 != 0 else 0.68
        else:
            hue = (0.04 + index * golden_ratio) % 1.0
            sat = 0.70 if index % 2 == 0 else 0.56
            val = 0.82 if index % 3 != 0 else 0.68

        r, g, b = colorsys.hsv_to_rgb(hue, sat, val)
        return f"#{int(r*255):02x}{int(g*255):02x}{int(b*255):02x}"

    @classmethod
    def rebuild_ontology(cls, db: ProjectDatabase, mode: str = "hybrid") -> dict[str, str]:
        sources = db.conn.execute("SELECT id, title, abstract, raw_bibtex_or_ris FROM sources").fetchall()
        if not sources:
            return {}

        # Detect whether GenAI (llm_bridge) has populated the 4-axis ontology
        has_genai_4axis = db.conn.execute(
            """
            SELECT 1 FROM source_tags
            WHERE origin = 'nlp' AND is_active = 1
              AND (tag LIKE '#Domain:%' OR tag LIKE '#Method:%' OR tag LIKE '#Subject:%')
            LIMIT 1
            """
        ).fetchone() is not None

        if not has_genai_4axis:
            for s in sources:
                raw = (s["raw_bibtex_or_ris"] or "").lower()
                if raw.startswith("@book") or "ty  - book" in raw:
                    db.set_source_tag(s["id"], "#Medium:Book", origin="imported", is_active=True)

            with db.conn:
                db.conn.execute("DELETE FROM source_tags WHERE origin IN ('cluster', 'taxonomy')")
            used_openalex_offline = OfflineOpenAlexClassifier.classify_corpus(db)
            if not used_openalex_offline:
                CorpusSubjectExtractor.extract_corpus_subjects(db)
                with db.conn:
                    db.conn.execute("DELETE FROM source_tags WHERE origin = 'cluster'")
                if mode in ("clustering", "hybrid") and len(sources) >= 3:
                    cls._apply_emergent_domains(db, sources)
            TagNormalizer.deduplicate_source_tags(db)
        LLMOntologyAuditor.audit_tags(db)

        raw_min = db.get_setting("min_cluster_size", 0)
        try:
            manual_min = int(raw_min) if raw_min not in (None, "", "auto") else 0
        except Exception:
            manual_min = 0
        min_papers = manual_min if manual_min > 0 else (1 if len(sources) < 6 else max(2, round(len(sources) * 0.025)))
        if min_papers > 1:
            with db.conn:
                db.conn.execute(
                    """
                    UPDATE source_tags SET is_active = 0
                    WHERE is_active = 1 AND origin != 'manual'
                      AND (tag LIKE '#Domain:%' OR tag LIKE '#Subject:%' OR tag LIKE '#Topic:%')
                      AND tag IN (
                          SELECT tag FROM source_tags WHERE is_active = 1
                          GROUP BY tag HAVING COUNT(*) < ?
                      )
                    """,
                    (min_papers,),
                )
            TagNormalizer.nest_topic_hierarchy(db)

        TagNormalizer.deduplicate_source_tags(db)
        LLMOntologyAuditor.audit_tags(db)

        raw_min = db.get_setting("min_cluster_size", 0)
        try:
            manual_min = int(raw_min) if raw_min not in (None, "", "auto") else 0
        except Exception:
            manual_min = 0
        min_papers = manual_min if manual_min > 0 else (1 if len(sources) < 6 else max(2, round(len(sources) * 0.025)))
        if min_papers > 1:
            with db.conn:
                db.conn.execute(
                    """
                    UPDATE source_tags SET is_active = 0
                    WHERE is_active = 1 AND origin != 'manual'
                      AND (tag LIKE '#Domain:%' OR tag LIKE '#Subject:%' OR tag LIKE '#Topic:%')
                      AND tag IN (
                          SELECT tag FROM source_tags WHERE is_active = 1
                          GROUP BY tag HAVING COUNT(*) < ?
                      )
                    """,
                    (min_papers,),
                )
        rows = db.conn.execute(
            "SELECT tag, COUNT(*) as cnt FROM source_tags WHERE is_active = 1 GROUP BY tag ORDER BY cnt DESC"
        ).fetchall()

        domain_tags = [r["tag"] for r in rows]
        existing_palette = {
            r["domain_tag"]: r["color_hex"]
            for r in db.conn.execute("SELECT domain_tag, color_hex FROM ontology_palette").fetchall()
        }

        uncolored = [t for t in domain_tags if t not in existing_palette]
        with db.conn:
            for idx, tag in enumerate(uncolored):
                hex_col = cls.generate_branch_color(tag, len(existing_palette) + idx)
                db.conn.execute(
                    """
                    INSERT INTO ontology_palette (domain_tag, color_hex, source_type)
                    VALUES (?, ?, 'dynamic')
                    ON CONFLICT(domain_tag) DO UPDATE SET color_hex = excluded.color_hex
                    """,
                    (tag, hex_col),
                )
                existing_palette[tag] = hex_col

        return existing_palette

    @classmethod
    def _apply_emergent_domains(cls, db: ProjectDatabase, sources: list):
        nlp_rows = {
            r["source_id"]: r["embedding_blob"]
            for r in db.conn.execute("SELECT source_id, embedding_blob FROM source_nlp").fetchall()
        }
        valid_ids, vectors, texts = [], [], []
        for s in sources:
            blob = nlp_rows.get(s["id"])
            if blob:
                vec = np.frombuffer(blob, dtype=np.float32)
                if vec.size > 0:
                    valid_ids.append(s["id"])
                    vectors.append(vec)
                    texts.append(f"{s['title']}. {s['abstract'] or ''}")

        if len(valid_ids) < 3:
            return

        X = np.vstack(vectors)
        model = AgglomerativeClustering(n_clusters=None, distance_threshold=0.72, metric="cosine", linkage="average")
        labels = model.fit_predict(X)

        cluster_docs: dict[int, list[str]] = {}
        for cid, txt in zip(labels, texts):
            cluster_docs.setdefault(int(cid), []).append(txt)

        cluster_tag_names: dict[int, str] = {}
        for cid, docs in cluster_docs.items():
            if len(docs) >= 2:
                label_slug = cls._derive_domain_label(docs, fallback_idx=cid + 1)
                cluster_tag_names[cid] = f"#Domain:{label_slug}"

        for sid, cid in zip(valid_ids, labels):
            tag = cluster_tag_names.get(int(cid))
            if tag:
                db.set_source_tag(sid, tag, origin="cluster", is_active=True)

    @staticmethod
    def _derive_domain_label(docs: list[str], fallback_idx: int) -> str:
        try:
            vec = TfidfVectorizer(
                ngram_range=(1, 2),
                min_df=2 if len(docs) >= 3 else 1,
                stop_words=list(CorpusSubjectExtractor.UNIVERSAL_FILLER),
                max_features=12,
                token_pattern=r"(?u)\b[a-zA-Z][a-zA-Z\-]{2,}\b",
            )
            tfidf = vec.fit_transform(docs)
            scores = np.asarray(tfidf.sum(axis=0)).ravel()
            terms = vec.get_feature_names_out()
            top_indices = np.argsort(scores)[::-1][:2]
            parts = []
            for idx in top_indices:
                t = terms[idx]
                if not any(t in p.lower() for p in parts):
                    parts.append("_".join(w.capitalize() for w in re.split(r"[\s\-]+", t)))
            return "_&_".join(parts) if parts else f"Cluster_{fallback_idx}"
        except Exception:
            return f"Cluster_{fallback_idx}"







