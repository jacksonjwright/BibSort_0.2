import json
import urllib.request
from pathlib import Path

OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "taxonomies" / "openalex_taxonomy.json"
API_BASE = "https://api." + "openalex.org" + "/subfields?per-page=200"


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "BibSortV2-TaxonomyBuilder/1.0 (mailto:research@local.app)"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    print("Fetching OpenAlex subfields (all 252 subfields across 26 fields & 4 domains)...")
    page1 = fetch_json(API_BASE + "&page=1")
    results = list(page1.get("results", []))

    total = page1.get("meta", {}).get("count", len(results))
    if total > len(results):
        page2 = fetch_json(API_BASE + "&page=2")
        results.extend(page2.get("results", []))

    taxonomy = []
    for sf in results:
        name = (sf.get("display_name") or "").strip()
        field_name = (sf.get("field", {}).get("display_name") or "").strip()
        domain_name = (sf.get("domain", {}).get("display_name") or "").strip()
        desc = (sf.get("description") or "").strip()
        topics = [t.get("display_name", "") for t in (sf.get("topics") or [])[:12]]
        siblings = [s.get("display_name", "") for s in (sf.get("siblings") or [])[:6]]
        taxonomy.append({
            "subfield": name,
            "field": field_name,
            "domain": domain_name,
            "description": desc,
            "topics": topics,
            "siblings": siblings,
        })

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(taxonomy, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {len(taxonomy)} OpenAlex subfields to {OUT_PATH}")


if __name__ == "__main__":
    main()

