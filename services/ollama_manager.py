import shutil
import subprocess
import time
import urllib.request


class OllamaProcessManager:
    """Starts `ollama serve` automatically when BibSort launches (if installed) and terminates it on exit."""

    def __init__(self, health_url: str = "http://localhost:11434/api/tags"):
        self.health_url = health_url
        self._proc: subprocess.Popen | None = None

    def is_running(self) -> bool:
        try:
            with urllib.request.urlopen(self.health_url, timeout=1.5) as resp:
                return resp.status == 200
        except Exception:
            return False

    def start_if_needed(self):
        if self.is_running():
            print("[OLLAMA] Local Ollama server already running on port 11434.")
            return

        ollama_bin = shutil.which("ollama")
        if not ollama_bin:
            print("[OLLAMA] 'ollama' CLI not found on PATH; skipping local auto-start.")
            return

        try:
            print("[OLLAMA] Starting background 'ollama serve' for this session...")
            creation_flags = subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
            self._proc = subprocess.Popen(
                [ollama_bin, "serve"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creation_flags,
            )
            for _ in range(15):
                if self.is_running():
                    print("[OLLAMA] Ready on http://localhost:11434/v1")
                    return
                time.sleep(0.4)
        except Exception as exc:
            print(f"[OLLAMA WARNING] Could not launch ollama serve: {exc}")

    def stop_if_owned(self):
        if self._proc is not None and self._proc.poll() is None:
            print("[OLLAMA] Shutting down session-owned Ollama server...")
            self._proc.terminate()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
            self._proc = None
