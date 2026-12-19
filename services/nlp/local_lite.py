import re
import numpy as np
from .base import NLPProvider

try:
    from sentence_transformers import SentenceTransformer
except ImportError:
    SentenceTransformer = None


class LocalLiteNLPProvider(NLPProvider):
    """Domain-agnostic NLP using Sentence-Transformers for semantic prototypes, summaries, and empirical quotes."""

    provider_name = "local_lite"

    # Purely structural, discipline-neutral scholarly prototypes (zero domain keywords)
    EPISTEMIC_PROTOTYPES = {
        "#Medium:Empirical_Study": (
            "Empirical research collecting primary quantitative or qualitative observations, "
            "measurements, or data from participants, archives, field sites, or datasets."
        ),
        "#Medium:Theoretical_Conceptual": (
            "Theoretical essay, conceptual analysis, philosophical argument, or formal framework "
            "proposing definitions, normative accounts, or abstract models."
        ),
        "#Medium:Review_Synthesis": (
            "Systematic review, meta-analysis, or comprehensive literature synthesis surveying "
            "and evaluating existing scholarly research."
        ),
        "#Method:Quantitative_Statistical": (
            "Quantitative methodology applying statistical inference, regression, variance analysis, "
            "psychometrics, or mathematical measurement."
        ),
        "#Method:Qualitative_Interpretive": (
            "Qualitative or interpretive methodology using phenomenology, ethnography, "
            "hermeneutics, interviews, case studies, or historical discourse analysis."
        ),
        "#Method:Computational_Formal": (
            "Computational modeling, formal mathematical proof, simulation, or dynamical systems analysis."
        ),
        "#Method:Experimental_Controlled": (
            "Controlled experimental design manipulating variables or comparing intervention and control conditions."
        ),
    }

    QUOTE_CUES = re.compile(
        r"(\bp\s*[<=>]\s*0?\.\d+|\b95%\s*ci\b|\beffect\s+size|\bn\s*=\s*\d+|\bparticipants\b|"
        r"\bdataset\b|\bsample\b|\bsignificantly\b|\bmain\s+finding|\bwe\s+demonstrate|"
        r"\bresults\s+show|\bwe\s+argue|\bcentral\s+claim|\bkey\s+finding|\bconclude\s+that)",
        re.I,
    )

    CRITICAL_CUES = re.compile(
        r"\b(however|contrary|refute|refutes|challenge|challenges|fail|fails|failed|"
        r"limitation|limitations|flawed|inconsistent|contradict|contradicts|critique|"
        r"problematic|overlook|overlooks|insufficient|against|dispute|disputes|myth)\b",
        re.I,
    )
    FAVORABLE_CUES = re.compile(
        r"\b(consistent with|support|supports|supported|confirm|confirms|confirmed|"
        r"extend|extends|build upon|builds upon|corroborate|corroborates|align|aligns|"
        r"replicate|replicates|demonstrate|validate|validates)\b",
        re.I,
    )

    def __init__(self, model_name: str = "all-MiniLM-L6-v2"):
        self.model_name = model_name
        self._model = None
        self._proto_labels: list[str] = []
        self._proto_vecs: np.ndarray | None = None

    def _get_model(self):
        if self._model is None:
            if SentenceTransformer is None:
                raise RuntimeError("sentence-transformers not installed. Run: pip install sentence-transformers")
            self._model = SentenceTransformer(self.model_name)
        return self._model

    def _get_prototypes(self) -> tuple[list[str], np.ndarray]:
        if self._proto_vecs is None:
            self._proto_labels = list(self.EPISTEMIC_PROTOTYPES.keys())
            self._proto_vecs = self.embed_texts(list(self.EPISTEMIC_PROTOTYPES.values()))
        return self._proto_labels, self._proto_vecs

    def embed_texts(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, 384), dtype=np.float32)
        try:
            model = self._get_model()
            vecs = model.encode(texts, batch_size=32, show_progress_bar=False, normalize_embeddings=True)
            return np.asarray(vecs, dtype=np.float32)
        except Exception:
            from sklearn.feature_extraction.text import TfidfVectorizer
            from sklearn.decomposition import TruncatedSVD
            from sklearn.preprocessing import normalize
            tfidf = TfidfVectorizer(stop_words='english', ngram_range=(1, 2), max_features=4000).fit_transform(texts)
            n_comp = min(128, tfidf.shape[0] - 1, tfidf.shape[1] - 1)
            dense = TruncatedSVD(n_components=n_comp, random_state=42).fit_transform(tfidf) if n_comp >= 2 else tfidf.toarray()
            return np.asarray(normalize(dense), dtype=np.float32)
    def classify_epistemic_tags(self, doc_vec: np.ndarray) -> list[str]:
        """Assigns domain-neutral #Medium and #Method tags via cosine similarity to structural prototypes."""
        labels, proto_vecs = self._get_prototypes()
        sims = proto_vecs @ doc_vec

        tags = []
        # Pick highest-scoring Medium if similarity clears threshold
        medium_indices = [i for i, lbl in enumerate(labels) if lbl.startswith("#Medium:")]
        best_med = max(medium_indices, key=lambda i: sims[i])
        if sims[best_med] >= 0.24:
            tags.append(labels[best_med])

        # Pick up to 2 highest-scoring Methods if similarity clears threshold
        method_indices = sorted(
            [i for i, lbl in enumerate(labels) if lbl.startswith("#Method:")],
            key=lambda i: sims[i],
            reverse=True,
        )
        for i in method_indices[:2]:
            if sims[i] >= 0.25:
                tags.append(labels[i])

        return tags

    def extract_key_quotes(self, title: str, text: str, max_quotes: int = 3) -> str:
        clean_text = re.sub(r"\s+", " ", (text or "")).strip()
        sentences = [
            s.strip() for s in re.split(r"(?<=[.!?])\s+", clean_text)
            if 45 <= len(s.strip()) <= 450
        ]
        if not sentences:
            return ""

        scored = []
        for idx, sent in enumerate(sentences[:180]):
            hits = len(self.QUOTE_CUES.findall(sent))
            has_numbers = 1 if re.search(r"\d+(?:\.\d+)?%", sent) else 0
            score = hits * 2 + has_numbers
            if score > 0:
                scored.append((score, idx, sent))

        scored.sort(key=lambda x: (-x[0], x[1]))
        top = [f'"{s}"' for _, _, s in scored[:max_quotes]]
        return "\n\n".join(top)

    def summarize_and_tag(self, title: str, text: str, max_tags: int = 5) -> dict:
        clean_text = re.sub(r"\s+", " ", (text or "")).strip()
        if not clean_text:
            clean_text = title

        doc_vec = self.embed_texts([f"{title}. {clean_text[:2000]}"])[0]
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", clean_text) if len(s.strip()) > 30]

        if len(sentences) <= 3:
            summary = " ".join(sentences) if sentences else title
        else:
            candidate_sents = sentences[:40]
            sent_vecs = self.embed_texts(candidate_sents)
            scores = sent_vecs @ doc_vec
            top_indices = sorted(np.argsort(scores)[-3:].tolist())
            summary = " ".join(candidate_sents[i] for i in top_indices)

        epistemic_tags = self.classify_epistemic_tags(doc_vec)
        quotes = self.extract_key_quotes(title, clean_text)
        return {"summary": summary, "tags": epistemic_tags, "quotes": quotes}

    def classify_stance(self, source_a_text: str, source_b_text: str, citation_context: str = "") -> dict:
        target_span = citation_context.strip() if citation_context.strip() else source_a_text[:1200]
        crit_hits = self.CRITICAL_CUES.findall(target_span)
        fav_hits = self.FAVORABLE_CUES.findall(target_span)

        if crit_hits and fav_hits:
            return {
                "stance": "mixed",
                "rationale": f"Mixed cues detected ({', '.join(set(fav_hits[:2]))} vs. {', '.join(set(crit_hits[:2]))}).",
            }
        if crit_hits:
            return {
                "stance": "critical",
                "rationale": f"Contrasting/critical markers detected: {', '.join(set(crit_hits[:3]))}.",
            }
        if fav_hits:
            return {
                "stance": "favorable",
                "rationale": f"Supporting/corroborating markers detected: {', '.join(set(fav_hits[:3]))}.",
            }
        return {"stance": "neutral", "rationale": "No explicit evaluative stance cues detected."}

