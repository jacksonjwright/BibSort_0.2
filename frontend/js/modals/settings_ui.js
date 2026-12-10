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

function openSettingsModal() { openModal("settings-modal"); }
function switchSettingsTab() {}

const _origPreviewVisual = window.previewVisualAppearance;
window.previewVisualAppearance = function () {
  if (typeof _origPreviewVisual === "function") _origPreviewVisual();
  if (typeof buildFloatingLabels === "function") buildFloatingLabels();
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
};


window.applyUiSkin = function (skin) {
  const chosen = ["pixel", "hifi", "papercraft"].includes(skin) ? skin : "papercraft";
  if (chosen !== "pixel") {
    document.documentElement.setAttribute("data-ui-skin", chosen);
  } else {
    document.documentElement.removeAttribute("data-ui-skin");
  }
  try { localStorage.setItem("bibsort_ui_skin", chosen); } catch (_) {}
  if (typeof window.applySkinMotifAndNodes === "function") window.applySkinMotifAndNodes(chosen);
  const sel = document.getElementById("settings-ui-skin");
  if (sel && sel.value !== chosen) sel.value = chosen;
};

document.addEventListener("DOMContentLoaded", () => {
  try {
    const savedSkin = localStorage.getItem("bibsort_ui_skin") || "pixel";
    window.applyUiSkin(savedSkin);
  } catch (_) {}
});




