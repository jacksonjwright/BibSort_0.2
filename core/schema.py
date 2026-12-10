import sqlite3

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS project_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    cite_key TEXT,
    title TEXT NOT NULL,
    authors TEXT,
    year TEXT,
    doi TEXT,
    abstract TEXT,
    notes TEXT,
    quotes TEXT,
    pdf_filename TEXT,
    citation_count INTEGER DEFAULT 0,
    raw_bibtex_or_ris TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_nlp (
    source_id TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
    generated_summary TEXT,
    auto_tags_json TEXT,
    extracted_concepts_json TEXT,
    embedding_blob BLOB,
    nlp_model_used TEXT,
    processed_at TEXT
);

CREATE TABLE IF NOT EXISTS source_tags (
    source_id TEXT REFERENCES sources(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    origin TEXT DEFAULT 'manual',
    is_active INTEGER DEFAULT 1,
    PRIMARY KEY (source_id, tag)
);

CREATE TABLE IF NOT EXISTS edges (
    source_from TEXT REFERENCES sources(id) ON DELETE CASCADE,
    source_to TEXT REFERENCES sources(id) ON DELETE CASCADE,
    is_directed_citation INTEGER DEFAULT 0,
    citation_stance TEXT DEFAULT 'neutral',
    nlp_stance TEXT DEFAULT 'neutral',
    manual_stance TEXT DEFAULT 'none',
    stance_rationale TEXT,
    PRIMARY KEY (source_from, source_to)
);

CREATE TABLE IF NOT EXISTS ontology_palette (
    domain_tag TEXT PRIMARY KEY,
    color_hex TEXT NOT NULL,
    source_type TEXT DEFAULT 'dynamic'
);

CREATE TABLE IF NOT EXISTS source_claims (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    claim_text TEXT NOT NULL,
    metric_label TEXT DEFAULT '',
    metric_value TEXT DEFAULT '',
    evidence_quote TEXT DEFAULT '',
    workflow_step TEXT DEFAULT '',
    verification_status TEXT DEFAULT 'unverified',
    strata_ref TEXT DEFAULT '',
    created_at TEXT NOT NULL
);
"""


def _ensure_columns(conn: sqlite3.Connection, table: str, expected: dict[str, str]):
    existing = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    for col, col_def in expected.items():
        if col not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {col_def}")


def init_and_migrate(conn: sqlite3.Connection):
    with conn:
        conn.executescript(SCHEMA_SQL)

        _ensure_columns(conn, "sources", {
            "cite_key": "TEXT",
            "authors": "TEXT",
            "year": "TEXT",
            "doi": "TEXT",
            "abstract": "TEXT",
            "notes": "TEXT",
            "quotes": "TEXT",
            "pdf_filename": "TEXT",
            "citation_count": "INTEGER DEFAULT 0",
            "raw_bibtex_or_ris": "TEXT",
            "strata_manifest_json": "TEXT",
        })

        _ensure_columns(conn, "source_nlp", {
            "generated_summary": "TEXT",
            "auto_tags_json": "TEXT",
            "extracted_concepts_json": "TEXT",
            "embedding_blob": "BLOB",
            "nlp_model_used": "TEXT",
            "processed_at": "TEXT",
        })

