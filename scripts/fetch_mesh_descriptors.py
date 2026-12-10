import json
import urllib.request
from pathlib import Path

OUT_PATH = Path(__file__).resolve().parent.parent / "data" / "taxonomies" / "mesh_descriptors.json"

CANDIDATE_URLS = [
    "https://nlmpubs." + "nlm.nih.gov" + "/projects/mesh/MESH_FILES/asciimesh/d2026.bin",
    "https://nlmpubs." + "nlm.nih.gov" + "/projects/mesh/2026/asciimesh/d2026.bin",
    "https://nlmpubs." + "nlm.nih.gov" + "/projects/mesh/2025/asciimesh/d2025.bin",
    "https://nlmpubs." + "nlm.nih.gov" + "/projects/mesh/2024/asciimesh/d2024.bin",
]

TREE_BRANCH_NAMES = {
    "A": "Anatomy",
    "B": "Organisms",
    "C": "Diseases",
    "D": "Chemicals_and_Drugs",
    "E": "Analytical_Diagnostic_and_Therapeutic_Techniques",
    "F": "Psychiatry_and_Psychology",
    "G": "Phenomena_and_Processes",
    "H": "Disciplines_and_Occupations",
    "I": "Anthropology_Education_Sociology",
    "J": "Technology_Industry_Agriculture",
    "N": "Health_Care",
}


def download_mesh_ascii() -> str:
    for url in CANDIDATE_URLS:
        try:
            print(f"Trying {url} ...")
            req = urllib.request.Request(url, headers={"User-Agent": "BibSortV2-MeSHBuilder/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                if "*NEWRECORD" in raw:
                    print("Downloaded official NLM MeSH descriptor file!")
                    return raw
        except Exception as exc:
            print(f"  Skipped ({exc})")
    raise RuntimeError("Could not download NLM ASCII MeSH file from candidate URLs.")


def parse_mesh_ascii(raw_text: str) -> list[dict]:
    records = []
    term = ""
    trees: list[str] = []
    note = ""
    entries: list[str] = []

    def flush():
        if not term or not trees:
            return
        primary_tree = trees[0]
        branch_code = primary_tree[0].upper()
        if branch_code not in TREE_BRANCH_NAMES:
            return
        records.append({
            "term": term,
            "tree": primary_tree,
            "branch": TREE_BRANCH_NAMES[branch_code],
            "synonyms": entries[:6],
            "description": note[:260],
        })

    for line in raw_text.splitlines():
        if line == "*NEWRECORD":
            flush()
            term = ""
            trees = []
            note = ""
            entries = []
        elif line.startswith("MH = "):
            term = line[5:].strip()
        elif line.startswith("MN = "):
            trees.append(line[5:].strip())
        elif line.startswith("MS = "):
            note = line[5:].strip()
        elif line.startswith("ENTRY = ") or line.startswith("PRINT ENTRY = "):
            syn = line.split("=", 1)[1].split("|")[0].strip()
            if syn and syn != term:
                entries.append(syn)

    flush()
    return records


def main():
    raw = download_mesh_ascii()
    records = parse_mesh_ascii(raw)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(records, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Done! Saved {len(records)} official NLM MeSH descriptors (with synonyms) to {OUT_PATH}")


if __name__ == "__main__":
    main()

