from services.nlp.taxonomy.mesh_matcher import _norm_phrase

ACM_CS_FIELDS = {
    "computer science",
    "engineering",
    "mathematics",
    "decision sciences",
}

ACM_CCS_CONCEPTS: list[tuple[str, tuple[str, ...]]] = [
    ("Machine_Learning", ("machine learning", "supervised learning", "unsupervised learning", "reinforcement learning", "representation learning", "transfer learning", "federated learning")),
    ("Deep_Learning_&_Neural_Networks", ("deep learning", "neural network", "convolutional neural", "recurrent neural", "transformer architecture", "attention mechanism", "backpropagation")),
    ("Natural_Language_Processing", ("natural language processing", "language model", "llm", "text mining", "named entity recognition", "sentiment analysis", "machine translation", "word embedding")),
    ("Computer_Vision_&_Image_Processing", ("computer vision", "object detection", "image segmentation", "image classification", "visual recognition", "optical flow", "pose estimation")),
    ("Human_Computer_Interaction", ("human-computer interaction", "user interface", "usability", "user experience", "visualization", "visual analytics", "interactive system", "hci")),
    ("Information_Retrieval_&_Knowledge_Graphs", ("information retrieval", "search engine", "knowledge graph", "ontology engineering", "semantic web", "recommender system", "query expansion")),
    ("Data_Mining_&_Database_Systems", ("data mining", "relational database", "graph database", "query optimization", "stream processing", "data warehouse", "anomaly detection")),
    ("Distributed_&_Cloud_Computing", ("distributed system", "cloud computing", "edge computing", "fault tolerance", "consensus protocol", "parallel computing", "mapreduce", "kubernetes")),
    ("Security_&_Privacy", ("cryptography", "cybersecurity", "intrusion detection", "differential privacy", "zero-knowledge", "authentication", "malware", "adversarial attack")),
    ("Algorithms_&_Graph_Theory", ("graph algorithm", "shortest path", "approximation algorithm", "combinatorial optimization", "dynamic programming", "np-hard", "graph clustering")),
    ("Software_Engineering", ("software engineering", "static analysis", "program synthesis", "unit testing", "continuous integration", "refactoring", "code generation")),
    ("Robotics_&_Autonomous_Systems", ("robotics", "autonomous navigation", "slam", "motion planning", "control system", "multi-agent system", "sensor fusion")),
]


class ACMCCSMatcher:
    """Domain-gated matcher for ACM Computing Classification System (CCS) concepts."""

    @classmethod
    def extract_subjects(cls, title: str, abstract: str, limit: int = 2) -> list[str]:
        norm_title = _norm_phrase(title)
        norm_full = _norm_phrase(f"{title} {abstract}")
        scored: list[tuple[str, int]] = []

        for slug, phrases in ACM_CCS_CONCEPTS:
            hits = 0
            for ph in phrases:
                if ph in norm_full:
                    hits += 3 if ph in norm_title else 1
            if hits > 0:
                scored.append((slug, hits))

        scored.sort(key=lambda kv: kv[1], reverse=True)
        return [f"#Subject:{slug}" for slug, _ in scored[:limit]]
