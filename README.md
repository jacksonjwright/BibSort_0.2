# BibSort v2 (Public Beta)

An interactive, local-first literature mapping and ontology workbench for exploring scholarly bibliographies (`.ris`, `.bib`, `.csv`, and `.pdf`).

## Key Features
- **Multi-Ontology Offline Classification:** Automatically organizes papers into a 3-tier hierarchy (`#Domain`, `#Subject`, `#Topic`, `#Method`, `#Type`) using pre-loaded **OpenAlex (~4,500 topics & 252 subfields)**, domain-gated **NLM MeSH (~27,000 descriptors)**, **ACM CCS**, **APA Thesaurus / PsycINFO**, **OBI/STATO** statistical & experimental methods, and **FaBiO/PRISMA** artifact types—zero API key required.
- **Optional GenAI & Online Enrichment:** Connect Gemini, OpenAI, or local Ollama for deep 4-axis synthesis and single-call ontology consistency auditing, plus one-click Crossref / Semantic Scholar / OpenAlex citation hydration.
- **High-Clarity Network Canvas:** Interactive force-directed graph with opaque background-to-hue edge scaling, direct citation filtering, focus-only author nameplates, customizable color themes, and an optional 1-bit retro screen dither mode.
- **Portable `.bibsort` Project Bundles:** Self-contained SQLite + PDF workspace bundles with undo/redo snapshot history and multi-format export.

## Quick Start

1. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

2. **Launch the server:**
   ```bash
   python app.py
   ```

3. **Open in your browser:**
   Navigate to `http://127.0.0.1:8000`, click **`[NEW]`**, and import the included **`demo_interdisciplinary.ris`** sample library (or your own `.ris` / `.bib` / `.csv` file).

## Updating Local Ontologies (Optional)
Pre-built OpenAlex and NLM MeSH JSON indexes are included in `core/`. To refresh them directly from upstream APIs:
```bash
python scripts/fetch_openalex_taxonomy.py
python scripts/fetch_openalex_topics.py
python scripts/fetch_mesh_descriptors.py
```
