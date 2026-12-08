import json
from core.database import ProjectDatabase
from services.nlp import get_nlp_provider


class LLMOntologyAuditor:
    """Single-query LLM editor that prunes irrelevant outlier tags and merges near-duplicate groups."""

    @classmethod
    def audit_tags(cls, db: ProjectDatabase):
        settings = db.get_all_settings()
        if not settings.get("llm_ontology_audit"):
            return
        api_key = (settings.get("llm_api_key") or "").strip()
        if not api_key:
            return

        rows = db.conn.execute(
            """
            SELECT tag, COUNT(*) as cnt FROM source_tags
            WHERE is_active = 1 AND (tag LIKE '#Domain:%' OR tag LIKE '#Subject:%' OR tag LIKE '#Topic:%')
            GROUP BY tag ORDER BY cnt DESC LIMIT 60
            """
        ).fetchall()
        if len(rows) < 4:
            return

        sample_titles = [
            r["title"] for r in db.conn.execute("SELECT title FROM sources LIMIT 20").fetchall() if r["title"]
        ]
        tag_summary = [{"tag": r["tag"], "papers": r["cnt"]} for r in rows]

        prompt = (
            "You are auditing an academic literature ontology for consistency.\n"
            f"Sample paper titles in this library: {json.dumps(sample_titles[:15])}\n"
            f"Candidate ontology groups: {json.dumps(tag_summary)}\n\n"
            "Return ONLY valid JSON with two keys:\n"
            '1. "drop": list of tag strings that are off-topic, overly generic noise, or irrelevant to the core library.\n'
            '2. "merge": object mapping redundant/synonymous tag strings -> canonical existing tag string.\n'
            "Keep legitimate core subtopics. Be conservative."
        )

        try:
            nlp = get_nlp_provider("llm_bridge", settings=settings)
            if not hasattr(nlp, "_call_chat"):
                return
            raw = nlp._call_chat(prompt)
            start, end = raw.find("{"), raw.rfind("}")
            if start == -1 or end == -1:
                return
            plan = json.loads(raw[start : end + 1])
            drops = set(plan.get("drop") or [])
            merges = dict(plan.get("merge") or {})

            with db.conn:
                for bad_tag in drops:
                    db.conn.execute("UPDATE source_tags SET is_active = 0 WHERE tag = ?", (bad_tag,))
                for old_tag, new_tag in merges.items():
                    if old_tag == new_tag or not new_tag.startswith("#"):
                        continue
                    sids = [
                        r["source_id"]
                        for r in db.conn.execute(
                            "SELECT source_id, origin FROM source_tags WHERE tag = ? AND is_active = 1",
                            (old_tag,),
                        ).fetchall()
                    ]
                    db.conn.execute("UPDATE source_tags SET is_active = 0 WHERE tag = ?", (old_tag,))
                    for sid in sids:
                        db.conn.execute(
                            """
                            INSERT INTO source_tags (source_id, tag, origin, is_active)
                            VALUES (?, ?, 'cluster', 1)
                            ON CONFLICT(source_id, tag) DO UPDATE SET is_active = 1
                            """,
                            (sid, new_tag),
                        )
        except Exception:
            pass
