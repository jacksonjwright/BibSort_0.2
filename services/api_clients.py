import json
import re
import ssl
import urllib.parse
import urllib.request


class ScholarlyAPIClients:
    """Rate-limit-safe HTTP clients for Crossref and the Semantic Scholar Batch API."""

    CROSSREF_BASE = "https" + "://api.crossref.org/works"
    S2_BASE = "https" + "://api.semanticscholar.org/graph/v1/paper"

    def __init__(self, mailto: str = "bibsort-user@example.com"):
        self.headers = {
            "User-Agent": f"BibSortV2/1.0 (mailto:{mailto})",
            "Accept": "application/json",
        }
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler(urllib.request.getproxies()),
            urllib.request.HTTPSHandler(context=ctx),
        )

    def request_json(self, url: str, payload: dict | None = None) -> dict | list | None:
        try:
            data_bytes = json.dumps(payload).encode("utf-8") if payload is not None else None
            headers = dict(self.headers)
            if payload is not None:
                headers["Content-Type"] = "application/json"
            method = "POST" if payload is not None else "GET"
            req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
            with self.opener.open(req, timeout=20) as resp:
                raw = resp.read().decode("utf-8", errors="replace").strip()
                return json.loads(raw) if raw else None
        except Exception as exc:
            print(f"[ENRICH ERROR] {url} -> {exc}")
            return None

    @staticmethod
    def clean_jats(raw_abs: str) -> str:
        if not raw_abs:
            return ""
        text = re.sub(r"<[^>]+>", " ", raw_abs)
        return re.sub(r"\s+", " ", text).strip()

    @classmethod
    def parse_crossref_metadata(cls, cr: dict) -> dict:
        titles = cr.get("title") or []
        title = titles[0].strip() if titles else ""

        authors = []
        for a in cr.get("author") or []:
            fam = (a.get("family") or "").strip()
            giv = (a.get("given") or "").strip()
            if fam:
                authors.append(f"{fam}, {giv}".strip(", "))

        date_parts = (
            (cr.get("published-print") or {}).get("date-parts")
            or (cr.get("published-online") or {}).get("date-parts")
            or (cr.get("created") or {}).get("date-parts")
            or [[""]]
        )
        year = str(date_parts[0][0]) if date_parts and date_parts[0] else ""
        doi = (cr.get("DOI") or "").strip()
        abstract = cls.clean_jats(cr.get("abstract", ""))
        citation_count = int(cr.get("is-referenced-by-count") or 0)

        return {
            "title": title,
            "authors": "; ".join(authors) if authors else "Unknown",
            "year": year,
            "doi": doi,
            "abstract": abstract,
            "citation_count": citation_count,
        }

    def fetch_crossref_work(self, doi: str = "", title: str = "") -> dict | None:
        if doi:
            clean_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", doi.strip(), flags=re.I)
            url = f"{self.CROSSREF_BASE}/{urllib.parse.quote(clean_doi, safe='/')}"
            data = self.request_json(url)
            if isinstance(data, dict) and "message" in data:
                return data["message"]

        if title:
            q = urllib.parse.urlencode({"query.title": title.strip(), "rows": 1})
            url = f"{self.CROSSREF_BASE}?{q}"
            data = self.request_json(url)
            items = (data or {}).get("message", {}).get("items", []) if isinstance(data, dict) else []
            if items:
                return items[0]
        return None
    def find_best_doi_by_title_author(self, title: str, authors: str = "") -> dict:
        clean_t = (title or "").strip()
        if not clean_t:
            return {"best": None, "closest": []}
        first_author = re.split(r"[,;&]", (authors or "").strip())[0].strip()
        params = {"query.title": clean_t, "rows": 5}
        if first_author and first_author.lower() != "unknown":
            params["query.author"] = first_author
        data = self.request_json(f"{self.CROSSREF_BASE}?{urllib.parse.urlencode(params)}")
        items = (data or {}).get("message", {}).get("items", []) if isinstance(data, dict) else []
        candidates = [self.parse_crossref_metadata(it) for it in items if isinstance(it, dict)]

        oa_data = self.request_json(f"https://api.openalex.org/works?{urllib.parse.urlencode({'search': clean_t, 'per-page': 5})}")
        for w in (oa_data or {}).get("results", []) if isinstance(oa_data, dict) else []:
            oa_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", (w.get("doi") or "").strip(), flags=re.I)
            oa_title = re.sub(r"<[^>]+>", "", (w.get("title") or "")).strip()
            oa_authors = ", ".join((a.get("author") or {}).get("display_name", "") for a in (w.get("authorships") or [])[:6] if (a.get("author") or {}).get("display_name")) or "Unknown"
            if oa_doi and oa_title:
                candidates.append({"doi": oa_doi, "title": oa_title, "authors": oa_authors, "year": str(w.get("publication_year") or ""), "abstract": "", "citation_count": int(w.get("cited_by_count") or 0)})

        t_words = set(re.findall(r"[a-z0-9]{4,}", clean_t.lower()))
        last_name = re.split(r"[,;\s]+", first_author.lower())[0] if first_author else ""
        scored, seen_dois = [], set()
        for c in candidates:
            c_doi = (c.get("doi") or "").lower().strip()
            if not c_doi or c_doi in seen_dois:
                continue
            c_words = set(re.findall(r"[a-z0-9]{4,}", (c.get("title") or "").lower()))
            if not t_words or not c_words:
                continue
            jaccard = len(t_words & c_words) / len(t_words | c_words)
            if jaccard < 0.25:
                continue
            seen_dois.add(c_doi)
            author_ok = (not last_name or last_name == "unknown" or last_name in (c.get("authors") or "").lower())
            scored.append((jaccard, author_ok, c))
        scored.sort(key=lambda x: (x[0] + (0.08 if x[1] else 0.0) - (0.06 if (x[2].get("doi") or "").startswith(("10.1101/", "10.21203/", "10.48550/")) else 0.0)), reverse=True)
        top_list = [dict(x[2], score=round(x[0], 2)) for x in scored[:3]]
        best = scored[0][2] if (scored and scored[0][0] >= 0.72 and scored[0][1]) else None
        return {"best": best, "closest": top_list}


    def fetch_s2_batch(self, dois: list[str]) -> list[dict]:
        """Resolves up to 100 DOIs in one POST request including citationCount."""
        clean_ids = []
        for d in dois:
            c = re.sub(r"^https?://(dx\.)?doi\.org/", "", (d or "").strip(), flags=re.I)
            if c:
                clean_ids.append(f"DOI:{c}")
        if not clean_ids:
            return []

        fields = (
            "paperId,title,year,authors,abstract,citationCount,externalIds,fieldsOfStudy,"
            "references.paperId,references.title,references.year,references.authors,references.externalIds,references.citationCount,"
            "citations.paperId,citations.title,citations.year,citations.authors,citations.externalIds,citations.citationCount"
        )
        url = f"{self.S2_BASE}/batch?fields={fields}"
        res = self.request_json(url, payload={"ids": clean_ids[:100]})
        return [item for item in (res or []) if isinstance(item, dict) and item.get("paperId")]

    def fetch_references_for_doi(self, doi: str) -> list[dict]:
        """Pulls references for a single DOI via Semantic Scholar, Crossref (including bare DOIs), and OpenAlex."""
        clean_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", (doi or "").strip(), flags=re.I)
        if not clean_doi:
            return []
        refs = []

        # Tier 1: Semantic Scholar batch references
        s2_rows = self.fetch_s2_batch([clean_doi])
        if s2_rows and s2_rows[0].get("references"):
            for r in s2_rows[0]["references"]:
                r_title = (r.get("title") or "").strip()
                ext = r.get("externalIds") or {}
                r_doi = (ext.get("DOI") or "").strip()
                if not r_title and not r_doi:
                    continue
                r_authors = "; ".join(a.get("name", "") for a in (r.get("authors") or []) if a.get("name"))
                refs.append({
                    "doi": r_doi,
                    "title": r_title,
                    "authors": r_authors,
                    "year": str(r.get("year") or ""),
                    "citation_count": int(r.get("citationCount") or 0),
                })

        # Tier 2: Crossref reference list (keeping bare-DOI entries even without article-title)
        if len(refs) < 5:
            cr = self.fetch_crossref_work(doi=clean_doi)
            cr_refs = []
            for r in (cr or {}).get("reference") or []:
                r_title = (r.get("article-title") or r.get("volume-title") or r.get("unstructured") or "").strip()
                r_doi = (r.get("DOI") or "").strip()
                if not r_title and not r_doi:
                    continue
                cr_refs.append({
                    "doi": r_doi,
                    "title": r_title[:240],
                    "authors": (r.get("author") or "").strip(),
                    "year": str(r.get("year") or ""),
                    "citation_count": 0,
                })
            if len(cr_refs) > len(refs):
                refs = cr_refs

        # Tier 3: OpenAlex referenced_works
        if len(refs) < 5:
            oa_url = "https://api.openalex." + "org/works/https://doi." + "org/" + urllib.parse.quote(clean_doi, safe="/")
            oa_work = self.request_json(oa_url)
            oa_ids = [w.split("/")[-1] for w in ((oa_work or {}).get("referenced_works") or [])[:100] if "/" in str(w)]
            if oa_ids:
                oa_refs = []
                for start in range(0, len(oa_ids), 50):
                    chunk = "|".join(oa_ids[start:start + 50])
                    b_url = "https://api.openalex." + f"org/works?filter=ids.openalex:{chunk}&per-page=50&select=id,doi,title,publication_year,authorships,cited_by_count"
                    b_res = self.request_json(b_url)
                    for w in (b_res or {}).get("results") or []:
                        w_title = (w.get("title") or "").strip()
                        if not w_title:
                            continue
                        w_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", str(w.get("doi") or ""), flags=re.I).strip()
                        w_auth = "; ".join(
                            (a.get("author") or {}).get("display_name", "")
                            for a in (w.get("authorships") or [])[:8]
                            if (a.get("author") or {}).get("display_name")
                        )
                        oa_refs.append({
                            "doi": w_doi,
                            "title": w_title,
                            "authors": w_auth,
                            "year": str(w.get("publication_year") or ""),
                            "citation_count": int(w.get("cited_by_count") or 0),
                        })
                if len(oa_refs) > len(refs):
                    refs = oa_refs

        # Hydrate any bare-DOI stubs (missing titles) in batch via OpenAlex
        bare_dois = [re.sub(r"^https?://(dx\.)?doi\.org/", "", r["doi"], flags=re.I).lower() for r in refs if r["doi"] and not r["title"]]
        if bare_dois:
            hydrated = {}
            for start in range(0, len(bare_dois), 40):
                chunk = bare_dois[start:start + 40]
                filt = "|".join("https://doi." + "org/" + urllib.parse.quote(d, safe="/") for d in chunk)
                h_url = "https://api.openalex." + f"org/works?filter=doi:{filt}&per-page=50&select=doi,title,publication_year,authorships,cited_by_count"
                h_res = self.request_json(h_url)
                for w in (h_res or {}).get("results") or []:
                    wd = re.sub(r"^https?://(dx\.)?doi\.org/", "", str(w.get("doi") or ""), flags=re.I).lower().strip()
                    if wd and w.get("title"):
                        hydrated[wd] = w
            for r in refs:
                if not r["title"] and r["doi"]:
                    w = hydrated.get(re.sub(r"^https?://(dx\.)?doi\.org/", "", r["doi"], flags=re.I).lower().strip())
                    if w:
                        r["title"] = (w.get("title") or "").strip()
                        if not r["year"]:
                            r["year"] = str(w.get("publication_year") or "")
                        if not r["authors"]:
                            r["authors"] = "; ".join((a.get("author") or {}).get("display_name", "") for a in (w.get("authorships") or [])[:8] if (a.get("author") or {}).get("display_name"))
                        r["citation_count"] = int(w.get("cited_by_count") or 0)

        return [r for r in refs if r.get("title")]
    def fetch_citing_works_for_doi(self, doi: str, limit: int = 80) -> list[dict]:
        import urllib.parse
        clean_doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", (doi or "").strip(), flags=re.I)
        if not clean_doi:
            return []
        out, seen = [], set()
        enc_doi = urllib.parse.quote(clean_doi, safe="")
        s2_url = "https://api.semanticscholar." + f"org/graph/v1/paper/DOI:{enc_doi}/citations?fields=title,authors,year,citationCount,externalIds&limit={limit}"
        s2_res = self.request_json(s2_url)
        for item in (s2_res or {}).get("data") or []:
            c = item.get("citingPaper") or {}
            t = (c.get("title") or "").strip()
            d = ((c.get("externalIds") or {}).get("DOI") or "").strip()
            key = d.lower() or re.sub(r"[^a-z0-9]", "", t.lower())
            if not key or key in seen:
                continue
            seen.add(key)
            out.append({"doi": d, "title": t or d, "authors": "; ".join(a.get("name", "") for a in (c.get("authors") or []) if a.get("name")), "year": str(c.get("year") or ""), "citation_count": int(c.get("citationCount") or 0), "direction": "citing"})
        if len(out) < 10:
            enc_path = urllib.parse.quote(clean_doi, safe="/")
            oa_work = self.request_json("https://api.openalex." + f"org/works/https://doi.org{enc_path}?select=id")
            oa_id = str((oa_work or {}).get("id") or "").split("/")[-1]
            if oa_id:
                oa_cites = self.request_json("https://api.openalex." + f"org/works?filter=cites:{oa_id}&per-page={limit}&select=doi,title,authorships,publication_year,cited_by_count")
                for w in (oa_cites or {}).get("results") or []:
                    t = (w.get("title") or "").strip()
                    d = re.sub(r"^https?://(dx\.)?doi\.org/", "", str(w.get("doi") or ""), flags=re.I).strip()
                    key = d.lower() or re.sub(r"[^a-z0-9]", "", t.lower())
                    if not key or key in seen:
                        continue
                    seen.add(key)
                    auths = "; ".join((a.get("author") or {}).get("display_name", "") for a in (w.get("authorships") or []) if (a.get("author") or {}).get("display_name"))
                    out.append({"doi": d, "title": t or d, "authors": auths, "year": str(w.get("publication_year") or ""), "citation_count": int(w.get("cited_by_count") or 0), "direction": "citing"})
        return out



    @staticmethod
    def _reconstruct_abstract(inv_idx: dict | None) -> str:
        if not isinstance(inv_idx, dict) or not inv_idx:
            return ""
        pos_map = {int(pos): word for word, idxs in inv_idx.items() for pos in (idxs or [])}
        return " ".join(pos_map[i] for i in sorted(pos_map))

    def search_literature(self, query: str, year_from: int | None = None, year_to: int | None = None, open_access_only: bool = False, limit: int = 20) -> dict:
        q = (query or "").strip()
        if not q:
            return {"query": "", "total_found": 0, "results": []}
        filters = []
        if year_from:
            filters.append(f"from_publication_date:{int(year_from)}-01-01")
        if year_to:
            filters.append(f"to_publication_date:{int(year_to)}-12-31")
        if open_access_only:
            filters.append("is_oa:true")
        params = {
            "search": q,
            "per-page": min(max(int(limit), 1), 40),
            "select": "id,doi,title,publication_year,authorships,cited_by_count,type,is_retracted,open_access,abstract_inverted_index,primary_location",
        }
        if filters:
            params["filter"] = ",".join(filters)
        url = "https://" + f"api.openalex.org/works?{urllib.parse.urlencode(params)}"
        raw = self.request_json(url) or {}
        results = []
        for w in raw.get("results") or []:
            title = re.sub(r"<[^>]+>", "", str(w.get("title") or "")).strip()
            if not title:
                continue
            doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", str(w.get("doi") or ""), flags=re.I).strip()
            authors = "; ".join((a.get("author") or {}).get("display_name", "") for a in (w.get("authorships") or [])[:8] if (a.get("author") or {}).get("display_name")) or "Unknown"
            oa = w.get("open_access") or {}
            oa_url = (oa.get("oa_url") or "").strip()
            abstract = self._reconstruct_abstract(w.get("abstract_inverted_index"))
            results.append({
                "openalex_id": str(w.get("id") or "").split("/")[-1],
                "doi": doi,
                "title": title,
                "authors": authors,
                "year": str(w.get("publication_year") or ""),
                "venue": ((w.get("primary_location") or {}).get("source") or {}).get("display_name") or "",
                "work_type": str(w.get("type") or "article"),
                "citation_count": int(w.get("cited_by_count") or 0),
                "is_retracted": bool(w.get("is_retracted", False)),
                "is_open_access": bool(oa.get("is_oa", False)),
                "oa_url": oa_url,
                "abstract": abstract,
                "evidence_depth": "open_access_link" if oa_url else ("abstract_only" if abstract else "metadata_only"),
            })
        return {"query": q, "total_found": int((raw.get("meta") or {}).get("count") or len(results)), "results": results}
