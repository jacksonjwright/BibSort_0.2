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

