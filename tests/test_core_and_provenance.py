import json
import sqlite3
from pathlib import Path
from core.database import ProjectDatabase
from core.schema import init_and_migrate
from services.graph_builder import GraphBuilderService
from services.nlp.claim_provenance import ClaimProvenanceService


def test_schema_and_claims_persistence(tmp_path: Path):
    db = ProjectDatabase(tmp_path / "test.db")
    db.upsert_source({
        "id": "doi:10.1000/test1",
        "cite_key": "Smith2024",
        "title": "Alpha-Synuclein Progression Trial",
        "authors": "Smith, Jane",
        "year": "2024",
        "doi": "10.1000/test1",
        "abstract": "We studied patients with iRBD (n = 18) and PAF (n = 28). Treatment reduced progression by 34.5% (p = 0.004).",
        "quotes": "reduced progression by 34.5%",
    })

    src = dict(db.conn.execute("SELECT * FROM sources WHERE id = ?", ("doi:10.1000/test1",)).fetchone())
    claims = ClaimProvenanceService.extract_claims_from_source(src)
    assert len(claims) >= 1
    assert claims[0]["metric_value"] in ("34.5%", "0.004")

    samples = ClaimProvenanceService.extract_cohort_samples(src)
    assert {"group": "iRBD", "n": "18"} in samples
    assert {"group": "PAF", "n": "28"} in samples

    db.replace_source_claims("doi:10.1000/test1", claims)
    stored = db.get_source_claims("doi:10.1000/test1")
    assert len(stored) == len(claims)

    manifest = ClaimProvenanceService.export_strata_manifest(db, "doi:10.1000/test1")
    assert manifest["schema"] == "bibsort-provenance-v1"
    assert len(manifest["claims"]) == len(claims)


def test_workflow_parser_makefile_and_snakemake():
    mk = "results/fig1.pdf: scripts/plot.py data/cohort.csv\n\tpython scripts/plot.py\n"
    steps_mk = ClaimProvenanceService.parse_workflow_file(mk, "Makefile")
    assert len(steps_mk) == 1
    assert steps_mk[0]["step"] == "results/fig1.pdf"
    assert "scripts/plot.py" in steps_mk[0]["inputs"]

    smk = 'rule fit_model:\n    input: "data/cohort.csv"\n    output: "results/model.rds"\n'
    steps_smk = ClaimProvenanceService.parse_workflow_file(smk, "Snakefile")
    assert len(steps_smk) == 1
    assert steps_smk[0]["step"] == "fit_model"
    assert steps_smk[0]["outputs"] == ["results/model.rds"]


def test_graph_builder_payload(tmp_path: Path):
    db = ProjectDatabase(tmp_path / "graph.db")
    db.upsert_source({
        "id": "src_a",
        "cite_key": "Doe2023",
        "title": "Neuroimaging Biomarkers",
        "authors": "Doe, John",
        "year": "2023",
        "abstract": "Diagnostic accuracy reached 88.2% (p = 0.001).",
    })
    db.replace_source_claims("src_a", [{"claim_text": "Diagnostic accuracy reached 88.2%", "metric_label": "accuracy", "metric_value": "88.2%"}])
    payload = GraphBuilderService.build_graph_payload(db)
    assert len(payload["nodes"]) == 1
    assert "#Meta:Provenance:Catalogued_Claims" in payload["metadata"]["src_a"]["tags"]


