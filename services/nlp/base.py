from abc import ABC, abstractmethod
import numpy as np


class NLPProvider(ABC):
    """Abstract base interface for all local and remote NLP engines."""

    provider_name: str = "base"

    @abstractmethod
    def summarize_and_tag(self, title: str, text: str, max_tags: int = 6) -> dict:
        """
        Returns:
            {
                "summary": str,
                "tags": list[str]   # formatted as #Topic_Example
            }
        """
        raise NotImplementedError

    @abstractmethod
    def embed_texts(self, texts: list[str]) -> np.ndarray:
        """Returns a 2D float32 numpy array of shape (len(texts), dim)."""
        raise NotImplementedError

    @abstractmethod
    def classify_stance(
        self,
        source_a_text: str,
        source_b_text: str,
        citation_context: str = "",
    ) -> dict:
        """
        Evaluates epistemic relationship from Source A toward Source B.
        Returns:
            {
                "stance": "favorable" | "mixed" | "critical" | "neutral",
                "rationale": str
            }
        """
        raise NotImplementedError
