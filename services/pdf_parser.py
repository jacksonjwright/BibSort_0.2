import re
from pathlib import Path

try:
    import pymupdf
except ImportError:
    pymupdf = None

try:
    from pypdf import PdfReader
except ImportError:
    PdfReader = None


class PDFParser:
    """Extracts text, dedicated abstract, metadata, and reference candidates from local PDFs."""

    DOI_PATTERN = re.compile(r"\b10\.\d{4,9}/[-._;()/:A-Za-z0-9]+\b")
    REF_HEADER_PATTERN = re.compile(
        r"\n\s*(References|Bibliography|Works Cited|Literature Cited)\s*\n",
        re.IGNORECASE,
    )
    ABSTRACT_PATTERN = re.compile(
        r"(?:^|\n)\s*Abstract[:.\s]*\n?(.*?)(?=\n\s*(?:Introduction|Background|Keywords|Key\s*words|1\.?\s+Introduction|Methods)\b)",
        re.IGNORECASE | re.DOTALL,
    )

    @classmethod
    def extract_document(cls, pdf_path: str | Path, max_pages: int = 40) -> dict:
        path = Path(pdf_path)
        if not path.exists():
            raise FileNotFoundError(f"PDF not found: {path}")

        pages_text = []
        title = ""
        authors = ""

        if pymupdf is not None:
            doc = pymupdf.open(str(path))
            for idx in range(min(len(doc), max_pages)):
                pages_text.append(doc[idx].get_text("text"))
            meta = doc.metadata or {}
            title = (meta.get("title") or "").strip()
            authors = (meta.get("author") or "").strip()
            doc.close()
        elif PdfReader is not None:
            reader = PdfReader(str(path))
            for page in reader.pages[:max_pages]:
                pages_text.append(page.extract_text() or "")
            meta = reader.metadata or {}
            title = str(meta.get("/Title") or "").strip()
            authors = str(meta.get("/Author") or "").strip()
        else:
            raise RuntimeError("No PDF library installed. Run: pip install pymupdf")

        full_text = "\n".join(pages_text)
        full_text = re.sub(r"-\n([a-z])", r"\1", full_text)
        full_text = re.sub(r"[ \t]+", " ", full_text)

        body_text, references_text = cls._split_references(full_text)
        extracted_abstract = cls._extract_abstract(body_text[:6000])
        detected_dois = list(dict.fromkeys(cls.DOI_PATTERN.findall(full_text)))

        return {
            "title": title,
            "authors": authors,
            "abstract": extracted_abstract,
            "body_text": body_text.strip(),
            "references_text": references_text.strip(),
            "primary_doi": detected_dois[0] if detected_dois else "",
            "referenced_dois": detected_dois[1:50],
            "page_count": len(pages_text),
        }

    @classmethod
    def _extract_abstract(cls, head_text: str) -> str:
        m = cls.ABSTRACT_PATTERN.search(head_text)
        if m:
            cleaned = re.sub(r"\s+", " ", m.group(1)).strip()
            if 80 <= len(cleaned) <= 3500:
                return cleaned
        return ""

    @classmethod
    def _split_references(cls, full_text: str) -> tuple[str, str]:
        matches = list(cls.REF_HEADER_PATTERN.finditer(full_text))
        if not matches:
            return full_text, ""
        last_match = matches[-1]
        return full_text[: last_match.start()], full_text[last_match.end() :]
