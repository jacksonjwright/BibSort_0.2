from fastapi import APIRouter
from pydantic import BaseModel

from core.library_io import LibraryIO
from core.session import (
    AddSuggestedWorkRequest,
    StanceMutationRequest,
    TagMutationRequest,
    require_active_db,
)
from services.enrichment import OnlineEnrichmentService
from services.graph_builder import GraphBuilderService
from services.nlp import get_nlp_provider
from services.ontology import DynamicOntologyService

router = APIRouter(prefix="/api")


class HideTagRequest(BaseModel):
    prefix: str
    hidden: bool


class AddAllSuggestedRequest(BaseModel):
    items: list[AddSuggestedWorkRequest]


def _ingest_and_tag_suggestions(db, items: list[AddSuggestedWorkRequest]) -> list[str]:
    settings = db.get_all_settings()
    provider_name = settings.get("nlp_provider", "llm_bridge")
    nlp = get_nlp_provider(provider_name, settings=settings)
    enricher = OnlineEnrichmentService(mailto=settings.get("contact_email", "bibsort-user@example.com"))

    added_records = []
    for req in items:
        hydrated = enricher.hydrate_metadata(
            doi=req.doi,
            title=req.title,
            authors=req.authors,
            year=req.year,
            abstract=req.abstract,
            citation_count=req.citation_count,
        )
        cite_key = LibraryIO._generate_cite_key(hydrated["authors"], hydrated["year"], hydrated["title"])
        rec_id = LibraryIO._make_record_id(hydrated["doi"], cite_key, hydrated["title"])
        db.upsert_source({
            "id": rec_id,
            "cite_key": cite_key,
            "title": hydrated["title"],
            "authors": hydrated["authors"],
            "year": hydrated["year"],
            "doi": hydrated["doi"],
            "abstract": hydrated["abstract"],
            "citation_count": hydrated["citation_count"],
        })
        added_records.append({
            "id": rec_id,
            "title": hydrated["title"],
            "year": hydrated["year"],
            "abstract": hydrated["abstract"],
        })

    # Induce 4-axis GenAI ontology tags for all newly added works
    induced_map: dict[str, list[str]] = {}
    if hasattr(nlp, "induce_corpus_ontology") and added_records:
        try:
            induced_map = nlp.induce_corpus_ontology(added_records)
        except Exception:
            pass

    for rec in added_records:
        sid = rec["id"]
        corpus = rec["abstract"] or rec["title"]
        digest = nlp.summarize_and_tag(rec["title"], corpus)
        emb = nlp.embed_texts([f"{rec['title']}. {corpus[:1500]}"])[0].tobytes()

        tags_to_save = induced_map.get(sid) or digest.get("tags") or []
        db.save_nlp_output(
            source_id=sid,
            summary=digest["summary"],
            auto_tags=tags_to_save,
            concepts=[],
            embedding_bytes=emb,
            model_used=provider_name,
            quotes=digest.get("quotes") or "",
        )

    mode = settings.get("ontology_mode", "hybrid")
    DynamicOntologyService.rebuild_ontology(db, mode=mode)
    return [r["id"] for r in added_records]


@router.post("/sources/add-suggested")
def add_suggested_work(req: AddSuggestedWorkRequest):
    _, db = require_active_db()
    ids = _ingest_and_tag_suggestions(db, [req])
    return {"status": "added", "source_id": ids[0], "graph": GraphBuilderService.build_graph_payload(db)}


@router.post("/sources/add-all-suggested")
def add_all_suggested_works(req: AddAllSuggestedRequest):
    _, db = require_active_db()
    ids = _ingest_and_tag_suggestions(db, req.items)
    return {"status": "added_all", "added_count": len(ids), "graph": GraphBuilderService.build_graph_payload(db)}


@router.post("/curate/tag")
def mutate_tag(req: TagMutationRequest):
    _, db = require_active_db()
    clean_tag = req.tag.strip()
    if not clean_tag.startswith("#"):
        clean_tag = f"#{clean_tag}"
    db.set_source_tag(req.source_id, clean_tag, origin="manual", is_active=req.is_active)
    mode = db.get_setting("ontology_mode", "hybrid")
    DynamicOntologyService.rebuild_ontology(db, mode=mode)
    return {"status": "updated", "graph": GraphBuilderService.build_graph_payload(db)}


@router.post("/curate/hide-tag")
def toggle_hide_tag(req: HideTagRequest):
    _, db = require_active_db()
    hidden = set(db.get_setting("hidden_tags", []))
    all_tags = [
        r["tag"] for r in db.conn.execute("SELECT DISTINCT tag FROM source_tags WHERE is_active = 1").fetchall()
    ]
    matching = [t for t in all_tags if t == req.prefix or t.startswith(req.prefix + ":")]
    if not matching:
        matching = [req.prefix]

    if req.hidden:
        hidden.update(matching)
    else:
        hidden.difference_update(matching)

    db.set_setting("hidden_tags", sorted(list(hidden)))
    return {"status": "updated", "graph": GraphBuilderService.build_graph_payload(db)}


@router.post("/curate/stance")
def mutate_stance(req: StanceMutationRequest):
    _, db = require_active_db()
    db.upsert_edge(
        source_from=req.source_from,
        source_to=req.source_to,
        manual_stance=req.manual_stance,
        rationale=req.rationale,
    )
    return {"status": "updated", "graph": GraphBuilderService.build_graph_payload(db)}
