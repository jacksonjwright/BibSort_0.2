from core.database import ProjectDatabase
from services.nlp.taxonomy.openalex_matcher import OpenAlexMatcher
from services.nlp.taxonomy.mesh_matcher import MeSHMatcher
from services.nlp.taxonomy.acm_ccs_matcher import ACMCCSMatcher, ACM_CS_FIELDS
from services.nlp.taxonomy.apa_psych_matcher import APAPsychMatcher, APA_PSYCH_FIELDS
from services.nlp.taxonomy.method_type_rules import classify_methods_and_type


class OfflineOpenAlexClassifier:
    """Orchestrates OpenAlex, MeSH, ACM CCS, APA PsycINFO, and OBI/STATO/FaBiO/PRISMA classifiers."""

    @classmethod
    def classify_corpus(cls, db: ProjectDatabase) -> bool:
        if not OpenAlexMatcher.ensure_index():
            return False

        sources = db.conn.execute(
            "SELECT id, title, abstract, raw_bibtex_or_ris FROM sources"
        ).fetchall()
        if not sources:
            return False

        paper_texts = [
            f"{s['title'] or ''} {s['title'] or ''} {s['abstract'] or ''}"
            for s in sources
        ]
        oa_matches = OpenAlexMatcher.classify_batch(paper_texts)

        candidate_tags: dict[str, list[str]] = {}
        tag_doc_counts: dict[str, int] = {}

        for row_idx, s in enumerate(sources):
            sid = s["id"]
            title_str = s["title"] or ""
            abs_str = s["abstract"] or ""
            oa_tags, is_biomedical, matched_fields = oa_matches[row_idx]
            assigned = list(oa_tags)

            # 1. NLM MeSH (Life & Health Sciences / Medicine / Neuroscience / Psychology)
            if is_biomedical:
                for mesh_tag in MeSHMatcher.extract_subjects(title_str, abs_str, limit=3):
                    if mesh_tag not in assigned:
                        assigned.append(mesh_tag)

            # 2. ACM CCS (Computer Science / Engineering / Mathematics / Decision Sciences)
            if matched_fields & ACM_CS_FIELDS:
                for acm_tag in ACMCCSMatcher.extract_subjects(title_str, abs_str, limit=2):
                    if acm_tag not in assigned:
                        assigned.append(acm_tag)

            # 3. APA Thesaurus / PsycINFO (Psychology / Neuroscience / Behavioral Health)
            if matched_fields & APA_PSYCH_FIELDS:
                for apa_tag in APAPsychMatcher.extract_subjects(title_str, abs_str, limit=2):
                    if apa_tag not in assigned:
                        assigned.append(apa_tag)

            # 4. OBI/STATO Methods & FaBiO/PRISMA/CRediT Publication Types
            text_lower = paper_texts[row_idx].lower()
            raw_lower = (s["raw_bibtex_or_ris"] or "").lower()
            for mt_tag in classify_methods_and_type(text_lower, raw_lower):
                if mt_tag not in assigned:
                    assigned.append(mt_tag)

            candidate_tags[sid] = assigned
            for t in set(assigned):
                tag_doc_counts[t] = tag_doc_counts.get(t, 0) + 1

        raw_min = db.get_setting("min_cluster_size", 0)
        try:
            manual_min = int(raw_min) if raw_min not in (None, "", "auto") else 0
        except Exception:
            manual_min = 0
        if manual_min > 0:
            min_support = manual_min
        elif len(sources) < 6:
            min_support = 1
        else:
            min_support = max(2, round(len(sources) * 0.025))
        with db.conn:
            db.conn.execute("DELETE FROM source_tags WHERE origin = 'cluster'")

        for sid, tags in candidate_tags.items():
            kept_any = False
            for tag in tags:
                if tag.startswith(("#Method:", "#Type:")) or tag_doc_counts.get(tag, 0) >= min_support:
                    db.set_source_tag(sid, tag, origin="cluster", is_active=True)
                    kept_any = True
            if not kept_any and tags:
                db.set_source_tag(sid, tags[0], origin="cluster", is_active=True)

        return True

