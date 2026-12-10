import json
import math
import re
from core.database import ProjectDatabase


class GraphBuilderService:
    """Compiles Vis-Network nodes scaled by citation impact, unweighted Medium/Meta tags, and layered edges."""

    DEFAULT_NODE_COLOR = "#64748b"
    UNWEIGHTED_PREFIXES = ("#Meta:", "#Medium:", "#Role_", "#Provenance:")

    @classmethod
    def compute_tag_weight(cls, tag: str, axis_weights: dict | None = None) -> float:
        """Resolves exact tag or longest branch prefix multiplier (0.0x-3.0x) over baseline tier weights."""
        aw = axis_weights or {}
        if tag in aw:
            return float(aw[tag])
        parts = tag.split(":")
        for k in range(len(parts) - 1, 0, -1):
            pref = ":".join(parts[:k])
            if pref in aw:
                mult = float(aw[pref])
                if tag.startswith(cls.UNWEIGHTED_PREFIXES):
                    return mult
                return cls._base_tag_weight(tag) * mult
        if tag.startswith(cls.UNWEIGHTED_PREFIXES):
            return 0.0
        return cls._base_tag_weight(tag)

    @staticmethod
    def _base_tag_weight(tag: str) -> float:
        depth = tag.count(":")
        if tag.startswith(("#Topic:", "#Subject:")):
            return 1.5 if depth >= 2 else 1.0
        if tag.startswith("#Domain:"):
            return 0.45 if depth >= 2 else 0.28
        if tag.startswith("#Method:"):
            return 0.48 if depth >= 3 else (0.35 if depth == 2 else 0.20)
        if tag.startswith("#Type:"):
            return 0.18 if depth >= 3 else (0.14 if depth == 2 else 0.10)
        return 0.50

    @staticmethod
    def format_citation_label(raw_authors: str, raw_year: str) -> str:
        clean_year = re.sub(r"[^0-9]", "", str(raw_year or ""))[:4] or "N/A"
        authors_str = (raw_authors or "Unknown").strip()

        if ";" in authors_str:
            author_list = [a.strip() for a in authors_str.split(";") if a.strip()]
        elif "&" in authors_str:
            author_list = [a.strip() for a in authors_str.split("&") if a.strip()]
        else:
            author_list = [authors_str]

        lead = author_list[0].split(",")[0].strip() if author_list else "Unknown"
        if len(author_list) > 2 or "et al" in authors_str.lower():
            return f"{lead} et al. ({clean_year})"
        if len(author_list) == 2:
            second = author_list[1].split(",")[0].strip()
            return f"{lead} & {second} ({clean_year})"
        return f"{lead} ({clean_year})"

    @classmethod
    def _pick_primary_color(cls, tags_list: list[str], palette: dict[str, str]) -> str:
        priority_prefixes = ("#Subject:", "#Domain:", "#Method:", "#Custom:")
        for prefix in priority_prefixes:
            for t in tags_list:
                if t.startswith(prefix) and t in palette:
                    return palette[t]
        for t in tags_list:
            if not t.startswith(cls.UNWEIGHTED_PREFIXES) and t in palette:
                return palette[t]
        return cls.DEFAULT_NODE_COLOR

    @staticmethod
    def compute_node_size(external_citations: int, local_in_citations: int) -> float:
        effective_impact = max(0, int(external_citations or 0)) + (local_in_citations * 25)
        if effective_impact <= 0:
            return 11.0
        scaled = 11.0 + 0.36 * (effective_impact ** 0.78)
        return round(min(52.0, max(11.0, scaled)), 1)

    @classmethod
    def build_graph_payload(cls, db: ProjectDatabase) -> dict:
        sources = db.conn.execute("SELECT * FROM sources").fetchall()
        nlp_map = {
            r["source_id"]: dict(r)
            for r in db.conn.execute("SELECT * FROM source_nlp").fetchall()
        }
        palette = {
            r["domain_tag"]: r["color_hex"]
            for r in db.conn.execute("SELECT domain_tag, color_hex FROM ontology_palette").fetchall()
        }
        settings = db.get_all_settings()
        min_shared = int(settings.get("min_shared_tags_for_edge", 1))
        hidden_tags = set(settings.get("hidden_tags", []))

        tag_rows = db.conn.execute(
            "SELECT source_id, tag, origin FROM source_tags WHERE is_active = 1"
        ).fetchall()
        source_tags: dict[str, list[dict]] = {}
        all_tree_tags = set()
        for tr in tag_rows:
            tag_str = tr["tag"]
            all_tree_tags.add(tag_str)
            if True:
                source_tags.setdefault(tr["source_id"], []).append(
                    {"tag": tag_str, "origin": tr["origin"]}
                )

        stored_edges = {}
        local_in_degree: dict[str, int] = {}
        for er in db.conn.execute("SELECT * FROM edges").fetchall():
            stored_edges[(er["source_from"], er["source_to"])] = dict(er)
            if er["is_directed_citation"]:
                local_in_degree[er["source_to"]] = local_in_degree.get(er["source_to"], 0) + 1

        claims_counts: dict[str, int] = {}
        try:
            for cr in db.conn.execute("SELECT source_id, COUNT(*) AS cnt FROM source_claims GROUP BY source_id").fetchall():
                claims_counts[cr["source_id"]] = int(cr["cnt"] or 0)
        except Exception:
            pass

        try:
            axis_weights = json.loads(settings.get("axis_weights") or "{}")
        except Exception:
            axis_weights = {}
        nodes = []
        metadata_registry = {}
        cluster_anchors = set()

        for idx, s in enumerate(sources):
            sid = s["id"]
            t_objs = [{"tag": "#Meta:Attachments" if t["tag"] == "#Meta:PDF_Available" else t["tag"], "origin": t["origin"]} for t in source_tags.get(sid, [])]
            if claims_counts.get(sid, 0) > 0:
                t_objs.append({"tag": "#Meta:Provenance:Catalogued_Claims", "origin": "provenance"})
                all_tree_tags.add("#Meta:Provenance:Catalogued_Claims")
            if ("strata_manifest_json" in s.keys() and s["strata_manifest_json"]):
                t_objs.append({"tag": "#Meta:Provenance:Workflow_DAG", "origin": "provenance"})
                all_tree_tags.add("#Meta:Provenance:Workflow_DAG")
            tags_list = [t["tag"] for t in t_objs]

            node_color = cls._pick_primary_color(tags_list, palette)
            ext_cits = int(s["citation_count"] or 0)
            in_cits = local_in_degree.get(sid, 0)
            node_size = cls.compute_node_size(ext_cits, in_cits)

            for t in tags_list:
                # Exclude #Meta:* and #Medium:* from physics anchors & floating labels
                if t not in hidden_tags and (not t.startswith(cls.UNWEIGHTED_PREFIXES) or cls.compute_tag_weight(t, axis_weights) > 0):
                    cluster_anchors.add(t)

            label = cls.format_citation_label(s["authors"], s["year"])
            nlp_info = nlp_map.get(sid, {})

            nodes.append({
                "id": sid,
                "label": label,
                "size": node_size,
                "color": node_color,
                "is_anchor": False,
            })

            metadata_registry[sid] = {
                "id": sid,
                "row_index": idx + 1,
                "cite_key": s["cite_key"] or "",
                "title": s["title"],
                "authors": s["authors"] or "Unknown",
                "year": s["year"] or "",
                "doi": s["doi"] or "",
                "abstract": s["abstract"] or "",
                "generated_summary": nlp_info.get("generated_summary") or "",
                "notes": s["notes"] or "",
                "quotes": s["quotes"] or "",
                "pdf_filename": s["pdf_filename"] or "",
                "attachments": (json.loads(s["strata_manifest_json"]).get("attachments") if s["strata_manifest_json"] else None) or ([{"stored_name": s["pdf_filename"], "display_name": s["pdf_filename"]}] if s["pdf_filename"] else []),
                "citation_count": ext_cits,
                "local_citations": in_cits,
                "tags": tags_list,
                "tag_details": t_objs,
                "primary_color": node_color,
            }

        anchor_edges = []
        for anchor_tag in sorted(cluster_anchors):
            anchor_id = f"physics_anchor_{anchor_tag.lstrip('#')}"
            nodes.append({
                "id": anchor_id,
                "label": "",
                "size": 0.1,
                "color": "rgba(0,0,0,0)",
                "hidden": True,
                "physics": True,
                "is_anchor": True,
                "anchor_tag": anchor_tag,
            })

        for sid, meta in metadata_registry.items():
            for t in meta["tags"]:
                if t in cluster_anchors:
                    tw = cls.compute_tag_weight(t, axis_weights)
                    if tw <= 0.0:
                        continue
                    anchor_edges.append({
                        "id": f"anchor_edge::{sid}::{t}",
                        "from": sid,
                        "to": f"physics_anchor_{t.lstrip('#')}",
                        "length": max(18, round(95.0 / max(tw, 0.15))),
                        "springConstant": round(min(0.18, 0.03 * tw), 4),
                        "color": {"color": "rgba(0,0,0,0)"},
                        "physics": True,
                        "is_anchor_edge": True,
                    })

        try:
            axis_weights = json.loads(settings.get("axis_weights") or "{}")
        except Exception:
            axis_weights = {}
        visible_edges = []
        source_ids = [s["id"] for s in sources]

        for i in range(len(source_ids)):
            for j in range(i + 1, len(source_ids)):
                a, b = source_ids[i], source_ids[j]
                tags_a = {t for t in metadata_registry[a]["tags"] if not t.startswith(cls.UNWEIGHTED_PREFIXES) or cls.compute_tag_weight(t, axis_weights) > 0}
                tags_b = {t for t in metadata_registry[b]["tags"] if not t.startswith(cls.UNWEIGHTED_PREFIXES) or cls.compute_tag_weight(t, axis_weights) > 0}
                shared = sorted(list(tags_a.intersection(tags_b)))

                ab_rec = stored_edges.get((a, b))
                ba_rec = stored_edges.get((b, a))

                if len(shared) >= min_shared or ab_rec or ba_rec:
                    if ab_rec:
                        visible_edges.append(cls._format_edge(a, b, shared, ab_rec, axis_weights))
                    if ba_rec:
                        visible_edges.append(cls._format_edge(b, a, shared, ba_rec, axis_weights))
                    if not ab_rec and not ba_rec:
                        visible_edges.append(cls._format_edge(a, b, shared, None, axis_weights))

        all_tree_tags = {"#Meta:Attachments" if t == "#Meta:PDF_Available" else t for t in all_tree_tags}
        tag_weights_map = {t: round(cls.compute_tag_weight(t, axis_weights), 2) for t in all_tree_tags}
        return {
            "nodes": nodes,
            "edges": visible_edges + anchor_edges,
            "metadata": metadata_registry,
            "palette": palette,
            "all_tags": sorted(list(all_tree_tags)),
            "tag_weights": tag_weights_map,
            "floating_tags": sorted(list(cluster_anchors)),
            "hidden_tags": sorted(list(hidden_tags)),
            "settings": settings,
        }

    @classmethod
    def _format_edge(cls, src: str, dst: str, shared_tags: list[str], rec: dict | None, axis_weights: dict | None = None) -> dict:
        is_directed = bool(rec and rec.get("is_directed_citation"))
        weighted_sum = sum(cls.compute_tag_weight(t, axis_weights) for t in shared_tags)
        weight = max(round(weighted_sum, 2), 2.0 if is_directed else (0.1 if shared_tags else 1.0))
        return {
            "id": f"edge::{src}::{dst}",
            "from": src,
            "to": dst,
            "value": weight * 0.35,
            "weight": weight,
            "arrows": "to" if is_directed else "",
            "is_directed_citation": is_directed,
            "shared_tags": shared_tags,
            "citation_stance": (rec or {}).get("citation_stance", "neutral"),
            "nlp_stance": (rec or {}).get("nlp_stance", "neutral"),
            "manual_stance": (rec or {}).get("manual_stance", "none"),
            "stance_rationale": (rec or {}).get("stance_rationale", ""),
            "is_anchor_edge": False,
        }
















