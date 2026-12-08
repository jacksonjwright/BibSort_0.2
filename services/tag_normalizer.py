import re
from sklearn.cluster import AgglomerativeClustering
from core.database import ProjectDatabase
from services.nlp import get_nlp_provider


class TagNormalizer:
    """Normalizes, deduplicates, and builds natural-break hierarchies across ontology tags."""

    ORIGIN_PRIORITY = {
        "manual": 4,
        "taxonomy": 3,
        "imported": 2,
        "nlp": 1,
        "cluster": 0,
    }

    BRANCH_PRIORITY = {"Domain": 4, "Subject": 3, "Method": 2, "Type": 1, "Topic": 0}

    @staticmethod
    def stem_word(w: str) -> str:
        w = w.lower().strip()
        for suffix in ("ism", "ian", "tion", "tive", "ing", "ies", "es", "s"):
            if len(w) > 5 and w.endswith(suffix):
                return w[: -len(suffix)] + ("y" if suffix == "ies" else "")
        return w

    @classmethod
    def canonical_root(cls, tag: str) -> str:
        clean = tag.strip().lstrip("#")
        if ":" in clean:
            parts = clean.split(":")
            branch = parts[0].lower()
            leaf = parts[-1]
        else:
            branch = ""
            leaf = re.sub(r"^(Domain|Cluster|Topic)_", "", clean, flags=re.IGNORECASE)

        leaf = re.sub(r"[^a-zA-Z0-9]+", " ", leaf).lower().strip()
        words = [cls.stem_word(w) for w in leaf.split() if w not in ("disease", "disorders", "disorder")]
        if not words:
            words = [cls.stem_word(w) for w in leaf.split()]
        norm_leaf = " ".join(words)
        canon_branch = "concept" if branch in ("subject", "topic", "") else branch; return f"{canon_branch}:{norm_leaf}"

    @staticmethod
    def normalize_tag_format(tag: str) -> str:
        t = tag.strip()
        if not t.startswith("#"):
            t = f"#{t}"
        if ":" in t:
            parts = t.split(":")
            return ":".join(parts[:3])
        for prefix in ("#Domain_", "#Cluster_", "#Topic_"):
            if t.startswith(prefix):
                return f"#{prefix[1:-1]}:{t[len(prefix):]}"
        return f"#Topic:{t.lstrip('#')}"

    @classmethod
    def deduplicate_source_tags(cls, db: ProjectDatabase):
        rows = db.conn.execute(
            "SELECT source_id, tag, origin, is_active FROM source_tags WHERE is_active = 1"
        ).fetchall()
        if not rows:
            return

        root_to_best_tag: dict[str, tuple[str, int]] = {}
        for r in rows:
            norm_tag = cls.normalize_tag_format(r["tag"])
            root = cls.canonical_root(norm_tag)
            if not root:
                continue
            branch_name = norm_tag.lstrip("#").split(":", 1)[0]; prio = cls.BRANCH_PRIORITY.get(branch_name, 0) * 10 + cls.ORIGIN_PRIORITY.get(r["origin"], 0)
            prev = root_to_best_tag.get(root)
            if not prev or prio > prev[1] or (prio == prev[1] and len(norm_tag) > len(prev[0])):
                root_to_best_tag[root] = (norm_tag, prio)

        with db.conn:
            for r in rows:
                sid = r["source_id"]
                orig_tag = r["tag"]
                origin = r["origin"]
                norm_tag = cls.normalize_tag_format(orig_tag)
                root = cls.canonical_root(norm_tag)
                if not root:
                    continue

                target_tag = root_to_best_tag[root][0]
                if target_tag != orig_tag:
                    db.conn.execute(
                        "UPDATE source_tags SET is_active = 0 WHERE source_id = ? AND tag = ?",
                        (sid, orig_tag),
                    )
                    db.conn.execute(
                        """
                        INSERT INTO source_tags (source_id, tag, origin, is_active)
                        VALUES (?, ?, ?, 1)
                        ON CONFLICT(source_id, tag) DO UPDATE SET is_active = 1
                        """,
                        (sid, target_tag, origin),
                    )

    @classmethod
    def nest_topic_hierarchy(cls, db: ProjectDatabase):
        """Groups #Topic:* tags by shared morphological stem overlap first, then natural embedding breaks."""
        rows = db.conn.execute(
            "SELECT tag, COUNT(*) as cnt FROM source_tags WHERE is_active = 1 AND tag LIKE '#Topic:%' GROUP BY tag"
        ).fetchall()
        if len(rows) < 3:
            return

        freq_map = {r["tag"]: r["cnt"] for r in rows}
        base_tags = [cls.normalize_tag_format(r["tag"]) for r in rows]

        # 1. Stem-overlap grouping (e.g., Parkinson Disease -> Prodromal Parkinson, Parkinson Subtypes)
        stem_buckets: dict[str, list[str]] = {}
        for tag in base_tags:
            leaf = tag.split(":", 1)[1]
            stems = [cls.stem_word(w) for w in re.split(r"[^a-zA-Z0-9]+", leaf) if len(w) > 3]
            for st in set(stems):
                stem_buckets.setdefault(st, []).append(tag)

        remap: dict[str, str] = {}
        assigned = set()

        # Process most frequent shared stems first
        for st, members in sorted(stem_buckets.items(), key=lambda kv: len(kv[1]), reverse=True):
            unassigned = [m for m in members if m not in assigned]
            if len(unassigned) < 2:
                continue
            parent_tag = max(unassigned, key=lambda t: (freq_map.get(t, 0), -len(t)))
            parent_slug = parent_tag.split(":", 1)[1]
            for m in unassigned:
                leaf_slug = m.split(":", 1)[1]
                remap[m] = f"#Topic:{parent_slug}:{leaf_slug}"
                assigned.add(m)

        # 2. Natural-break semantic clustering for remaining distinct topics
        remaining = [t for t in base_tags if t not in assigned]
        if len(remaining) >= 3:
            try:
                nlp = get_nlp_provider("local_lite")
                vecs = nlp.embed_texts([t.split(":", 1)[1].replace("_", " ") for t in remaining])
                clustering = AgglomerativeClustering(
                    n_clusters=None,
                    distance_threshold=0.58,
                    metric="cosine",
                    linkage="average",
                )
                labels = clustering.fit_predict(vecs)
                sem_groups: dict[int, list[str]] = {}
                for tag, gid in zip(remaining, labels):
                    sem_groups.setdefault(int(gid), []).append(tag)

                for gid, members in sem_groups.items():
                    if len(members) < 2:
                        continue
                    parent_tag = max(members, key=lambda t: (freq_map.get(t, 0), -len(t)))
                    parent_slug = parent_tag.split(":", 1)[1]
                    for m in members:
                        leaf_slug = m.split(":", 1)[1]
                        remap[m] = f"#Topic:{parent_slug}:{leaf_slug}"
            except Exception:
                pass

        if not remap:
            return

        active_rows = db.conn.execute(
            "SELECT source_id, tag, origin FROM source_tags WHERE is_active = 1"
        ).fetchall()
        with db.conn:
            for r in active_rows:
                norm_old = cls.normalize_tag_format(r["tag"])
                new_t = remap.get(norm_old)
                if new_t and new_t != r["tag"]:
                    db.conn.execute(
                        "UPDATE source_tags SET is_active = 0 WHERE source_id = ? AND tag = ?",
                        (r["source_id"], r["tag"]),
                    )
                    db.conn.execute(
                        """
                        INSERT INTO source_tags (source_id, tag, origin, is_active)
                        VALUES (?, ?, ?, 1)
                        ON CONFLICT(source_id, tag) DO UPDATE SET is_active = 1
                        """,
                        (r["source_id"], new_t, r["origin"]),
                    )


