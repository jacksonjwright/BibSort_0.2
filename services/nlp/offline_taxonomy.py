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
                mesh_tags_set = set()
            if is_biomedical:
                for mesh_tag in MeSHMatcher.extract_subjects(title_str, abs_str, limit=6):
                    mesh_tags_set.add(mesh_tag)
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

        # Iterative niche roll-up (#Axis:Parent:Child -> #Axis:Parent) when count < min_support
        rolled_by_sid = {sid: list(tags) for sid, tags in candidate_tags.items()}
        for _ in range(3):
            counts: dict[str, int] = {}
            for tags in rolled_by_sid.values():
                for t in set(tags):
                    counts[t] = counts.get(t, 0) + 1
            changed = False
            for sid, tags in rolled_by_sid.items():
                next_tags: list[str] = []
                for t in tags:
                    parts = t.split(":")
                    if counts.get(t, 0) >= min_support or len(parts) <= 2:
                        if t not in next_tags:
                            next_tags.append(t)
                    else:
                        parent = ":".join(parts[:-1])
                        changed = True
                        if parent not in next_tags:
                            next_tags.append(parent)
                rolled_by_sid[sid] = next_tags
            if not changed:
                break

        # Domain-agnostic parent -> child sub-branch nesting (#Topic:Parent:Child when >=65% co-occurrence)
        topic_docs: dict[str, set[str]] = {}
        for sid, tags in rolled_by_sid.items():
            for t in tags:
                if t.startswith("#Topic:") and t.count(":") == 1:
                    topic_docs.setdefault(t, set()).add(sid)

        parent_remap: dict[str, str] = {}
        for c_tag, c_sids in topic_docs.items():
            best_p, best_r, best_sz = None, 0.0, 0
            for p_tag, p_sids in topic_docs.items():
                if p_tag == c_tag or len(p_sids) < 3 or len(p_sids) <= len(c_sids):
                    continue
                r = len(c_sids & p_sids) / len(c_sids)
                if r >= 0.65 and (r > best_r or (r == best_r and len(p_sids) > best_sz)):
                    best_p, best_r, best_sz = p_tag, r, len(p_sids)
            if best_p:
                parent_remap[c_tag] = f"{best_p}:{c_tag.split(':', 1)[1]}"

        for sid, tags in rolled_by_sid.items():
            for t in tags:
                db.set_source_tag(sid, parent_remap.get(t, t), origin="cluster", is_active=True)

        return True





