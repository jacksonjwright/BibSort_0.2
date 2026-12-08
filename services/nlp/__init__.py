from .base import NLPProvider
from .local_lite import LocalLiteNLPProvider
from .llm_bridge import OpenAICompatibleLLMProvider


def get_nlp_provider(provider_name: str = "llm_bridge", settings: dict | None = None) -> NLPProvider:
    if provider_name == "llm_bridge":
        cfg = settings or {}
        api_key = (cfg.get("llm_api_key") or "").strip()
        raw_url = (cfg.get("llm_base_url") or "").strip()
        if not raw_url or "google" in raw_url.lower() or api_key.startswith(("AQ.", "AIza")):
            base_url = "https://googleapis.com"
        elif "openai.com" in raw_url.lower():
            base_url = "https://openai.com"
        elif "localhost" in raw_url.lower():
            base_url = "http://localhost:11434/v1"
        else:
            base_url = raw_url

        raw_model = (cfg.get("llm_model") or "").strip()
        model = OpenAICompatibleLLMProvider._resolve_valid_model(base_url, raw_model, api_key)
        return OpenAICompatibleLLMProvider(base_url=base_url, model=model, api_key=api_key)
    return LocalLiteNLPProvider()
