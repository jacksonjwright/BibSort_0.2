import re


class MetaOntologyClassifier:
    """Rule-based and regex-assisted extractor for structured StudyType and Method hierarchies."""

    STUDY_TYPE_PATTERNS: list[tuple[str, re.Pattern]] = [
        ("#StudyType:Clinical_Trial:Phase_1", re.compile(r"\bphase\s*(i|1)\b(?!\s*/\s*(ii|2))", re.I)),
        ("#StudyType:Clinical_Trial:Phase_2", re.compile(r"\bphase\s*(ii|2)\b(?!\s*/\s*(iii|3))", re.I)),
        ("#StudyType:Clinical_Trial:Phase_3", re.compile(r"\bphase\s*(iii|3)\b", re.I)),
        ("#StudyType:Clinical_Trial:Phase_4", re.compile(r"\bphase\s*(iv|4)\b", re.I)),
        ("#StudyType:Clinical_Trial:DBRCT", re.compile(r"\b(double[- ]blind(?:ed)?\s+randomized|dbrct|randomized\s+controlled\s+trial|\brct\b)\b", re.I)),
        ("#StudyType:Clinical_Trial:General", re.compile(r"\b(clinical\s+trial|placebo[- ]controlled|open[- ]label\s+trial)\b", re.I)),
        ("#StudyType:Observational:Case_Control", re.compile(r"\bcase[- ]control\b", re.I)),
        ("#StudyType:Observational:Cohort", re.compile(r"\b(cohort\s+study|longitudinal\s+cohort|prospective\s+cohort)\b", re.I)),
        ("#StudyType:Observational:Retrospective", re.compile(r"\bretrospective(?:ly)?\b", re.I)),
        ("#StudyType:Observational:Cross_Sectional", re.compile(r"\bcross[- ]sectional\b", re.I)),
        ("#StudyType:Synthesis:Systematic_Review", re.compile(r"\bsystematic\s+review\b", re.I)),
        ("#StudyType:Synthesis:Meta_Analysis", re.compile(r"\bmeta[- ]analysis\b", re.I)),
        ("#StudyType:Synthesis:Narrative_Review", re.compile(r"\b(review|critical\s+appraisal|consensus\s+statement)\b", re.I)),
        ("#StudyType:Preclinical:Animal_Model", re.compile(r"\b(murine|mouse\s+model|rat\s+model|transgenic\s+mice|in\s+vivo|macaque|primate)\b", re.I)),
        ("#StudyType:Preclinical:In_Vitro", re.compile(r"\b(in\s+vitro|cell\s+culture|ipsc|induced\s+pluripotent|organoid)\b", re.I)),
        ("#StudyType:Postmortem_Pathology", re.compile(r"\b(postmortem|autopsy|braak\s+stag)\b", re.I)),
    ]

    METHOD_PATTERNS: list[tuple[str, re.Pattern]] = [
        ("#Method:Assay:Seed_Amplification", re.compile(r"\b(seed\s+amplification|rt[- ]quic|pmca)\b", re.I)),
        ("#Method:Assay:Biomarker_CSF_Blood", re.compile(r"\b(cerebrospinal\s+fluid|\bcsf\b|plasma\s+biomarker|immunoassay|elisa)\b", re.I)),
        ("#Method:Neuromodulation:DBS", re.compile(r"\b(deep\s+brain\s+stimulation|\bdbs\b|closed[- ]loop|adaptive\s+stimulation)\b", re.I)),
        ("#Method:Electrophysiology:LFP_EEG", re.compile(r"\b(local\s+field\s+potential|\blfp\b|beta\s+oscillation|\beeg\b|neural\s+decoding)\b", re.I)),
        ("#Method:Omics:Sequencing", re.compile(r"\b(metagenomic|16s\s+rrna|transcriptomic|single[- ]cell\s+rna|gwas|whole[- ]genome)\b", re.I)),
        ("#Method:Neuroimaging:MRI_PET", re.compile(r"\b(\bmri\b|\bpet\b|datscan|spect\s+imaging|tractography)\b", re.I)),
        ("#Method:Therapeutic:Small_Molecule", re.compile(r"\b(kinase\s+inhibitor|chaperone\s+therapy|agonist|antagonist|small[- ]molecule)\b", re.I)),
    ]

    @classmethod
    def classify_text(cls, title: str, text: str) -> list[str]:
        corpus = f"{title}. {text or ''}"
        detected = []
        for tag, pattern in cls.STUDY_TYPE_PATTERNS:
            if pattern.search(corpus):
                detected.append(tag)
        for tag, pattern in cls.METHOD_PATTERNS:
            if pattern.search(corpus):
                detected.append(tag)
        return detected
