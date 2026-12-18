window.UI_FONT_STACKS = {
  "archival-trio": "'Segoe UI', Tahoma, sans-serif",
  segoe: "'Segoe UI', Tahoma, sans-serif",
  consolas: "'Consolas', 'Lucida Console', monospace",
  georgia: "'Georgia', 'Times New Roman', serif",
  "editorial-index": "'Inter', 'Segoe UI', sans-serif",
  trebuchet: "'Trebuchet MS', Verdana, sans-serif",
  courier: "'Courier New', Courier, monospace",
  pixel: "'Silkscreen', 'Lucida Console', monospace",
};

function getActiveUiFontStack() {
  const key = localStorage.getItem("bibsort_font") || "segoe";
  return window.UI_FONT_STACKS[key] || window.UI_FONT_STACKS.segoe;
}

function applyDitherTheme(themeId, fontName) {
  const palettes = window.DR_PALETTES || {};
  const fallbackId = palettes[themeId] ? themeId : (palettes["cb-light"] ? "cb-light" : "hm-10");
  const pal = palettes[fallbackId] || {
    id: "hm-10",
    code: "DR 10",
    isLight: false,
    bgMain: "#05070A",
    bgPanel: "#0B0E14",
    bgElevated: "#131924",
    bgInput: "#040508",
    textMain: "#CBE7F5",
    textMuted: "#6C8FA3",
    textBright: "#F2FAFF",
    accent: "#9CD8F2",
    accentContrast: "#05070A",
    secondary: "#E62E1B",
    borderHard: "#4A6B7D",
    borderDim: "#1B2633",
  };

  const validFonts = Object.keys(window.UI_FONT_STACKS);
  const font = validFonts.includes(fontName)
    ? fontName
    : (localStorage.getItem("bibsort_font") || "segoe");

  const root = document.documentElement;
  root.setAttribute("data-theme", pal.id);
  root.setAttribute("data-theme-mode", pal.isLight ? "light" : "dark");
  root.setAttribute("data-font", font);

  root.style.setProperty("--font-ui", "'Segoe UI', Tahoma, sans-serif");
  root.style.setProperty("--bg-main", pal.bgMain);
  root.style.setProperty("--bg-panel", pal.bgPanel);
  root.style.setProperty("--bg-elevated", pal.bgElevated);
  root.style.setProperty("--bg-input", pal.bgInput);
  root.style.setProperty("--text-main", pal.textMain);
  root.style.setProperty("--text-muted", pal.textMuted);
  root.style.setProperty("--text-bright", pal.textBright);
  root.style.setProperty("--accent", pal.accent);
  root.style.setProperty("--accent-contrast", pal.accentContrast); root.style.setProperty("--secondary", pal.secondary || pal.accent); root.style.setProperty("--tertiary", pal.tertiary || pal.accent);
  root.style.setProperty("--border-hard", pal.borderHard);
  root.style.setProperty("--border-dim", pal.borderDim);
  root.style.setProperty("--label-glow", "none");

  localStorage.setItem("bibsort_theme", pal.id);
  localStorage.setItem("bibsort_font", font);

  const themeSel = document.getElementById("settings-ui-theme");
  if (themeSel) themeSel.value = pal.id;
  const fontSel = document.getElementById("settings-ui-font");
  if (fontSel) fontSel.value = font;

  
  
  const curSkin = localStorage.getItem("bibsort_ui_skin") || document.getElementById("settings-ui-skin")?.value || "papercraft";
  document.body.classList.toggle("ui-cartographic", curSkin === "cartographic");
  const dgChk = document.getElementById("toggle-canvas-dotgrid");
  if (dgChk) dgChk.checked = localStorage.getItem("bibsort_canvas_dotgrid") === "1";

  if (typeof applyThemeOntologyColors === "function") {
    applyThemeOntologyColors(pal.id);
  }
  if (typeof buildFloatingLabels === "function" && window.graphState) {
    buildFloatingLabels();
  }

  if (typeof executeCombinedFilter === "function" && window.visNodes) {
    executeCombinedFilter();
  }

  if (window.network) {
    window.network.setSize("100%", "100%");
    window.network.redraw();
  }

  if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") {
    renderSidebarMetadata(window.activeSelectedNode);
  }
}

function toggleDitherTheme() {
  const keys = Object.keys(window.DR_PALETTES || { "hm-10": true });
  const current = document.documentElement.getAttribute("data-theme") || "hm-10";
  const idx = keys.indexOf(current);
  const nextId = keys[(idx + 1) % keys.length];
  applyDitherTheme(nextId);
}

function previewVisualAppearance() {
  const theme = document.getElementById("settings-ui-theme")?.value || "cb-light";
  const font = document.getElementById("settings-ui-font")?.value || "segoe";
  const mat = document.getElementById("settings-node-material")?.value;
  if (mat && window.BIBSORT_VISUAL?.nodes) {
    window.BIBSORT_VISUAL.nodes.material = mat;
    localStorage.setItem("bibsort_node_material", mat);
  }
  applyDitherTheme(theme, font);
}

function switchSettingsTab(tabName) {
  const isDisplay = tabName === "display";
  const dispBody = document.getElementById("settings-tab-display");
  const cfgBody = document.getElementById("settings-tab-configure");
  const dispBtn = document.getElementById("tab-btn-display");
  const cfgBtn = document.getElementById("tab-btn-configure");

  if (dispBody) dispBody.classList.toggle("hidden", !isDisplay);
  if (cfgBody) cfgBody.classList.toggle("hidden", isDisplay);

  if (dispBtn) {
    dispBtn.style.background = isDisplay ? "var(--accent)" : "transparent";
    dispBtn.style.color = isDisplay ? "var(--accent-contrast)" : "var(--text-main)";
  }
  if (cfgBtn) {
    cfgBtn.style.background = !isDisplay ? "var(--accent)" : "transparent";
    cfgBtn.style.color = !isDisplay ? "var(--accent-contrast)" : "var(--text-main)";
  }
}

window.addEventListener("resize", () => {
  if (window.network) {
    window.network.setSize("100%", "100%");
    window.network.redraw();
  }
});

window.addEventListener("DOMContentLoaded", () => {
  const savedTheme = localStorage.getItem("bibsort_theme") || "hm-10";
  const savedFont = localStorage.getItem("bibsort_font") || "archival-trio";
  applyDitherTheme(savedTheme, savedFont);
});
window.toggleCanvasDotGrid = function (enabled) {
  localStorage.setItem("bibsort_canvas_dotgrid", enabled ? "1" : "0");
  if (window.network) window.network.redraw();
};

const _origApplyUiSkin = window.applyUiSkin;
window.applyUiSkin = function (skin) {
  document.body.classList.toggle("ui-cartographic", skin === "cartographic");
  if (typeof _origApplyUiSkin === "function") {
    _origApplyUiSkin(skin === "cartographic" ? "hifi" : skin);
  }
  localStorage.setItem("bibsort_ui_skin", skin);
  const sel = document.getElementById("settings-ui-skin");
  if (sel) sel.value = skin;
};





