import json
import time
import urllib.request
from pathlib import Path

OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "taxonomies" / "openalex_topics.json"
API_BASE = "https://api." + "openalex.org" + "/topics?per-page=200"


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "BibSortV2-TopicBuilder/1.0 (mailto:research@local.app)"},
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    print("Fetching all OpenAlex Topics (~4,500 canonical topics across 252 subfields & 26 fields)...")
    page = 1
    total = None
    topics_out = []

    while True:
        data = fetch_json(f"{API_BASE}&page={page}")
        if total is None:
            total = data.get("meta", {}).get("count", 0)
            print(f"Total OpenAlex topics reported: {total}")

        batch = data.get("results", [])
        if not batch:
            break

        for item in batch:
            topics_out.append({
                "topic": (item.get("display_name") or "").strip(),
                "subfield": (item.get("subfield", {}).get("display_name") or "").strip(),
                "field": (item.get("field", {}).get("display_name") or "").strip(),
                "domain": (item.get("domain", {}).get("display_name") or "").strip(),
                "keywords": item.get("keywords") or [],
                "description": (item.get("description") or "").strip(),
            })

        print(f"  Page {page}: fetched {len(topics_out)} / {total} topics...")
        if len(topics_out) >= total:
            break

        page += 1
        time.sleep(0.12)

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(topics_out, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Done! Saved {len(topics_out)} OpenAlex topics to {OUT_PATH}")


if __name__ == "__main__":
    main()

