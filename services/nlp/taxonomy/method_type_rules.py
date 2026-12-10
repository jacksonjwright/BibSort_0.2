import re
METHOD_PATTERNS: list[tuple[str, tuple[str, ...]]] = [
    ("Clinical_&_Epidemiological:Randomized_Controlled_Trial", ("randomized controlled", "randomised controlled", "double-blind", "placebo-controlled", "clinical trial", "randomly assigned", "rct")),
    ("Evidence_Synthesis:Meta_Analysis_&_Systematic_Review", ("meta-analysis", "meta analysis", "systematic review", "prisma", "pooled analysis", "forest plot", "heterogeneity i2")),
    ("Statistical_&_Causal:Mendelian_Randomization", ("mendelian randomization", "mendelian randomisation", "two-sample mr", "genetic instrument")),
    ("Clinical_&_Epidemiological:Cohort_&_Longitudinal_Study", ("longitudinal", "prospective cohort", "retrospective cohort", "follow-up", "birth cohort", "panel data", "trajectory")),
    ("Clinical_&_Epidemiological:Cross_Sectional_Survey", ("cross-sectional", "cross sectional", "survey of", "questionnaire", "prevalence study", "national health and nutrition")),
    ("Clinical_&_Epidemiological:Case_Control_Study", ("case-control", "case control", "matched controls", "healthy controls", "odds ratio")),
    ("Statistical_&_Causal:Survival_&_Time_to_Event_Analysis", ("cox proportional", "kaplan-meier", "hazard ratio", "survival analysis", "time-to-event")),
    ("Statistical_&_Causal:Mixed_Effects_&_Multilevel_Modeling", ("mixed-effects", "mixed effects", "linear mixed model", "hierarchical linear", "multilevel model", "random effects")),
    ("Statistical_&_Causal:Bayesian_Inference_&_Modeling", ("bayesian", "markov chain monte carlo", "mcmc", "posterior distribution", "bayes factor", "hierarchical bayesian")),
    ("Computational_&_ML:Dimensionality_Reduction_&_Clustering", ("principal component", "pca", "umap", "t-sne", "hierarchical clustering", "k-means", "latent class")),
    ("Statistical_&_Causal:Mediation_&_Structural_Equation_Modeling", ("structural equation", "mediation analysis", "moderation analysis", "path analysis", "confirmatory factor")),
    ("Molecular_&_Preclinical:Multi_Omics_&_Sequencing", ("16s rrna", "metagenomic", "shotgun sequencing", "rna-seq", "single-cell", "scrna-seq", "transcriptomic", "proteomic", "metabolomic", "gwas", "genome-wide association")),
    ("Molecular_&_Preclinical:Mass_Spectrometry_&_Chromatography", ("mass spectrometry", "lc-ms", "gc-ms", "hplc", "chromatography", "metabolite profiling")),
    ("Molecular_&_Preclinical:Animal_&_Preclinical_Model", ("mice", "mouse model", "rats", "murine", "rodent", "transgenic", "in vivo", "animal model", "zebrafish", "drosophila", "knockout")),
    ("Molecular_&_Preclinical:In_Vitro_&_Molecular_Assay", ("in vitro", "cell line", "western blot", "elisa", "qpcr", "rt-pcr", "immunohistochemistry", "immunofluorescence", "flow cytometry", "assay")),
    ("Neuroimaging_&_Physiology:Neuroimaging_&_Electrophysiology", ("fmri", "functional mri", "mri", "pet imaging", "eeg", "meg", "neuroimaging", "functional connectivity", "electrophysiology", "diffusion tensor", "tractography", "patch-clamp")),
    ("Computational_&_ML:Computational_&_ML_Modeling", ("machine learning", "deep learning", "neural network", "transformer", "simulation", "agent-based", "algorithm", "computational model", "random forest", "xgboost")),
    ("Statistical_&_Causal:Econometric_&_Causal_Inference", ("instrumental variable", "difference-in-differences", "regression discontinuity", "propensity score", "causal inference", "econometric", "panel regression")),
    ("Computational_&_ML:Network_&_Graph_Analysis", ("network analysis", "graph theory", "bibliometric", "citation network", "co-occurrence", "centrality", "modularity")),
    ("Qualitative_&_Psychometric:Psychometric_&_Scale_Validation", ("psychometric", "factor analysis", "cronbach", "scale validation", "item response", "reliability and validity")),
    ("Qualitative_&_Psychometric:Qualitative_&_Ethnographic", ("qualitative", "ethnograph", "semi-structured interview", "focus group", "thematic analysis", "grounded theory", "phenomenolog")),
]

TYPE_PATTERNS: list[tuple[str, tuple[str, ...]]] = [
    ("Review:Systematic_Review_&_Meta_Analysis", ("systematic review", "meta-analysis", "meta analysis")),
    ("Review:Scoping_or_Umbrella_Review", ("scoping review", "umbrella review", "evidence map", "rapid review")),
    ("Review:Narrative_Review", ("review", "overview of", "state of the art", "recent advances", "perspectives on", "emerging role")),
    ("Empirical_Study:Clinical_Trial", ("randomized", "randomised", "phase ii", "phase iii", "clinical trial", "placebo-controlled")),
    ("Clinical_Practice_Guideline", ("guideline", "consensus statement", "clinical recommendations", "expert consensus")),
    ("Replication_Study", ("replication study", "direct replication", "conceptual replication", "reproducibility study")),
    ("Validation_Study", ("validation study", "psychometric validation", "cross-validation", "external validation")),
    ("Methods_&_Protocol", ("protocol", "pipeline", "framework for", "toolbox", "software package", "benchmarking", "methodology")),
    ("Dataset_or_Benchmark", ("dataset", "benchmark", "corpus", "data descriptor", "open-access database")),
    ("Commentary_or_Editorial", ("commentary", "editorial", "letter to the editor", "correspondence", "viewpoint", "opinion")),
    ("Theoretical_&_Conceptual", ("theoretical", "conceptual", "hypothesis", "theory of", "philosophical", "normative")),
    ("Case_Report", ("case report", "case series", "a rare case", "we report a case")),
]


def _detect_phase(t: str) -> str | None:
    for p, pat in [("Phase_4", r"\bphase\s*(?:iv|4)\b"), ("Phase_3", r"\bphase\s*(?:iii|3)\b"), ("Phase_2", r"\bphase\s*(?:ii|2)\b"), ("Phase_1", r"\bphase\s*(?:i|1)\b")]:
        if re.search(pat, t):
            return p
    return None

def classify_methods_and_type(text_lower: str, raw_bib_lower: str) -> list[str]:
    tags: list[str] = []
    matched_methods = 0
    for method_slug, keywords in METHOD_PATTERNS:
        if any(kw in text_lower for kw in keywords):
            ph = _detect_phase(text_lower)
            tags.append(f"#Method:{method_slug}:{ph}" if (method_slug.endswith("Randomized_Controlled_Trial") and ph) else f"#Method:{method_slug}")
            matched_methods += 1
            if matched_methods >= 2:
                break

    if raw_bib_lower.startswith("@book") or "ty  - book" in raw_bib_lower:
        tags.append("#Type:Book_or_Monograph")
    elif "arxiv" in raw_bib_lower or "biorxiv" in raw_bib_lower or "medrxiv" in raw_bib_lower or "preprint" in text_lower:
        tags.append("#Type:Preprint_or_Working_Paper")
    else:
        matched_type = "Empirical_Study:Primary_Research"
        for type_slug, keywords in TYPE_PATTERNS:
            if any(kw in text_lower for kw in keywords):
                matched_type = type_slug
                break
        ph = _detect_phase(text_lower)
        tags.append(f"#Type:{matched_type}:{ph}" if (matched_type == "Empirical_Study:Clinical_Trial" and ph) else f"#Type:{matched_type}")

    return tags



