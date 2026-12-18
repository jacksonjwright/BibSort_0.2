import json
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path
from datetime import datetime, timezone
from .database import ProjectDatabase


DEFAULT_PROJECT_SETTINGS = {
    "ontology_mode": "hybrid",
    "stance_layers": {
        "directed_citations": True,
        "nlp_inferred": True,
        "manual_overrides": True,
    },
    "nlp_provider": "llm_bridge",
    "llm_base_url": "https://googleapis.com",
    "llm_model": "gemini-3.5-flash-lite",
    "llm_api_key": "",
    "physics": {
        "gravitationalConstant": -100,
        "springLength": 140,
        "damping": 0.55,
    },
    "min_shared_tags_for_edge": 1,
}


class WorkspaceManager:
    """Manages portable .bibsort bundles inside the project tree with explicit save-on-command."""

    def __init__(self, workspace_dir: str | Path | None = None):
        app_root = Path(__file__).resolve().parent.parent
        self.workspace_dir = Path(workspace_dir) if workspace_dir else (app_root / "BibSort_Projects")
        self.workspace_dir.mkdir(parents=True, exist_ok=True)

        self.registry_file = self.workspace_dir / "workspace_registry.json"
        self._ensure_registry()

    def _ensure_registry(self):
        if not self.registry_file.exists():
            self._write_registry({"recent_projects": []})

    def _read_registry(self) -> dict:
        try:
            return json.loads(self.registry_file.read_text(encoding="utf-8"))
        except Exception:
            return {"recent_projects": []}

    def _write_registry(self, data: dict):
        self.registry_file.write_text(json.dumps(data, indent=2), encoding="utf-8")

    def register_project_path(self, project_bundle_path: str | Path):
        bundle_path = str(Path(project_bundle_path).resolve())
        reg = self._read_registry()
        recents = [p for p in reg.get("recent_projects", []) if p != bundle_path]
        recents.insert(0, bundle_path)
        reg["recent_projects"] = recents[:25]
        self._write_registry(reg)

    def create_project(self, project_name: str, target_parent_dir: str | Path | None = None) -> tuple[Path, ProjectDatabase]:
        """Stages a new project in a temporary session directory so disk is only written on explicit Save."""
        safe_name = "".join(c for c in project_name if c.isalnum() or c in (" ", "-", "_")).strip()
        if not safe_name:
            safe_name = f"Project_{datetime.now().strftime('%Y%m%d_%H%M%S')}"

        parent = Path(target_parent_dir) if target_parent_dir else self.workspace_dir
        target_bundle_dir = parent / f"{safe_name}.bibsort"

        staging_root = Path(tempfile.mkdtemp(prefix="bibsort_stage_"))
        staged_bundle = staging_root / f"{safe_name}.bibsort"
        staged_bundle.mkdir(parents=True, exist_ok=True)
        (staged_bundle / "pdfs").mkdir(exist_ok=True)

        db = ProjectDatabase(staged_bundle / "project.db")
        for key, val in DEFAULT_PROJECT_SETTINGS.items():
            if db.get_setting(key) is None:
                db.set_setting(key, val)
        db.set_setting("_target_save_path", str(target_bundle_dir.resolve()))
        return staged_bundle, db

    def open_project(self, project_bundle_path: str | Path) -> tuple[Path, ProjectDatabase]:
        """Clones the saved .bibsort bundle into a working session so changes persist only when Save is clicked."""
        saved_bundle = Path(project_bundle_path).resolve()
        saved_db = saved_bundle / "project.db"
        if not saved_db.exists():
            raise FileNotFoundError(f"Invalid BibSort project bundle (missing project.db): {saved_bundle}")

        staging_root = Path(tempfile.mkdtemp(prefix="bibsort_stage_"))
        staged_bundle = staging_root / saved_bundle.name
        shutil.copytree(saved_bundle, staged_bundle)
        (staged_bundle / "pdfs").mkdir(exist_ok=True)

        db = ProjectDatabase(staged_bundle / "project.db")
        db.set_setting("_target_save_path", str(saved_bundle))
        self.register_project_path(saved_bundle)
        return staged_bundle, db

    def commit_session_to_disk(self, staged_bundle_dir: Path, db: ProjectDatabase) -> Path:
        """Flushes SQLite WAL and saves the working session to the target .bibsort folder inside the project tree."""
        db.conn.commit()
        target_str = db.get_setting("_target_save_path")
        target_bundle = Path(target_str) if target_str else (self.workspace_dir / staged_bundle_dir.name)
        target_bundle.mkdir(parents=True, exist_ok=True)
        (target_bundle / "pdfs").mkdir(exist_ok=True)

        with db.conn:
            db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")

        shutil.copy2(staged_bundle_dir / "project.db", target_bundle / "project.db")
        staged_pdfs = staged_bundle_dir / "pdfs"
        if staged_pdfs.exists():
            for pdf_file in staged_pdfs.glob("*.pdf"):
                dest_pdf = target_bundle / "pdfs" / pdf_file.name
                if not dest_pdf.exists() or pdf_file.stat().st_mtime > dest_pdf.stat().st_mtime:
                    shutil.copy2(pdf_file, dest_pdf)

        self.register_project_path(target_bundle)
        return target_bundle

    def import_archive_bundle(self, archive_path: str | Path) -> Path | None:
        """Validates a .zip or zipped .bibsort file containing project.db and extracts it into workspace_dir."""
        arc = Path(archive_path)
        if not arc.exists() or not arc.is_file() or not zipfile.is_zipfile(arc):
            return None

        with zipfile.ZipFile(arc, "r") as zf:
            names = [n for n in zf.namelist() if not n.startswith("__MACOSX/")]
            db_candidates = [n for n in names if Path(n).name == "project.db" and len(Path(n).parts) <= 2]
            if not db_candidates:
                return None

            db_entry = Path(db_candidates[0])
            prefix = f"{db_entry.parts[0]}/" if len(db_entry.parts) == 2 else ""

            base_name = arc.name
            for suffix in (".bibsort.zip", ".zip", ".bibsort"):
                if base_name.lower().endswith(suffix):
                    base_name = base_name[: -len(suffix)]
                    break
            safe_name = "".join(c for c in base_name if c.isalnum() or c in (" ", "-", "_")).strip() or f"Imported_{datetime.now().strftime('%Y%m%d_%H%M%S')}"

            target_bundle = self.workspace_dir / f"{safe_name}.bibsort"
            if target_bundle.exists():
                target_bundle = self.workspace_dir / f"{safe_name}_{datetime.now().strftime('%H%M%S')}.bibsort"
            target_bundle.mkdir(parents=True, exist_ok=True)

            target_resolved = target_bundle.resolve()
            for member in names:
                if prefix and not member.startswith(prefix):
                    continue
                rel_str = member[len(prefix):] if prefix else member
                if not rel_str or rel_str.endswith("/"):
                    continue
                dest_path = (target_bundle / rel_str).resolve()
                if not str(dest_path).startswith(str(target_resolved)):
                    continue
                dest_path.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member) as src_f, open(dest_path, "wb") as dst_f:
                    shutil.copyfileobj(src_f, dst_f)

        (target_bundle / "pdfs").mkdir(exist_ok=True)
        self.register_project_path(target_bundle)
        return target_bundle

    def list_available_projects(self) -> list[dict]:
        for candidate in list(self.workspace_dir.iterdir()):
            if candidate.is_file() and candidate.suffix.lower() in (".zip", ".bibsort"):
                extracted = self.import_archive_bundle(candidate)
                if extracted is not None:
                    candidate.unlink(missing_ok=True)

        discovered = set()

        for item in self.workspace_dir.glob("*.bibsort"):
            if item.is_dir() and (item / "project.db").exists():
                discovered.add(str(item.resolve()))

        for recent in self._read_registry().get("recent_projects", []):
            p = Path(recent)
            if (p / "project.db").exists():
                discovered.add(str(p.resolve()))

        projects = []
        for path_str in discovered:
            bundle = Path(path_str)
            db_file = bundle / "project.db"
            pdf_dir = bundle / "pdfs"
            source_count = 0
            try:
                conn = sqlite3.connect(str(db_file))
                try:
                    row = conn.execute("SELECT COUNT(*) FROM sources").fetchone()
                    source_count = row[0] if row else 0
                finally:
                    conn.close()
            except Exception:
                pass

            pdf_count = len(list(pdf_dir.glob("*.pdf"))) if pdf_dir.exists() else 0
            mtime = datetime.fromtimestamp(db_file.stat().st_mtime, tz=timezone.utc).isoformat()

            projects.append({
                "name": bundle.stem,
                "path": str(bundle),
                "source_count": source_count,
                "pdf_count": pdf_count,
                "last_modified": mtime,
            })

        projects.sort(key=lambda x: x["last_modified"], reverse=True)
        return projects

    def attach_pdf_to_project(self, bundle_dir: str | Path, source_pdf_path: str | Path, dest_filename: str | None = None) -> str:
        bundle = Path(bundle_dir)
        src = Path(source_pdf_path)
        pdf_dir = bundle / "pdfs"
        pdf_dir.mkdir(exist_ok=True)

        target_name = dest_filename if dest_filename else src.name
        target_path = pdf_dir / target_name
        if src.resolve() != target_path.resolve():
            shutil.copy2(src, target_path)
        return target_name

    def export_project_bundle(
        self,
        bundle_dir: str | Path,
        output_zip_path: str | Path,
        include_project_data: bool = True,
        bibliography_export_bytes: bytes | None = None,
        bibliography_filename: str = "library.ris",
        include_pdfs: bool = True,
    ) -> Path:
        bundle = Path(bundle_dir)
        out_zip = Path(output_zip_path)
        out_zip.parent.mkdir(parents=True, exist_ok=True)

        with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
            if include_project_data and (bundle / "project.db").exists():
                zf.write(bundle / "project.db", arcname="project.db")

            if bibliography_export_bytes is not None:
                zf.writestr(bibliography_filename, bibliography_export_bytes)

            if include_pdfs and (bundle / "pdfs").exists():
                for pdf_file in (bundle / "pdfs").glob("*.pdf"):
                    zf.write(pdf_file, arcname=f"pdfs/{pdf_file.name}")

        return out_zip

