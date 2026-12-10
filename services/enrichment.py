import json
import urllib.parse
import urllib.request
import re
import time
from core.database import ProjectDatabase
from services.api_clients import ScholarlyAPIClients


class OnlineEnrichmentService:
    """Enriches metadata, full abstracts, citation counts, directed citations, and paper suggestions."""

    def __init__(self, mailto: str = "bibsort-user@example.com"):
        self.clients = ScholarlyAPIClients(mailto=mailto)

    @staticmethod
    def _titles_compatible(local_title: str, remote_title: str) -> bool:
        a = set(re.findall(r"[a-z0-9]{4,}", (local_title or "").lower()))
        b = set(re.findall(r"[a-z0-9]{4,}", (remote_title or "").lower()))
        if not a or not b:
            return True
        return (len(a & b) / min(len(a), len(b))) >= 0.35

    @staticmethod
    def _norm_title(title: str) -> str:
        return re.sub(r"[^a-z0-9]+", "", (title or "").lower())

    def hydrate_metadata(self, doi: str, title: str, authors: str, year: str, abstract: str, citation_count: int) -> dict:
        clean_doi = (doi or "").strip()
        clean_title = (title or "").strip()
        clean_authors = (authors or "").strip()
        clean_year = (year or "").strip()
        clean_abs = (abstract or "").strip()
        cit_count = int(citation_count or 0)

        cr = self.clients.fetch_crossref_work(doi=clean_doi, title=clean_title)
        if cr:
            meta = self.clients.parse_crossref_metadata(cr)
            clean_doi = clean_doi or meta["doi"]
            if meta["title"] and (not clean_title or clean_title.startswith("DOI:")):
                clean_title = meta["title"]
            if meta["authors"] != "Unknown" and (not clean_authors or clean_authors == "Unknown"):
                clean_authors = meta["authors"]
            clean_year = clean_year or meta["year"]
            if len(meta["abstract"]) > len(clean_abs) + 40:
                clean_abs = meta["abstract"]
            cit_count = max(cit_count, meta["citation_count"])

        if clean_doi and len(clean_abs) < 80:
            s2_list = self.clients.fetch_s2_batch([clean_doi])
            if s2_list:
                s2 = s2_list[0]
                s2_abs = (s2.get("abstract") or "").strip()
                if len(s2_abs) > len(clean_abs):
                    clean_abs = s2_abs
                cit_count = max(cit_count, int(s2.get("citationCount") or 0))

        return {
            "doi": clean_doi,
            "title": clean_title,
            "authors": clean_authors or "Unknown",
            "year": clean_year,
            "abstract": clean_abs,
            "citation_count": cit_count,
        }

    def enrich_project(self, db: ProjectDatabase, apply_taxonomy_tags: bool = True) -> dict:
        sources = db.conn.execute("SELECT * FROM sources").fetchall()
        print(f"[ENRICH] Starting online enrichment across {len(sources)} sources...")

        doi_to_id = {s["doi"].lower().strip(): s["id"] for s in sources if s["doi"]}
        title_to_id = {self._norm_title(s["title"]): s["id"] for s in sources if s["title"]}

        updated_count = 0
        linked_citations = 0
        edges_before = db.conn.execute("SELECT COUNT(*) FROM edges WHERE is_directed_citation = 1").fetchone()[0]
        candidate_pool: dict[str, dict] = {}
        healing_suggestions: list[dict] = []

        for s in sources:
            cr = self.clients.fetch_crossref_work(doi=s["doi"] or "", title=s["title"])
            time.sleep(0.08)
            if cr and (s["doi"] or "").strip() and s["title"]:
                _chk_meta = self.clients.parse_crossref_metadata(cr)
                if _chk_meta.get("title") and not self._titles_compatible(s["title"], _chk_meta["title"]):
                    lookup = self.clients.find_best_doi_by_title_author(s["title"], s["authors"] or "") or {}
                    alt_meta = lookup.get("best") or {}
                    closest_matches = [c for c in (lookup.get("closest") or []) if (c.get("doi") or "").lower() != (s["doi"] or "").lower()]
                    valid_alt = bool(alt_meta.get("doi"))
                    healing_suggestions.append({
                        "source_id": s["id"],
                        "local_title": s["title"],
                        "imported_doi": s["doi"] or "",
                        "doi_resolves_to": re.sub(r"<[^>]+>", "", _chk_meta["title"]),
                        "suggested_doi": alt_meta.get("doi") if valid_alt else "",
                        "suggested_title": alt_meta.get("title") if valid_alt else s["title"],
                        "suggested_authors": alt_meta.get("authors") if valid_alt else (s["authors"] or ""),
                        "suggested_year": alt_meta.get("year") if valid_alt else (s["year"] or ""),
                        "closest_matches": closest_matches,
                    })
                    continue
            if not cr:
                continue

            meta = self.clients.parse_crossref_metadata(cr)
            resolved_doi = meta["doi"]
            cur_abs = (s["abstract"] or "").strip()
            cr_abs = (meta["abstract"] or "").strip()
            abstract = cr_abs if len(cr_abs) > len(cur_abs) + 60 else (cur_abs or cr_abs)

            authors = meta["authors"] if (not s["authors"] or s["authors"] == "Unknown") else s["authors"]
            year = s["year"] or meta["year"]
            cit_count = max(int(s["citation_count"] or 0), meta["citation_count"])

            if (
                (not s["doi"] and resolved_doi)
                or (abstract != cur_abs)
                or (s["authors"] == "Unknown" and authors != "Unknown")
                or (not s["year"] and year)
                or (cit_count > int(s["citation_count"] or 0))
            ):
                db.upsert_source({
                    "id": s["id"],
                    "cite_key": s["cite_key"],
                    "title": s["title"],
                    "authors": authors,
                    "year": year,
                    "doi": s["doi"] or resolved_doi,
                    "abstract": abstract,
                    "notes": s["notes"],
                    "quotes": s["quotes"],
                    "citation_count": cit_count,
                })
                if resolved_doi:
                    doi_to_id[resolved_doi.lower()] = s["id"]
                updated_count += 1
            if apply_taxonomy_tags:
                for subj in (cr.get("subject") or [])[:4]:
                    slug = re.sub(r"[^a-zA-Z0-9]+", "_", subj).strip("_")
                    if slug:
                        db.set_source_tag(s["id"], f"#Domain:{slug}", origin="taxonomy", is_active=True)

            for ref in cr.get("reference") or []:
                ref_doi = (ref.get("DOI") or "").lower().strip()
                ref_title = (ref.get("article-title") or ref.get("volume-title") or "").strip()
                target_id = doi_to_id.get(ref_doi) or title_to_id.get(self._norm_title(ref_title))

                if target_id and target_id != s["id"]:
                    db.upsert_edge(s["id"], target_id, is_directed_citation=True, citation_stance="neutral")
                    linked_citations += 1
                elif ref_title or ref_doi:
                    key = ref_doi or self._norm_title(ref_title)
                    cand = candidate_pool.setdefault(key, {
                        "title": ref_title or f"DOI: {ref_doi}",
                        "authors": (ref.get("author") or "Unknown").strip(),
                        "year": str(ref.get("year") or "").strip(),
                        "doi": ref_doi,
                        "abstract": "",
                        "citation_count": 0,
                        "score": 0,
                    })
                    cand["score"] += 2

        s2_papers = self.clients.fetch_s2_batch([s["doi"] for s in sources if s["doi"]])
        for s2 in s2_papers:
            ext = s2.get("externalIds") or {}
            local_id = doi_to_id.get((ext.get("DOI") or "").lower().strip()) or title_to_id.get(self._norm_title(s2.get("title", "")))
            if not local_id:
                continue

            s2_cits = int(s2.get("citationCount") or 0)
            s2_abs = (s2.get("abstract") or "").strip()
            with db.conn:
                if s2_cits > 0:
                    db.conn.execute(
                        "UPDATE sources SET citation_count = MAX(COALESCE(citation_count, 0), ?) WHERE id = ?",
                        (s2_cits, local_id),
                    )
                if s2_abs:
                    db.conn.execute(
                        "UPDATE sources SET abstract = ? WHERE id = ? AND LENGTH(COALESCE(abstract, '')) + 60 < ?",
                        (s2_abs, local_id, len(s2_abs)),
                    )

            if apply_taxonomy_tags:
                for fos in (s2.get("fieldsOfStudy") or [])[:3]:
                    slug = re.sub(r"[^a-zA-Z0-9]+", "_", str(fos)).strip("_")
                    if slug:
                        db.set_source_tag(local_id, f"#Domain:{slug}", origin="taxonomy", is_active=True)

            linked_citations += self._ingest_s2_links(
                db, local_id, s2.get("references") or [], is_outgoing=True,
                doi_to_id=doi_to_id, title_to_id=title_to_id, candidate_pool=candidate_pool
            )
            linked_citations += self._ingest_s2_links(
                db, local_id, s2.get("citations") or [], is_outgoing=False,
                doi_to_id=doi_to_id, title_to_id=title_to_id, candidate_pool=candidate_pool
            )
        # 3. Batch-fetch OpenAlex works by DOI for authoritative 3-tier Domain/Field/Subfield/Topic tags
        dois_for_oa = [s["doi"].strip() for s in sources if s["doi"]]
        if dois_for_oa and apply_taxonomy_tags:
            for i in range(0, len(dois_for_oa), 45):
                batch = dois_for_oa[i : i + 45]
                doi_filter = "|".join(f"https://doi.org{d}" for d in batch)
                oa_url = (
                    "https://api." + "openalex.org" + "/works?"
                    + urllib.parse.urlencode({
                        "filter": f"doi:{doi_filter}",
                        "per-page": 50,
                        "select": "doi,cited_by_count,topics,primary_topic",
                    })
                )
                try:
                    req = urllib.request.Request(
                        oa_url,
                        headers={"User-Agent": f"BibSortV2/1.0 (mailto:{self.mailto})"},
                    )
                    with urllib.request.urlopen(req, timeout=20) as resp:
                        oa_works = json.loads(resp.read().decode("utf-8")).get("results", [])
                    for ow in oa_works:
                        raw_d = (ow.get("doi") or "").replace("https://doi.org", "").lower().strip()
                        local_id = doi_to_id.get(raw_d)
                        if not local_id:
                            continue
                        oa_cits = int(ow.get("cited_by_count") or 0)
                        if oa_cits > 0:
                            with db.conn:
                                db.conn.execute(
                                    "UPDATE sources SET citation_count = MAX(COALESCE(citation_count, 0), ?) WHERE id = ?",
                                    (oa_cits, local_id),
                                )
                        topics = ow.get("topics") or []
                        if not topics and ow.get("primary_topic"):
                            topics = [ow["primary_topic"]]
                        for rank, top in enumerate(topics[:2]):
                            dom = re.sub(r"[^a-zA-Z0-9]+", "_", (top.get("domain") or {}).get("display_name", "")).strip("_")
                            fld = re.sub(r"[^a-zA-Z0-9]+", "_", (top.get("field") or {}).get("display_name", "")).strip("_")
                            sub = re.sub(r"[^a-zA-Z0-9]+", "_", (top.get("subfield") or {}).get("display_name", "")).strip("_")
                            tname = re.sub(r"[^a-zA-Z0-9]+", "_", top.get("display_name", "")).strip("_")
                            if rank == 0 and fld:
                                d_tag = f"#Domain:{dom}:{fld}" if dom else f"#Domain:{fld}"
                                db.set_source_tag(local_id, d_tag, origin="taxonomy", is_active=True)
                            if sub and tname:
                                db.set_source_tag(local_id, f"#Subject:{sub}:{tname}", origin="taxonomy", is_active=True)
                            elif sub:
                                db.set_source_tag(local_id, f"#Subject:{sub}", origin="taxonomy", is_active=True)
                except Exception:
                    pass


        sorted_cands = sorted(candidate_pool.values(), key=lambda x: x["score"], reverse=True)[:15]
        for cand in sorted_cands:
            if cand["doi"] and (cand["title"].startswith("DOI: ") or cand["authors"] == "Unknown" or not cand["year"]):
                cr_meta = self.clients.fetch_crossref_work(doi=cand["doi"])
                if cr_meta:
                    parsed = self.clients.parse_crossref_metadata(cr_meta)
                    if parsed["title"]:
                        cand["title"] = parsed["title"]
                    if parsed["authors"] != "Unknown":
                        cand["authors"] = parsed["authors"]
                    if parsed["year"]:
                        cand["year"] = parsed["year"]
                    if parsed["abstract"]:
                        cand["abstract"] = parsed["abstract"]
                    cand["citation_count"] = max(cand.get("citation_count", 0), parsed["citation_count"])

        edges_after = db.conn.execute("SELECT COUNT(*) FROM edges WHERE is_directed_citation = 1").fetchone()[0]
        linked_citations = max(0, edges_after - edges_before)
        print(f"[ENRICH] Complete: updated={updated_count}, new_edges={linked_citations} (total_edges={edges_after}), suggestions={len(sorted_cands)}")
        return {
            "records_enriched": updated_count,
            "healing_suggestions": healing_suggestions,
            "directed_citations_linked": linked_citations,
            "hydrated_suggestions": sorted_cands,
        }

    def _ingest_s2_links(
        self, db: ProjectDatabase, local_id: str, items: list[dict], is_outgoing: bool,
        doi_to_id: dict, title_to_id: dict, candidate_pool: dict
    ) -> int:
        linked = 0
        for item in items:
            title = (item.get("title") or "").strip()
            if not title:
                continue
            doi = ((item.get("externalIds") or {}).get("DOI") or "").lower().strip()
            peer_id = doi_to_id.get(doi) or title_to_id.get(self._norm_title(title))

            if peer_id and peer_id != local_id:
                src, dst = (local_id, peer_id) if is_outgoing else (peer_id, local_id)
                db.upsert_edge(src, dst, is_directed_citation=True, citation_stance="neutral")
                linked += 1
            else:
                key = doi or item.get("paperId") or self._norm_title(title)
                authors = "; ".join(a.get("name", "") for a in (item.get("authors") or [])[:4] if a.get("name"))
                cand = candidate_pool.setdefault(key, {
                    "title": title,
                    "authors": authors or "Unknown",
                    "year": str(item.get("year") or ""),
                    "doi": doi,
                    "abstract": "",
                    "citation_count": int(item.get("citationCount") or 0),
                    "score": 0,
                })
                if authors and cand["authors"] == "Unknown":
                    cand["authors"] = authors
                if item.get("year") and not cand["year"]:
                    cand["year"] = str(item.get("year"))
                cand["citation_count"] = max(cand.get("citation_count", 0), int(item.get("citationCount") or 0))
                cand["score"] += 2 if is_outgoing else 1
        return linked











