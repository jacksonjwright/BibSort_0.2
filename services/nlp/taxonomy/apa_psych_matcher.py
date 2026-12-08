from services.nlp.taxonomy.mesh_matcher import _norm_phrase

APA_PSYCH_FIELDS = {
    "psychology",
    "neuroscience",
    "medicine",
    "social sciences",
    "health professions",
    "nursing",
}

APA_PSYCH_CONCEPTS: list[tuple[str, tuple[str, ...]]] = [
    ("Cognitive_Processes_&_Memory", ("working memory", "episodic memory", "semantic memory", "cognitive control", "attentional bias", "cognitive load", "metacognition")),
    ("Executive_Function_&_Decision_Making", ("executive function", "inhibitory control", "cognitive flexibility", "decision making", "delay discounting", "risk perception", "reward processing")),
    ("Affective_&_Mood_Disorders", ("major depressive", "depressive symptoms", "bipolar disorder", "anhedonia", "mood disorder", "emotional regulation", "affective")),
    ("Anxiety_&_Trauma_Related_Disorders", ("anxiety disorder", "generalized anxiety", "posttraumatic stress", "ptsd", "panic disorder", "social anxiety", "fear conditioning")),
    ("Neurodevelopmental_&_Autism_Spectrum", ("autism spectrum", "attention deficit", "adhd", "neurodevelopmental", "dyslexia", "intellectual disability")),
    ("Neuropsychology_&_Cognitive_Decline", ("mild cognitive impairment", "cognitive decline", "neuropsychological", "dementia", "alzheimer", "executive dysfunction")),
    ("Psychotherapy_&_Behavioral_Interventions", ("cognitive behavioral therapy", "cbt", "mindfulness-based", "psychotherapy", "behavioral intervention", "exposure therapy", "acceptance and commitment")),
    ("Social_Cognition_&_Interpersonal_Processes", ("social cognition", "theory of mind", "empathy", "attachment style", "interpersonal", "prosocial behavior", "social support")),
    ("Stress_Coping_&_Resilience", ("psychological stress", "perceived stress", "allostatic load", "coping strategies", "psychological resilience", "burnout", "hypothalamic-pituitary-adrenal")),
    ("Personality_&_Individual_Differences", ("big five", "neuroticism", "conscientiousness", "extraversion", "personality traits", "individual differences", "impulsivity")),
    ("Developmental_&_Lifespan_Psychology", ("child development", "adolescent development", "parenting style", "early life stress", "adverse childhood experiences", "cognitive aging")),
    ("Substance_Use_&_Addictive_Behaviors", ("substance use disorder", "addiction", "alcohol use", "craving", "withdrawal symptoms", "gambling disorder")),
]


class APAPsychMatcher:
    """Domain-gated matcher for APA Thesaurus / PsycINFO psychological constructs."""

    @classmethod
    def extract_subjects(cls, title: str, abstract: str, limit: int = 2) -> list[str]:
        norm_title = _norm_phrase(title)
        norm_full = _norm_phrase(f"{title} {abstract}")
        scored: list[tuple[str, int]] = []

        for slug, phrases in APA_PSYCH_CONCEPTS:
            hits = 0
            for ph in phrases:
                if ph in norm_full:
                    hits += 3 if ph in norm_title else 1
            if hits > 0:
                scored.append((slug, hits))

        scored.sort(key=lambda kv: kv[1], reverse=True)
        return [f"#Subject:{slug}" for slug, _ in scored[:limit]]
