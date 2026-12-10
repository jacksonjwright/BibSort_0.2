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






