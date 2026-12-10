import csv
import io
import json
import re
import uuid
from pathlib import Path
from .database import ProjectDatabase


class LibraryIO:
    """Standard bibliography importer/exporter supporting .bib, .ris, .csl.json, and .csv."""

    @staticmethod
    def _normalize_doi(raw_doi: str) -> str:
        if not raw_doi or raw_doi == "-":
            return ""
        cleaned = str(raw_doi).strip()
        cleaned = re.sub(r"^https?://(dx\.)?doi\.org/", "", cleaned, flags=re.IGNORECASE)
        return cleaned.strip()

    @staticmethod
    def _generate_cite_key(authors: str, year: str, title: str) -> str:
        first_author = "Anon"
        if authors:
            lead = re.split(r"[;,&]", authors)[0].strip()
            surname = lead.split(",")[0].strip().split()[-1] if lead else "Anon"
            first_author = re.sub(r"[^a-zA-Z0-9]", "", surname) or "Anon"
        clean_year = re.sub(r"[^0-9]", "", str(year))[:4] or "ND"
        first_word = ""
        if title:
            words = [w for w in re.findall(r"[a-zA-Z0-9]+", title) if len(w) > 3]
            first_word = words[0].capitalize() if words else ""
        return f"{first_author}{clean_year}{first_word}"

    @staticmethod
    def _make_record_id(doi: str, cite_key: str, title: str) -> str:
        norm_doi = LibraryIO._normalize_doi(doi).lower()
        if norm_doi:
            return f"doi:{norm_doi}"
        seed = f"{cite_key}:{title.lower().strip()}"
        return f"src:{uuid.uuid5(uuid.NAMESPACE_DNS, seed).hex[:12]}"

    # =========================================================================
    # IMPORTERS
    # =========================================================================

    @classmethod
    def import_file(cls, file_path: str | Path, db: ProjectDatabase) -> int:
        path = Path(file_path)
        suffix = path.suffix.lower()
        raw_text = path.read_text(encoding="utf-8-sig", errors="replace")

        if suffix == ".bib":
            records = cls.parse_bibtex(raw_text)
        elif suffix == ".ris":
            records = cls.parse_ris(raw_text)
        elif suffix == ".json":
            records = cls.parse_csl_json(raw_text)
        elif suffix == ".csv":
            records = cls.parse_csv(raw_text)
        else:
            raise ValueError(f"Unsupported bibliography format: {suffix}")

        count = 0
        for rec in records:
            doi = cls._normalize_doi(rec.get("doi", ""))
            title = rec.get("title", "").strip() or "Untitled"
            authors = rec.get("authors", "").strip() or "Unknown"
            year = re.sub(r"[^0-9]", "", str(rec.get("year", "")))[:4]
            cite_key = rec.get("cite_key") or cls._generate_cite_key(authors, year, title)
            rec_id = cls._make_record_id(doi, cite_key, title)

            db.upsert_source({
                "id": rec_id,
                "cite_key": cite_key,
                "title": title,
                "authors": authors,
                "year": year,
                "doi": doi,
                "abstract": rec.get("abstract", "").strip(),
                "notes": rec.get("notes", "").strip(),
                "quotes": rec.get("quotes", "").strip(),
                "citation_count": int(rec.get("citation_count") or 0),
                "raw_bibtex_or_ris": rec.get("raw", ""),
            })

            for tag in rec.get("tags", []):
                clean_tag = tag.strip()
                if clean_tag and not clean_tag.startswith("#Row"):
                    if not clean_tag.startswith("#"):
                        clean_tag = f"#{clean_tag}"
                    db.set_source_tag(rec_id, clean_tag, origin="imported", is_active=True)

            count += 1

        # Second pass: restore directed citation edges & stances from CSV columns if present
        key_to_id = {}
        for row in db.conn.execute("SELECT id, cite_key FROM sources").fetchall():
            if row["cite_key"]:
                key_to_id[row["cite_key"].strip()] = row["id"]
            key_to_id[row["id"]] = row["id"]

        for rec in records:
            doi = cls._normalize_doi(rec.get("doi", ""))
            title = rec.get("title", "").strip() or "Untitled"
            authors = rec.get("authors", "").strip() or "Unknown"
            year = re.sub(r"[^0-9]", "", str(rec.get("year", "")))[:4]
            cite_key = rec.get("cite_key") or cls._generate_cite_key(authors, year, title)
            src_id = key_to_id.get(cite_key) or cls._make_record_id(doi, cite_key, title)

            stance_map: dict[str, tuple[str, str]] = {}
            raw_stances = (rec.get("citation_stances") or "").strip()
            if raw_stances:
                for chunk in raw_stances.split(" | "):
                    m = re.match(r"^([^\s\[]+)\s*\[([a-zA-Z]+)\](?::\s*(.*))?$", chunk.strip())
                    if m:
                        stance_map[m.group(1).strip()] = (m.group(2).lower(), (m.group(3) or "").strip())

            for target_key in rec.get("cites", []):
                dst_id = key_to_id.get(target_key)
                if dst_id and dst_id != src_id:
                    st, rat = stance_map.get(target_key, ("neutral", ""))
                    db.upsert_edge(src_id, dst_id, is_directed_citation=True, citation_stance=st, rationale=rat)

            for citing_key in rec.get("cited_by", []):
                c_id = key_to_id.get(citing_key)
                if c_id and c_id != src_id:
                    db.upsert_edge(c_id, src_id, is_directed_citation=True, citation_stance="neutral")

        return count

    @classmethod
    def parse_bibtex(cls, text: str) -> list[dict]:
        records = []
        entries = re.split(r"\n(?=@[a-zA-Z]+\s*\{)", text.strip())
        for entry in entries:
            entry = entry.strip()
            if not entry.startswith("@"):
                continue
            header_match = re.match(r"^@[a-zA-Z]+\s*\{\s*([^,]+)\s*,", entry)
            cite_key = header_match.group(1).strip() if header_match else ""

            fields = {}
            for match in re.finditer(r"([a-zA-Z0-9_-]+)\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\"[^\"]*\"|[^,\n]+)", entry):
                k = match.group(1).lower().strip()
                v = match.group(2).strip()
                if (v.startswith("{") and v.endswith("}")) or (v.startswith('"') and v.endswith('"')):
                    v = v[1:-1]
                v = re.sub(r"\s+", " ", v).strip()
                fields[k] = v

            raw_authors = fields.get("author", "")
            authors = "; ".join([a.strip() for a in re.split(r"\s+and\s+", raw_authors, flags=re.IGNORECASE) if a.strip()])
            raw_kw = fields.get("keywords", "") or fields.get("tags", "")
            tags = [t.strip() for t in re.split(r"[;,]", raw_kw) if t.strip()]

            records.append({
                "cite_key": cite_key,
                "title": fields.get("title", ""),
                "authors": authors,
                "year": fields.get("year", ""),
                "doi": fields.get("doi", ""),
                "abstract": fields.get("abstract", ""),
                "notes": fields.get("note", "") or fields.get("annote", ""),
                "tags": tags,
                "raw": entry,
            })
        return records

    @classmethod
    def parse_ris(cls, text: str) -> list[dict]:
        records = []
        current = {"authors": [], "tags": [], "notes": [], "raw_lines": []}

        def flush():
            if current["raw_lines"]:
                records.append({
                    "cite_key": current.get("id", ""),
                    "title": current.get("title", ""),
                    "authors": "; ".join(current["authors"]),
                    "year": current.get("year", ""),
                    "doi": current.get("doi", ""),
                    "abstract": current.get("abstract", ""),
                    "notes": "\n".join(current["notes"]),
                    "tags": current["tags"],
                    "raw": "\n".join(current["raw_lines"]),
                })

        for line in text.splitlines():
            line_stripped = line.rstrip()
            m = re.match(r"^([A-Z0-9]{2})\s{2}-\s?(.*)$", line_stripped)
            if not m:
                if current["raw_lines"]:
                    current["raw_lines"].append(line_stripped)
                continue

            tag, val = m.group(1), m.group(2).strip()
            current["raw_lines"].append(line_stripped)

            if tag == "TY":
                if len(current["raw_lines"]) > 1:
                    current["raw_lines"].pop()
                    flush()
                    current = {"authors": [], "tags": [], "notes": [], "raw_lines": [line_stripped]}
            elif tag == "ER":
                flush()
                current = {"authors": [], "tags": [], "notes": [], "raw_lines": []}
            elif tag in ("TI", "T1"):
                current["title"] = val
            elif tag in ("AU", "A1"):
                current["authors"].append(val)
            elif tag in ("PY", "Y1", "DA"):
                if not current.get("year"):
                    current["year"] = val
            elif tag == "DO":
                current["doi"] = val
            elif tag in ("AB", "N2"):
                current["abstract"] = (current.get("abstract", "") + " " + val).strip()
            elif tag == "N1":
                current["notes"].append(val)
            elif tag == "KW":
                current["tags"].append(val)
            elif tag == "ID":
                current["id"] = val

        flush()
        return records

    @classmethod
    def parse_csl_json(cls, text: str) -> list[dict]:
        items = json.loads(text)
        if isinstance(items, dict):
            items = items.get("items", [items])

        records = []
        for item in items:
            author_objs = item.get("author", [])
            authors = []
            for a in author_objs:
                if "family" in a:
                    given = a.get("given", "")
                    authors.append(f"{a['family']}, {given}".strip(", "))
                elif "literal" in a:
                    authors.append(a["literal"])

            issued = item.get("issued", {}).get("date-parts", [[""]])
            year = str(issued[0][0]) if issued and issued[0] else ""
            kw = item.get("keyword", "")
            tags = [t.strip() for t in re.split(r"[;,]", kw) if t.strip()] if isinstance(kw, str) else list(kw or [])

            records.append({
                "cite_key": item.get("id", ""),
                "title": item.get("title", ""),
                "authors": "; ".join(authors),
                "year": year,
                "doi": item.get("DOI", ""),
                "abstract": item.get("abstract", ""),
                "notes": item.get("note", ""),
                "tags": tags,
                "raw": json.dumps(item),
            })
        return records

    @classmethod
    def parse_csv(cls, text: str) -> list[dict]:
        clean_text = text.lstrip("\ufeff")
        reader = csv.DictReader(io.StringIO(clean_text))
        records = []
        for row in reader:
            norm = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}
            raw_tags = norm.get("ontology_tags") or norm.get("tags") or norm.get("manual tags") or norm.get("keywords") or ""
            tags = [t.strip() for t in re.split(r"[;,]", raw_tags) if t.strip()]
            raw_cits = norm.get("citation_count") or norm.get("cited by") or norm.get("times cited") or "0"
            try:
                cit_count = int(re.sub(r"[^0-9]", "", raw_cits) or 0)
            except Exception:
                cit_count = 0

            records.append({
                "cite_key": norm.get("cite_key") or norm.get("key") or "",
                "title": norm.get("title") or norm.get("article title") or norm.get("document title") or "",
                "authors": norm.get("author(s)") or norm.get("authors") or norm.get("author") or "",
                "year": norm.get("date") or norm.get("year") or norm.get("publication year") or "",
                "doi": norm.get("doi") or "",
                "abstract": norm.get("abstract") or norm.get("abstract note") or norm.get("summary") or "",
                "notes": norm.get("notes") or norm.get("curation notes") or "",
                "quotes": norm.get("quotes") or "",
                "citation_count": cit_count,
                "cites": [c.strip() for c in re.split(r"[;,]", norm.get("cites") or "") if c.strip()],
                "cited_by": [c.strip() for c in re.split(r"[;,]", norm.get("cited_by") or "") if c.strip()],
                "citation_stances": norm.get("citation_stances") or "",
                "tags": tags,
            })
        return records

    # =========================================================================
    # EXPORTERS (Returns UTF-8 bytes for modular zip/folder output)
    # =========================================================================

    @classmethod
    def export_library(cls, db: ProjectDatabase, fmt: str = "ris") -> tuple[bytes, str]:
        fmt = fmt.lower().lstrip(".")
        sources = db.conn.execute("SELECT * FROM sources ORDER BY year ASC, title ASC").fetchall()
        nlp_rows = {
            r["source_id"]: r["generated_summary"]
            for r in db.conn.execute("SELECT source_id, generated_summary FROM source_nlp").fetchall()
        }
        tag_rows = db.conn.execute("SELECT source_id, tag FROM source_tags WHERE is_active = 1").fetchall()
        tags_map: dict[str, list[str]] = {}
        for tr in tag_rows:
            tags_map.setdefault(tr["source_id"], []).append(tr["tag"])

        enriched_rows = []
        for s in sources:
            sid = s["id"]
            enriched_rows.append({
                "id": sid,
                "cite_key": s["cite_key"] or sid,
                "title": s["title"],
                "authors": s["authors"] or "",
                "year": s["year"] or "",
                "doi": s["doi"] or "",
                "abstract": s["abstract"] or nlp_rows.get(sid) or "",
                "notes": s["notes"] or "",
                "quotes": s["quotes"] or "",
                "tags": tags_map.get(sid, []),
            })

        if fmt == "ris":
            return cls._to_ris(enriched_rows).encode("utf-8"), "library.ris"
        elif fmt == "bib":
            return cls._to_bibtex(enriched_rows).encode("utf-8"), "library.bib"
        elif fmt in ("json", "csl.json"):
            return cls._to_csl_json(enriched_rows).encode("utf-8"), "library.csl.json"
        elif fmt == "csv":
            return cls._to_csv(enriched_rows).encode("utf-8"), "library.csv"
        else:
            raise ValueError(f"Unsupported export format: {fmt}")

    @staticmethod
    def _to_ris(rows: list[dict]) -> str:
        blocks = []
        for r in rows:
            lines = ["TY  - JOUR", f"ID  - {r['cite_key']}", f"TI  - {r['title']}"]
            for au in [a.strip() for a in r["authors"].split(";") if a.strip()]:
                lines.append(f"AU  - {au}")
            if r["year"]:
                lines.append(f"PY  - {r['year']}")
            if r["doi"]:
                lines.append(f"DO  - {r['doi']}")
            if r["abstract"]:
                lines.append(f"AB  - {r['abstract']}")
            if r["notes"]:
                lines.append(f"N1  - {r['notes']}")
            for kw in r["tags"]:
                lines.append(f"KW  - {kw}")
            lines.append("ER  - ")
            blocks.append("\n".join(lines))
        return "\n\n".join(blocks)

    @staticmethod
    def _to_bibtex(rows: list[dict]) -> str:
        blocks = []
        for r in rows:
            bib_authors = " and ".join([a.strip() for a in r["authors"].split(";") if a.strip()])
            kw_str = "; ".join(r["tags"])
            entry = [
                f"@article{{{r['cite_key']},",
                f"  title = {{{r['title']}}},",
                f"  author = {{{bib_authors}}},",
            ]
            if r["year"]:
                entry.append(f"  year = {{{r['year']}}},")
            if r["doi"]:
                entry.append(f"  doi = {{{r['doi']}}},")
            if r["abstract"]:
                entry.append(f"  abstract = {{{r['abstract']}}},")
            if r["notes"]:
                entry.append(f"  note = {{{r['notes']}}},")
            if kw_str:
                entry.append(f"  keywords = {{{kw_str}}},")
            entry.append("}")
            blocks.append("\n".join(entry))
        return "\n\n".join(blocks)

    @staticmethod
    def _to_csl_json(rows: list[dict]) -> str:
        csl_items = []
        for r in rows:
            authors = []
            for au in [a.strip() for a in r["authors"].split(";") if a.strip()]:
                if "," in au:
                    fam, giv = [p.strip() for p in au.split(",", 1)]
                    authors.append({"family": fam, "given": giv})
                else:
                    authors.append({"literal": au})
            item = {
                "id": r["cite_key"],
                "type": "article-journal",
                "title": r["title"],
                "author": authors,
                "DOI": r["doi"],
                "abstract": r["abstract"],
                "note": r["notes"],
                "keyword": "; ".join(r["tags"]),
            }
            if r["year"].isdigit():
                item["issued"] = {"date-parts": [[int(r["year"])]]}
            csl_items.append(item)
        return json.dumps(csl_items, indent=2)

    @staticmethod
    def _to_csv(rows: list[dict]) -> str:
        buf = io.StringIO()
        fieldnames = ["cite_key", "Title", "Author(s)", "Date", "DOI", "Abstract", "Notes", "Quotes", "Tags"]
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        for r in rows:
            writer.writerow({
                "cite_key": r["cite_key"],
                "Title": r["title"],
                "Author(s)": r["authors"],
                "Date": r["year"],
                "DOI": r["doi"],
                "Abstract": r["abstract"],
                "Notes": r["notes"],
                "Quotes": r["quotes"],
                "Tags": "; ".join(r["tags"]),
            })
        return buf.getvalue()



