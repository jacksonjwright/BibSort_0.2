import json
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from datetime import datetime, timezone
from .schema import init_and_migrate


class ProjectDatabase:
    """Manages the portable project.db SQLite database inside a .bibsort bundle."""

    def __init__(self, db_path: str | Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.conn = sqlite3.connect(str(self.db_path), check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON;")
        self.conn.execute("PRAGMA journal_mode = WAL;")
        self.conn.execute("PRAGMA busy_timeout = 5000;")
        init_and_migrate(self.conn)

    @contextmanager
    def _tx(self):
        with self._lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield
                self.conn.execute("COMMIT")
            except Exception:
                if self.conn.in_transaction:
                    self.conn.execute("ROLLBACK")
                raise

    def get_setting(self, key: str, default=None):
        with self._lock:
            row = self.conn.execute("SELECT value_json FROM project_settings WHERE key = ?", (key,)).fetchone()
            return json.loads(row["value_json"]) if row else default

    def set_setting(self, key: str, value):
        with self._tx():
            self.conn.execute(
                """
                INSERT INTO project_settings (key, value_json)
                VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
                """,
                (key, json.dumps(value)),
            )

    def get_all_settings(self) -> dict:
        with self._lock:
            rows = self.conn.execute("SELECT key, value_json FROM project_settings").fetchall()
            return {r["key"]: json.loads(r["value_json"]) for r in rows}

    def upsert_source(self, record: dict):
        now = datetime.now(timezone.utc).isoformat()
        with self._tx():
            self.conn.execute(
                """
                INSERT INTO sources (
                    id, cite_key, title, authors, year, doi, abstract,
                    notes, quotes, pdf_filename, citation_count, raw_bibtex_or_ris, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    cite_key = CASE WHEN excluded.cite_key != '' THEN excluded.cite_key ELSE sources.cite_key END,
                    title = CASE WHEN excluded.title != '' THEN excluded.title ELSE sources.title END,
                    authors = CASE WHEN excluded.authors != '' AND excluded.authors != 'Unknown' THEN excluded.authors ELSE sources.authors END,
                    year = CASE WHEN excluded.year != '' THEN excluded.year ELSE sources.year END,
                    doi = CASE WHEN excluded.doi != '' THEN excluded.doi ELSE sources.doi END,
                    abstract = CASE WHEN excluded.abstract IS NOT NULL AND excluded.abstract != '' THEN excluded.abstract ELSE sources.abstract END,
                    notes = CASE WHEN excluded.notes IS NOT NULL AND excluded.notes != '' THEN excluded.notes ELSE sources.notes END,
                    quotes = CASE WHEN excluded.quotes IS NOT NULL AND excluded.quotes != '' THEN excluded.quotes ELSE sources.quotes END,
                    pdf_filename = COALESCE(excluded.pdf_filename, sources.pdf_filename),
                    citation_count = MAX(COALESCE(excluded.citation_count, 0), COALESCE(sources.citation_count, 0)),
                    raw_bibtex_or_ris = CASE WHEN excluded.raw_bibtex_or_ris != '' THEN excluded.raw_bibtex_or_ris ELSE sources.raw_bibtex_or_ris END
                """,
                (
                    record["id"],
                    record.get("cite_key") or "",
                    record.get("title") or "Untitled",
                    record.get("authors") or "Unknown",
                    str(record.get("year") or ""),
                    record.get("doi") or "",
                    record.get("abstract") or "",
                    record.get("notes") or "",
                    record.get("quotes") or "",
                    record.get("pdf_filename"),
                    int(record.get("citation_count") or 0),
                    record.get("raw_bibtex_or_ris") or "",
                    now,
                ),
            )

    def save_nlp_output(
        self,
        source_id: str,
        summary: str,
        auto_tags: list[str],
        concepts: list[str],
        embedding_bytes: bytes | None,
        model_used: str = "llm_bridge",
        quotes: str | None = None,
    ):
        now = datetime.now(timezone.utc).isoformat()
        with self._tx():
            self.conn.execute(
                """
                INSERT INTO source_nlp (
                    source_id, generated_summary, auto_tags_json,
                    extracted_concepts_json, embedding_blob, nlp_model_used, processed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(source_id) DO UPDATE SET
                    generated_summary = CASE WHEN excluded.generated_summary != '' THEN excluded.generated_summary ELSE source_nlp.generated_summary END,
                    auto_tags_json = excluded.auto_tags_json,
                    extracted_concepts_json = excluded.extracted_concepts_json,
                    embedding_blob = COALESCE(excluded.embedding_blob, source_nlp.embedding_blob),
                    nlp_model_used = excluded.nlp_model_used,
                    processed_at = excluded.processed_at
                """,
                (source_id, summary, json.dumps(auto_tags), json.dumps(concepts), embedding_bytes, model_used, now),
            )

    def set_source_tag(self, source_id: str, tag: str, origin: str = "manual", is_active: bool = True):
        clean_tag = tag.strip()
        if not clean_tag.startswith("#"):
            clean_tag = f"#{clean_tag}"
        with self._tx():
            self.conn.execute(
                """
                INSERT INTO source_tags (source_id, tag, origin, is_active)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(source_id, tag) DO UPDATE SET
                    is_active = excluded.is_active,
                    origin = CASE WHEN excluded.origin = 'manual' THEN 'manual' ELSE source_tags.origin END
                """,
                (source_id, clean_tag, origin, 1 if is_active else 0),
            )

    def upsert_edge(
        self,
        source_from: str,
        source_to: str,
        is_directed_citation: bool | None = None,
        citation_stance: str | None = None,
        nlp_stance: str | None = None,
        manual_stance: str | None = None,
        rationale: str | None = None,
    ):
        with self._tx():
            self.conn.execute(
                """
                INSERT INTO edges (
                    source_from, source_to, is_directed_citation,
                    citation_stance, nlp_stance, manual_stance, stance_rationale
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(source_from, source_to) DO UPDATE SET
                    is_directed_citation = COALESCE(excluded.is_directed_citation, edges.is_directed_citation),
                    citation_stance = COALESCE(excluded.citation_stance, edges.citation_stance),
                    nlp_stance = COALESCE(excluded.nlp_stance, edges.nlp_stance),
                    manual_stance = COALESCE(excluded.manual_stance, edges.manual_stance),
                    stance_rationale = COALESCE(excluded.stance_rationale, edges.stance_rationale)
                """,
                (
                    source_from,
                    source_to,
                    1 if is_directed_citation else 0,
                    citation_stance or "neutral",
                    nlp_stance or "neutral",
                    manual_stance or "none",
                    rationale or "",
                ),
            )

    def close(self):
        self.conn.close()



    def replace_source_claims(self, source_id: str, claims: list[dict], replace_origin: bool = True):
        now = datetime.now(timezone.utc).isoformat()
        with self._tx():
            if replace_origin:
                self.conn.execute("DELETE FROM source_claims WHERE source_id = ?", (source_id,))
            for idx, c in enumerate(claims):
                cid = c.get("id") or f"{source_id}::claim::{idx + 1}"
                self.conn.execute(
                    """
                    INSERT INTO source_claims (
                        id, source_id, claim_text, metric_label, metric_value,
                        evidence_quote, workflow_step, verification_status, strata_ref, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        claim_text = excluded.claim_text,
                        metric_label = excluded.metric_label,
                        metric_value = excluded.metric_value,
                        evidence_quote = excluded.evidence_quote,
                        workflow_step = excluded.workflow_step,
                        verification_status = excluded.verification_status,
                        strata_ref = excluded.strata_ref
                    """,
                    (
                        cid, source_id, c.get("claim_text", ""), c.get("metric_label", ""),
                        c.get("metric_value", ""), c.get("evidence_quote", ""), c.get("workflow_step", ""),
                        c.get("verification_status", "unverified"), c.get("strata_ref", ""), now,
                    ),
                )

    def get_source_claims(self, source_id: str) -> list[dict]:
        with self._lock:
            rows = self.conn.execute(
                "SELECT * FROM source_claims WHERE source_id = ? ORDER BY rowid ASC", (source_id,)
            ).fetchall()
            return [dict(r) for r in rows]

    def save_strata_manifest(self, source_id: str, manifest: dict):
        with self._tx():
            self.conn.execute(
                "UPDATE sources SET strata_manifest_json = ? WHERE id = ?", (json.dumps(manifest), source_id)
            )
