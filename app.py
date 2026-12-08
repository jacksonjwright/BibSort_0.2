from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from routes.curation import router as curation_router
from routes.pipeline import router as pipeline_router
from routes.projects import router as projects_router
from routes.history import router as history_router
from core.session import require_active_db
from core.state import history_manager

app = FastAPI(title="BibSort v2 Local Synthesis Engine")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

MUTATING_PREFIXES = ("/api/curate/", "/api/pipeline/", "/api/suggestions/", "/api/sources/", "/api/ingest/")


@app.middleware("http")
async def snapshot_before_mutation(request, call_next):
    if request.method == "POST" and request.url.path.startswith(MUTATING_PREFIXES):
        try:
            _, db = require_active_db()
            history_manager.record_before_mutation(db)
        except Exception:
            pass
    return await call_next(request)


FRONTEND_DIR = Path(__file__).parent / "frontend"
FRONTEND_DIR.mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

app.include_router(projects_router)
app.include_router(pipeline_router)
app.include_router(curation_router)
app.include_router(history_router)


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

