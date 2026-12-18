import json
import urllib.parse
import urllib.request
import re
import time
from core.database import ProjectDatabase
from services.api_clients import ScholarlyAPIClients


class OnlineEnrichmentService:
    """Enriches metadata, full abstracts, citation counts, directed citations, and paper suggestions."""

    def __init__(self, mailto: str = "bibsort-research@gmail.com"):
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

    def fetch_open_access_pdf(self, db: ProjectDatabase, source_id: str, doi: str, title: str, bundle_dir=None) -> str:
        if not bundle_dir:
            return ""
        clean_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", (doi or "").strip(), flags=re.I)
        oa_base = "https://" + "api.openalex.org/works"
        url = (
            (oa_base + "/https://doi.org" + "/" + urllib.parse.quote(clean_doi)) + f"?select=best_oa_location,open_access,locations"
            if clean_doi
            else f"{oa_base}?search={urllib.parse.quote((title or '')[:140])}&per-page=1&select=best_oa_location,open_access,locations"
        )
        candidates: list[str] = []
        data = self.clients.request_json(url) or {}
        work = data if clean_doi else ((data.get("results") or [{}])[0])
        for loc in [work.get("best_oa_location") or {}] + (work.get("locations") or []):
            for k in ("pdf_url", "landing_page_url"):
                u = (loc.get(k) or "").strip()
                if u.startswith("http") and u not in candidates:
                    candidates.append(u)

        if clean_doi:
            upw_base = "https://" + "api.unpaywall.org/v2/"
            upw = self.clients.request_json(f"{upw_base}{urllib.parse.quote(clean_doi)}?email={urllib.parse.quote(getattr(self.clients, "mailto", "bibsort-research@gmail.com"))}") or {}
            for loc in [upw.get("best_oa_location") or {}] + (upw.get("oa_locations") or []):
                u = (loc.get("url_for_pdf") or "").strip()
                if u.startswith("http") and u not in candidates:
                    candidates.append(u)
            s2_list = self.clients.fetch_s2_batch([clean_doi])
            if s2_list:
                u = ((s2_list[0].get("openAccessPdf") or {}).get("url") or "").strip()
                if u.startswith("http") and u not in candidates:
                    candidates.append(u)

        for pdf_url in candidates[:6]:
            try:
                req = urllib.request.Request(pdf_url, headers={"User-Agent": "Mozilla/5.0 (BibSort/2.0; OpenAccess Reader)", "Accept": "application/pdf,*/*"})
                import ssl
                ctx = ssl._create_unverified_context()
                with urllib.request.urlopen(req, timeout=16, context=ctx) as resp:
                    ctype = (resp.headers.get("Content-Type") or "").lower()
                    raw = resp.read(22_000_000)
                if not raw.startswith(b"%PDF") and "pdf" not in ctype:
                    continue
                from pathlib import Path
                pdfs_dir = Path(bundle_dir) / "pdfs"
                pdfs_dir.mkdir(parents=True, exist_ok=True)
                safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", f"{source_id}.pdf")
                (pdfs_dir / safe_name).write_bytes(raw)
                row_cur = db.conn.execute("SELECT strata_manifest_json FROM sources WHERE id = ?", (source_id,)).fetchone()
                man = json.loads(row_cur["strata_manifest_json"] or "{}") if (row_cur and row_cur["strata_manifest_json"]) else {}
                atts = list(man.get("attachments") or [])
                if not any(a.get("stored_name") == safe_name for a in atts):
                    atts.append({"stored_name": safe_name, "display_name": safe_name})
                man["attachments"] = atts
                with db._tx():
                    db.conn.execute("UPDATE sources SET pdf_filename = ?, strata_manifest_json = ? WHERE id = ?", (safe_name, json.dumps(man), source_id))
                db.set_source_tag(source_id, "#Meta:Open_Access", origin="enrichment", is_active=True)
                db.set_source_tag(source_id, "#Meta:Attachments", origin="enrichment", is_active=True)
                print(f"[ENRICH OA PDF] Downloaded full-text PDF -> {safe_name}")
                return safe_name
            except Exception as exc:
                print(f"[ENRICH OA PDF SKIP] {pdf_url} -> {exc}")
        return ""

    def check_retractions_batch(self, db: ProjectDatabase, target_ids: set[str] | None = None) -> dict:
        rows = db.conn.execute("SELECT id, title, doi FROM sources").fetchall()
        doi_map: dict[str, list[dict]] = {}
        for r in rows:
            if target_ids is not None and r["id"] not in target_ids:
                continue
            d = re.sub(r"^https?://(dx\.)?doi\.org/", "", (r["doi"] or "").strip(), flags=re.I).lower()
            if d:
                doi_map.setdefault(d, []).append(dict(r))

        retracted_records: list[dict] = []
        dois = list(doi_map.keys())
        oa_works = "https://" + "api.openalex.org/works"
        for i in range(0, len(dois), 40):
            chunk = dois[i : i + 40]
            filter_val = "|".join(("https://doi.org" + "/" + urllib.parse.quote(d)) for d in chunk)
            url = f"{oa_works}?filter=doi:{filter_val}&per-page=50&select=doi,is_retracted,open_access,updated_date"
            data = self.clients.request_json(url) or {}
            for w in data.get("results") or []:
                w_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", (w.get("doi") or "").strip(), flags=re.I).lower()
                if (w.get("open_access") or {}).get("is_oa"):
                    for src in doi_map.get(w_doi, []):
                        db.set_source_tag(src["id"], "#Meta:Open_Access", origin="enrichment", is_active=True)
                if not w.get("is_retracted"):
                    continue
                rev_date = str(w.get("updated_date") or "")[:10]
                for src in doi_map.get(w_doi, []):
                    db.set_source_tag(src["id"], "#Meta:Retracted", origin="enrichment", is_active=True)
                    retracted_records.append({"id": src["id"], "title": src["title"], "doi": w_doi, "date": rev_date})

        if retracted_records:
            print(f"[ENRICH RETRACTION] Flagged {len(retracted_records)} retracted source(s)!")
        return {"retracted_count": len(retracted_records), "retracted_sources": retracted_records}
    def enrich_single_source(self, db: ProjectDatabase, source_id: str, bundle_dir=None) -> dict:
        row = db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        if not row:
            raise ValueError(f"Source '{source_id}' not found")
        src = dict(row)
        hydrated = self.hydrate_metadata(
            doi=src.get("doi") or "",
            title=src.get("title") or "",
            authors=src.get("authors") or "",
            year=str(src.get("year") or ""),
            abstract=src.get("abstract") or "",
            citation_count=int(src.get("citation_count") or 0),
        )
        db.upsert_source({
            "id": source_id,
            "cite_key": src.get("cite_key") or source_id,
            "title": hydrated["title"],
            "authors": hydrated["authors"],
            "year": hydrated["year"],
            "doi": hydrated["doi"],
            "abstract": hydrated["abstract"],
            "citation_count": hydrated["citation_count"],
        })

        # Link any directed citations to/from other library papers
        all_rows = db.conn.execute("SELECT id, doi, title FROM sources").fetchall()
        doi_to_id = {r["doi"].lower().strip(): r["id"] for r in all_rows if r["doi"]}
        title_to_id = {self._norm_title(r["title"]): r["id"] for r in all_rows if r["title"]}
        linked = 0
        if hydrated["doi"]:
            c_pool: dict = {}
            refs = self.clients.fetch_references_for_doi(hydrated["doi"])
            cites = self.clients.fetch_citing_works_for_doi(hydrated["doi"])
            linked += self._ingest_s2_links(db, source_id, refs, True, doi_to_id, title_to_id, c_pool)
            linked += self._ingest_s2_links(db, source_id, cites, False, doi_to_id, title_to_id, c_pool)

        pdf_fetched = ""
        if (src.get("pdf_filename") or "").strip():
            db.set_source_tag(source_id, "#Meta:Open_Access", origin="enrichment", is_active=True)
        if not (src.get("pdf_filename") or "").strip() and db.get_setting("auto_fetch_oa_pdfs", True) is not False:
            pdf_fetched = self.fetch_open_access_pdf(db, source_id, hydrated["doi"], hydrated["title"], bundle_dir=bundle_dir)
            if pdf_fetched:
                from services.nlp.claim_provenance import ClaimProvenanceService
                row_after = dict(db.conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone())
                claims = ClaimProvenanceService.extract_claims_from_source(row_after, bundle_dir=bundle_dir)
                if claims:
                    db.replace_source_claims(source_id, claims, replace_origin=True)
                if ClaimProvenanceService.is_empirical_source(row_after):
                    ev_rows = ClaimProvenanceService.extract_structured_evidence(row_after, db=db, bundle_dir=bundle_dir)
                    manifest = json.loads(row_after.get("strata_manifest_json") or "{}") if row_after.get("strata_manifest_json") else {}
                    manifest["evidence_rows"] = ev_rows
                    db.save_strata_manifest(source_id, manifest)
                    db.set_source_tag(source_id, "#Meta:Empirical_Evidence", origin="enrichment", is_active=True)
        ret_res = self.check_retractions_batch(db, target_ids={source_id})
        return {
            "source_id": source_id,
            "hydrated": hydrated,
            "linked_citations": linked,
            "retracted": ret_res["retracted_count"] > 0, "pdf_fetched": pdf_fetched,
        }

    def enrich_project(self, db: ProjectDatabase, apply_taxonomy_tags: bool = True, bundle_dir=None, fetch_oa_pdfs: bool | None = None) -> dict:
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
        ret_scan = self.check_retractions_batch(db)
        pdfs_downloaded = 0
        should_fetch_pdfs = (db.get_setting("auto_fetch_oa_pdfs", True) is not False) if fetch_oa_pdfs is None else bool(fetch_oa_pdfs)
        if bundle_dir and should_fetch_pdfs:
            oa_missing = db.conn.execute(
                "SELECT s.id, s.title, s.doi FROM sources s JOIN source_tags t ON t.source_id = s.id WHERE t.tag = '#Meta:Open_Access' AND t.is_active = 1 AND (s.pdf_filename IS NULL OR s.pdf_filename = '')"
            ).fetchall()
            for r_oa in oa_missing:
                if self.fetch_open_access_pdf(db, r_oa["id"], r_oa["doi"], r_oa["title"], bundle_dir=bundle_dir):
                    pdfs_downloaded += 1
        return {
            "records_enriched": updated_count,
            "healing_suggestions": healing_suggestions,
            "directed_citations_linked": linked_citations,
            "hydrated_suggestions": sorted_cands,
            "retracted_count": ret_scan["retracted_count"], "pdfs_downloaded": pdfs_downloaded, "pdfs_downloaded": pdfs_downloaded,
            "retracted_sources": ret_scan["retracted_sources"],
        }

    def _ingest_s2_links(
        self, db: ProjectDatabase, local_id: str, items: list[dict], is_outgoing: bool,
        doi_to_id: dict, title_to_id: dict, candidate_pool: dict
    ) -> int:
        linked = 0
        for item in items:
            if isinstance(item, str):
                item = {"title": f"DOI: {item}", "externalIds": {"DOI": item}}
            if not isinstance(item, dict):
                continue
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
                raw_auths = item.get("authors") or []; authors = raw_auths if isinstance(raw_auths, str) else "; ".join((a if isinstance(a, str) else a.get("name", "")) for a in raw_auths[:4] if (a if isinstance(a, str) else a.get("name")))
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































