const LLM_PRESETS = {
  gemini: {
    baseUrl: "https://googleapis.com",
    models: [
      { value: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Fast & Free Tier)" },
      { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash (Balanced)" },
      { value: "gemini-3.5-pro", label: "Gemini 3.5 Pro (Deep Reasoning)" },
    ],
    placeholderKey: "Paste your Google AI Studio API key (AQ...)",
  },
  openai: {
    baseUrl: "https://openai.com",
    models: [
      { value: "gpt-4o-mini", label: "GPT-4o Mini (Fast & Cost-Effective)" },
      { value: "gpt-4o", label: "GPT-4o (High Precision)" },
      { value: "o3-mini", label: "o3-mini (Reasoning)" },
    ],
    placeholderKey: "Paste your OpenAI API key (sk-...)",
  },
  ollama: {
    baseUrl: "http://localhost:11434/v1",
    models: [
      { value: "llama3.2", label: "Llama 3.2 (Local)" },
      { value: "qwen2.5:7b", label: "Qwen 2.5 7B (Local)" },
      { value: "gemma2", label: "Gemma 2 (Local)" },
    ],
    placeholderKey: "ollama (no key needed)",
  },
};

function populateModelDropdown(presetKey, selectedModel = "") {
  const modelSelect = document.getElementById("settings-llm-model");
  if (!modelSelect) return;
  const preset = LLM_PRESETS[presetKey] || LLM_PRESETS.gemini;
  modelSelect.innerHTML = preset.models
    .map((m) => `<option value="${m.value}">${m.label}</option>`)
    .join("");
  if (selectedModel && preset.models.some((m) => m.value === selectedModel)) {
    modelSelect.value = selectedModel;
  }
}

function applyLlmPreset() {
  const presetKey = document.getElementById("settings-llm-preset")?.value || "gemini";
  const preset = LLM_PRESETS[presetKey];
  if (!preset) return;

  document.getElementById("settings-llm-url").value = preset.baseUrl;
  populateModelDropdown(presetKey);

  const keyRow = document.getElementById("llm-key-row");
  const keyInput = document.getElementById("settings-llm-key");
  keyInput.placeholder = preset.placeholderKey;

  if (presetKey === "ollama") {
    keyInput.value = "ollama";
    if (keyRow) keyRow.classList.add("hidden");
  } else {
    if (keyRow) keyRow.classList.remove("hidden");
    if (keyInput.value === "ollama") keyInput.value = "";
  }
}

function openSettingsModal() {
  const settings = window.graphState?.settings || {};
  document.getElementById("settings-ontology-mode").value = settings.ontology_mode || "hybrid";
  document.getElementById("settings-nlp-provider").value = settings.nlp_provider || "llm_bridge";
  const minEl = document.getElementById("settings-min-cluster-size");
  if (minEl) minEl.value = settings.min_cluster_size ?? 0;
  const auditEl = document.getElementById("settings-llm-audit");
  if (auditEl) auditEl.checked = Boolean(settings.llm_ontology_audit);

  const savedUrl = settings.llm_base_url || LLM_PRESETS.gemini.baseUrl;
  let presetKey = "gemini";
  if (savedUrl.includes("openai.com")) presetKey = "openai";
  else if (savedUrl.includes("localhost")) presetKey = "ollama";

  document.getElementById("settings-llm-preset").value = presetKey;
  document.getElementById("settings-llm-url").value = savedUrl;
  populateModelDropdown(presetKey, settings.llm_model || "");

  const keyRow = document.getElementById("llm-key-row");
  const keyInput = document.getElementById("settings-llm-key");
  keyInput.value = settings.llm_api_key || "";
  if (presetKey === "ollama") {
    if (keyRow) keyRow.classList.add("hidden");
  } else {
    if (keyRow) keyRow.classList.remove("hidden");
  }

  openModal("settings-modal");
}

async function saveProjectSettings(andRebuild = false) {
  const ontologyMode = document.getElementById("settings-ontology-mode").value;
  const nlpProvider = document.getElementById("settings-nlp-provider").value;
  const presetKey = document.getElementById("settings-llm-preset")?.value || "gemini";
  const llmUrl = document.getElementById("settings-llm-url").value.trim() || LLM_PRESETS[presetKey].baseUrl;
  const llmModel = document.getElementById("settings-llm-model").value;
  const llmKey = document.getElementById("settings-llm-key").value.trim();

  const grav = parseInt(document.getElementById("physics-gravity").value, 10);
  const dist = parseInt(document.getElementById("physics-distance").value, 10);
  const damp = parseInt(document.getElementById("physics-damping").value, 10) / 100;

  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      settings: {
        rebuild: false,
        ontology_mode: ontologyMode,
        nlp_provider: nlpProvider,
        min_cluster_size: Number(document.getElementById("settings-min-cluster-size")?.value || 0),
        llm_ontology_audit: Boolean(document.getElementById("settings-llm-audit")?.checked),
        llm_base_url: llmUrl,
        llm_model: llmModel,
        llm_api_key: llmKey,
        physics: {
          gravitationalConstant: grav,
          springLength: dist,
          damping: damp,
        },
      },
    }),
  });
  const data = await res.json();
  if (data.graph) {
    applyGraphState(data.graph, false);
    closeModal("settings-modal");
    if (andRebuild) {
      await runBatchNLP();
    } else {
      showToast("Settings saved.");
    }
  }
}

