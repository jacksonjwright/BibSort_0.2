from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from routes.curation import router as curation_router
from routes.ingestion import router as ingestion_router
from routes.ontology import router as ontology_router
from routes.provenance import router as provenance_router
from routes.projects import router as projects_router
from routes.history import router as history_router
from routes.discovery import router as discovery_router
from core.session import require_active_db
from core.state import history_manager

app = FastAPI(title="BibSort v2 Local Synthesis Engine")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

MUTATING_PREFIXES = ("/api/curate/", "/api/pipeline/", "/api/suggestions/", "/api/sources/", "/api/ingest/", "/api/settings")


@app.middleware("http")
async def snapshot_before_mutation(request, call_next):
    if request.method in ("POST", "DELETE") and request.url.path.startswith(MUTATING_PREFIXES) and not request.url.path.endswith("/locate-quotes") and not request.url.path.endswith("/surf-candidates"):
        try:
            _, db = require_active_db()
            p = request.url.path
            lbl = (
                "Delete Surf Layer" if (request.method == "DELETE" and "/surf-layer/" in p) else
                "Spawn / Update Surf Layer" if "/surf-commit" in p else
                "Assign Layer Membership" if "/surf-membership" in p else
                "Reorder Surf Layers" if "/surf-layers/reorder" in p else
                "Update Layer Physics" if "/surf-layers/physics" in p else
                "Run Synthesis Pipeline" if "/pipeline/" in p else
                "Import / Ingest Sources" if "/ingest/" in p else
                "Curate Tags / Metadata" if "/curate/" in p else
                "Update Settings" if "/settings" in p else
                "Edit Library"
            )
            history_manager.record_before_mutation(db, label=lbl)
        except Exception:
            pass
    return await call_next(request)


FRONTEND_DIR = Path(__file__).parent / "frontend"
FRONTEND_DIR.mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

app.include_router(projects_router)
app.include_router(ingestion_router)
app.include_router(ontology_router)
app.include_router(provenance_router)
app.include_router(curation_router)
app.include_router(history_router)
app.include_router(discovery_router)


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)


@app.get("/")
def serve_index():
    index_file = FRONTEND_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return JSONResponse({"status": "online", "message": "Frontend index.html not yet generated."})




if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="127.0.0.1", port=8000, reload=True)











