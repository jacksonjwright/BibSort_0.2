import json
import urllib.parse
import urllib.request
from pathlib import Path

OUT_FILE = Path(__file__).resolve().parent.parent / "demo_interdisciplinary.ris"
API_URL = "https://api." + "openalex.org" + "/works"


def invert_abstract(inv_idx: dict | None) -> str:
    if not inv_idx or not isinstance(inv_idx, dict):
        return ""
    words = {}
    for word, positions in inv_idx.items():
        for pos in positions:
            words[pos] = word
    return " ".join(words[i] for i in sorted(words))


def main():
    params = urllib.parse.urlencode({
        "search": "computational neuroscience machine learning brain health clinical",
        "filter": "from_publication_date:2024-01-01,has_abstract:true,has_doi:true",
        "per-page": 150,
    })
    req = urllib.request.Request(
        f"{API_URL}?{params}",
        headers={"User-Agent": "BibSortV2-DemoBuilder/1.0 (mailto:research@local.app)"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        works = json.loads(resp.read().decode("utf-8")).get("results", [])

    ris_blocks = []
    for w in works:
        title = (w.get("title") or "").strip()
        year = w.get("publication_year") or ""
        doi = (w.get("doi") or "").replace("https://doi.org", "").strip()
        venue = (w.get("primary_location", {}).get("source") or {}).get("display_name") or ""
        abstract = invert_abstract(w.get("abstract_inverted_index"))
        authors = [
            a.get("author", {}).get("display_name", "").strip()
            for a in (w.get("authorships") or [])
            if a.get("author", {}).get("display_name")
        ]

        lines = ["TY  - JOUR"]
        for au in authors[:12]:
            lines.append(f"AU  - {au}")
        if title:
            lines.append(f"TI  - {title}")
        if year:
            lines.append(f"PY  - {year}")
        if venue:
            lines.append(f"JO  - {venue}")
        if doi:
            lines.append(f"DO  - {doi}")
        if abstract:
            lines.append(f"AB  - {abstract}")
        lines.append("ER  -")
        ris_blocks.append("\n".join(lines))

    OUT_FILE.write_text("\n\n".join(ris_blocks) + "\n", encoding="utf-8")
    print(f"Saved {len(ris_blocks)} interdisciplinary papers to {OUT_FILE}")


if __name__ == "__main__":
    main()
