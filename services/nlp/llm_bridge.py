import time, random
import json
import numpy as np
from .base import NLPProvider
from .local_lite import LocalLiteNLPProvider
from .llm_transport import post_chat_json, resolve_valid_model


class OpenAICompatibleLLMProvider(NLPProvider):
    """GenAI provider supporting Google Gemini (AQ. & AIza keys), OpenAI API, and Local Ollama."""

    provider_name = "llm_bridge"

    def __init__(
        self,
        base_url: str = "https://googleapis.com",
        model: str = "gemini-3.5-flash-lite",
        api_key: str = "",
    ):
        self.api_key = (api_key or "").strip() or "ollama"
        raw_url = (base_url or "").strip().rstrip("/")
        if self.api_key.startswith(("AQ.", "AIza")) and "openai.com" not in raw_url and "localhost" not in raw_url:
            raw_url = "https://googleapis.com"
        self.base_url = raw_url
        self.model = resolve_valid_model(self.base_url, model, self.api_key)
        self._embed_fallback = LocalLiteNLPProvider()

    @staticmethod
    def _resolve_valid_model(base_url: str, model: str, api_key: str = "") -> str:
        return resolve_valid_model(base_url, model, api_key)

    def _chat_json(self, prompt: str, timeout: int = 90, rate_limit_guard: bool = True) -> dict:
        attempts = 4 if rate_limit_guard else 1
        last_exc = None
        for attempt in range(attempts):
            try:
                return post_chat_json(self.base_url, self.model, self.api_key, prompt, timeout=timeout)
            except Exception as exc:
                last_exc = exc
                msg = str(exc).lower()
                is_transient = any(tok in msg for tok in ("429", "503", "502", "504", "rate", "quota", "overload", "temporarily", "timeout", "timed out"))
                if not rate_limit_guard or not is_transient or attempt == attempts - 1:
                    raise
                delay = (1.5 * (2 ** attempt)) + random.uniform(0.15, 0.75)
                print(f"[LLM RATE-LIMIT GUARD] Transient error ({exc}); retrying in {delay:.2f}s (attempt {attempt + 2}/{attempts})...")
                time.sleep(delay)
        raise last_exc

    def embed_texts(self, texts: list[str]) -> np.ndarray:
        return self._embed_fallback.embed_texts(texts)

    def induce_corpus_ontology(self, sources: list[dict]) -> dict[str, list[str]]:
        """Induces a unified 4-axis ontology (#Type, #Domain, #Method, #Subject) in 65-paper chunks."""
        cleaned: dict[str, list[str]] = {}
        established_vocab: set[str] = set()
        chunk_size = 65

        for start in range(0, len(sources), chunk_size):
            chunk = sources[start : start + chunk_size]
            catalog = [
                {
                    "id": s["id"],
                    "title": s["title"],
                    "year": s.get("year", ""),
                    "abstract": (s.get("abstract") or "")[:380],
                    "existing_keywords": s.get("existing_tags", [])[:8],
                }
                for s in chunk
            ]

            vocab_hint = ""
            if established_vocab:
                vocab_hint = (
                    "\nPrefer reusing these ALREADY ESTABLISHED tags from earlier batches whenever applicable:\n"
                    + json.dumps(sorted(established_vocab)[:160], ensure_ascii=False)
                    + "\n"
                )

            prompt = (
                "Classify EVERY work in this bibliography using a strict 4-axis hierarchical ontology. "
                "Use Underscore_Title_Case and colon paths (`#Axis:Category` or `#Axis:Category:Subcategory`).\n\n"
                "EVERY paper MUST receive tags from ALL 4 axes:\n"
                "1. '#Type:<Publication_Classification>' (at least 1 tag) — How academic journals/databases classify the publication format "
                "(e.g., Empirical_Study, Meta_Analysis, Systematic_Review, Theoretical_Review, Clinical_Guideline, "
                "Book, Book_Chapter, Commentary, Theoretical_Essay).\n"
                "2. '#Domain:<Broad_Discipline>' (at least 1 tag) — Broadest area(s) of research, analogous to a college major "
                "(e.g., Neuroscience, Cognitive_Neuroscience, Sociology, Philosophy, Clinical_Psychology, "
                "Social_Psychology, Gender_Studies, Psychiatry, Genetics, Evolutionary_Biology).\n"
                "3. '#Method:<Research_Approach>' (at least 1 tag) — Actual methodological approach or design used in the work "
                "(e.g., Neuroimaging:Structural_MRI, Neuroimaging:Functional_MRI, Literature_Synthesis, Systematic_Search, "
                "Survey_Psychometrics, Retrospective_Cohort, Cross_Sectional, Experimental_Design, "
                "Computational_Modeling, Conceptual_Analysis, Phenomenological_Qualitative).\n"
                "4. '#Subject:<Topic_Studied>' (ASSIGN 2 TO 4 TAGS PER PAPER covering every distinct construct, phenomenon, or population studied!) — "
                "Specific topics studied (e.g., Gender_Dysphoria, Sex_Differences, Minority_Stress, PTSD, Anxiety, "
                "Objectification_Theory, Phantom_Limbs, Social_Evaluative_Threat, Brain_Structure). "
                "Nest subtopics when natural (e.g., '#Subject:Sex_Differences:Brain_Structure'). Refine noisy existing_keywords into clean subjects; "
                "NEVER emit single-paper title quirks, author names, or backslashes.\n"
                f"{vocab_hint}\n"
                "Rules:\n"
                "- Reuse the EXACT same tag strings across related papers so clusters connect cleanly.\n"
                "- Assign MULTIPLE '#Subject:' tags per paper so overlapping themes link across the corpus.\n"
                "- Every paper ID MUST have at least 1 #Type, 1 #Domain, 1 #Method, and 2+ #Subject tags.\n\n"
                "Return JSON strictly in this schema:\n"
                '{"assignments": {"<paper_id>": ["#Type:...", "#Domain:...", "#Method:...", "#Subject:...", "#Subject:..."]}}\n\n'
                f"Library Catalog:\n{json.dumps(catalog, ensure_ascii=False)}"
            )
            res = self._chat_json(prompt, timeout=120)
            assignments = res.get("assignments") or {}

            for s in chunk:
                sid = s["id"]
                raw_tags = assignments.get(sid) if isinstance(assignments.get(sid), list) else []
                valid = [
                    t for t in raw_tags
                    if isinstance(t, str) and t.startswith(("#Type:", "#Domain:", "#Method:", "#Subject:"))
                ]
                if not any(t.startswith("#Type:") for t in valid):
                    raw_bib = (s.get("raw_bibtex_or_ris") or "").lower()
                    is_book = raw_bib.startswith("@book") or "ty  - book" in raw_bib
                    valid.append("#Type:Book" if is_book else "#Type:Scholarly_Article")
                if not any(t.startswith("#Domain:") for t in valid):
                    valid.append("#Domain:Interdisciplinary")
                if not any(t.startswith("#Method:") for t in valid):
                    valid.append("#Method:Conceptual_Analysis")
                if not any(t.startswith("#Subject:") for t in valid):
                    valid.append("#Subject:General_Inquiry")
                cleaned[sid] = valid
                established_vocab.update(valid)

        return cleaned

    def summarize_and_tag(self, title: str, text: str, max_tags: int = 6) -> dict:
        prompt = (
            "Synthesize this scholarly work and extract its key empirical findings or core theoretical claims. "
            "Return JSON strictly with keys:\n"
            "- 'summary': 3 concise, high-signal academic sentences synthesizing the argument and contribution.\n"
            "- 'quotes': 2 to 3 verbatim or near-verbatim key statements/findings (including sample size, effect sizes, or central thesis) separated by newlines.\n\n"
            f"Title: {title}\nText: {text[:5500]}"
        )
        try:
            res = self._chat_json(prompt, timeout=60)
            return {
                "summary": str(res.get("summary") or "").strip(),
                "tags": [],
                "quotes": str(res.get("quotes") or "").strip(),
            }
        except Exception as exc:
            print(f"[LLM WARNING] Fallback summary for '{title[:40]}': {exc}")
            return self._embed_fallback.summarize_and_tag(title, text, max_tags=max_tags)

    def classify_stance(self, source_a_text: str, source_b_text: str, citation_context: str = "") -> dict:
        prompt = (
            "Determine the epistemic stance of Source A toward Source B. Return JSON strictly with keys "
            "'stance' (one of: 'favorable', 'mixed', 'critical', 'neutral') and 'rationale' (1 concise sentence).\n\n"
            f"Citation Context: {citation_context}\nSource A: {source_a_text[:1500]}\nSource B: {source_b_text[:1500]}"
        )
        try:
            res = self._chat_json(prompt, timeout=45)
            stance = str(res.get("stance") or "neutral").lower()
            if stance not in ("favorable", "mixed", "critical", "neutral"):
                stance = "neutral"
            return {"stance": stance, "rationale": str(res.get("rationale") or "")}
        except Exception:
            return self._embed_fallback.classify_stance(source_a_text, source_b_text, citation_context)
