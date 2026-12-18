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
    def build_graph_payload(cls, db: ProjectDatabase, include_surf_layers: set[str] | None = None) -> dict:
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
        raw_hidden = set(settings.get("hidden_tags", []))

        tag_rows = db.conn.execute(
            "SELECT source_id, tag, origin FROM source_tags WHERE is_active = 1"
        ).fetchall()
        source_tags: dict[str, list[dict]] = {}
        all_tree_tags = set()
        for tr in tag_rows:
            tag_str = tr["tag"]
            all_tree_tags.add(tag_str)
            source_tags.setdefault(tr["source_id"], []).append(
                {"tag": tag_str, "origin": tr["origin"]}
            )

        # Ensure every #Subject:/#Domain:/#Method:/#Custom: tag has a distinct palette color on load
        domain_tags = sorted(t for t in all_tree_tags if t.startswith(("#Subject:", "#Domain:", "#Method:", "#Custom:")))
        collapsed_pal = len({palette[t] for t in domain_tags if t in palette}) < min(6, len(domain_tags))
        if collapsed_pal:
            palette = {k: v for k, v in palette.items() if k not in domain_tags}
        missing_pal_tags = [t for t in domain_tags if t not in palette]
        if missing_pal_tags:
            spectrum = [
                "#38bdf8", "#a855f7", "#10b981", "#f59e0b", "#f43f5e",
                "#06b6d4", "#8b5cf6", "#22c55e", "#eab308", "#ec4899",
                "#6366f1", "#14b8a6", "#f97316", "#84cc16", "#e879f9",
            ]
            used_colors = set(palette.values())
            with db._tx():
                for idx, mtag in enumerate(missing_pal_tags):
                    chosen = next((c for c in spectrum if c not in used_colors), spectrum[idx % len(spectrum)])
                    palette[mtag] = chosen
                    used_colors.add(chosen)
                    db.conn.execute(
                        "INSERT OR REPLACE INTO ontology_palette (domain_tag, color_hex) VALUES (?, ?)",
                        (mtag, chosen),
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
        wanted_layers = set(include_surf_layers or [])
        raw_sm = settings.get("surf_layers_meta"); surf_meta_map = json.loads(raw_sm) if isinstance(raw_sm, str) and raw_sm.strip() else (raw_sm if isinstance(raw_sm, dict) else {})
        surf_layer_members: dict[str, set[str]] = {k: set() for k in surf_meta_map.keys()} if isinstance(surf_meta_map, dict) else {}
        for tr in tag_rows:
            t_val = str(tr["tag"] or "")
            if t_val.startswith("#Meta:SurfLayer:"):
                lid = t_val[len("#Meta:SurfLayer:"):]
                surf_layer_members.setdefault(lid, set()).add(tr["source_id"])
        for (ea, eb), erec in stored_edges.items():
            erat = str(erec.get("stance_rationale") or "")
            if erat.startswith("SurfLayer:"):
                lid = erat[len("SurfLayer:"):]
                surf_layer_members.setdefault(lid, set()).update([ea, eb])
        surf_layer_counts: dict[str, int] = {}
        for lid, members in surf_layer_members.items():
            anc = (surf_meta_map.get(lid) or {}).get("anchor_id") if isinstance(surf_meta_map, dict) else None
            surf_layer_counts[lid] = len([m for m in members if m != anc])

        nodes = []
        metadata_registry = {}
        cluster_anchors = set()

        for idx, s in enumerate(sources):
            sid = s["id"]
            t_objs = [{"tag": "#Meta:Attachments" if t["tag"] == "#Meta:PDF_Available" else t["tag"], "origin": t["origin"]} for t in source_tags.get(sid, []) if t["tag"] not in ("#Meta:Has_PDF", "#Meta:No_PDF")]
            _man = json.loads(s["strata_manifest_json"]) if s["strata_manifest_json"] else {}
            if (s["pdf_filename"] or (_man.get("attachments") or [])) and not any(x["tag"] == "#Meta:Attachments" for x in t_objs):
                t_objs.append({"tag": "#Meta:Attachments", "origin": "system"})
            if claims_counts.get(sid, 0) > 0:
                t_objs.append({"tag": "#Meta:Provenance:Catalogued_Claims", "origin": "provenance"})
                all_tree_tags.add("#Meta:Provenance:Catalogued_Claims")
            if ("strata_manifest_json" in s.keys() and s["strata_manifest_json"]):
                t_objs.append({"tag": "#Meta:Provenance:Workflow_DAG", "origin": "provenance"})
                all_tree_tags.add("#Meta:Provenance:Workflow_DAG")
            tags_list = [t["tag"] for t in t_objs]
            surf_lids = {t[len("#Meta:SurfLayer:"):] for t in tags_list if t.startswith("#Meta:SurfLayer:")}
            has_non_meta = any(not t.startswith("#Meta:") for t in tags_list)
            member_of_wanted = any(sid in surf_layer_members.get(wl, set()) for wl in wanted_layers)
            if surf_lids and not has_non_meta and not (surf_lids & wanted_layers) and not member_of_wanted:
                continue

            node_color = cls._pick_primary_color(tags_list, palette)
            ext_cits = int(s["citation_count"] or 0)
            in_cits = local_in_degree.get(sid, 0)
            node_size = cls.compute_node_size(ext_cits, in_cits)

            for t in tags_list:
                # Exclude #Meta:* and #Medium:* from physics anchors & floating labels
                if t not in raw_hidden and not any(t.startswith(h + ":") for h in raw_hidden) and (not t.startswith(cls.UNWEIGHTED_PREFIXES) or cls.compute_tag_weight(t, axis_weights) > 0):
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
        valid_ids = set(metadata_registry.keys())
        for (a, b), rec in stored_edges.items():
            if a not in valid_ids or b not in valid_ids or a == b:
                continue
            tags_a = {t for t in metadata_registry[a]["tags"] if not t.startswith(cls.UNWEIGHTED_PREFIXES) or cls.compute_tag_weight(t, axis_weights) > 0}
            tags_b = {t for t in metadata_registry[b]["tags"] if not t.startswith(cls.UNWEIGHTED_PREFIXES) or cls.compute_tag_weight(t, axis_weights) > 0}
            shared = sorted(list(tags_a.intersection(tags_b)))
            visible_edges.append(cls._format_edge(a, b, shared, rec, axis_weights))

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
            "hidden_tags": sorted(list({t for t in all_tree_tags if t in raw_hidden or any(t.startswith(h + ":") for h in raw_hidden)} | raw_hidden)),
            "settings": settings,
            "surf_layers": [{"id": k, "count": v, **surf_meta_map.get(k, {})} for k, v in sorted(surf_layer_counts.items())],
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






























