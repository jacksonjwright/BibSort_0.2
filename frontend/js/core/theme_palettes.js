window.DR_PALETTES = {
  "atlas-01": {
    id: "atlas-01",
    code: "AT 01",
    name: "AT 01 // Map of arXiv (Atlas Dark)",
    style: "clean",
    isLight: false,
    bgMain: "#131720",
    bgPanel: "#181D28",
    bgElevated: "#202736",
    bgInput: "#0F131B",
    textMain: "#E2E8F0",
    textMuted: "#8B98B0",
    textBright: "#F8FAFC",
    accent: "#38BDF8",
    accentContrast: "#090D16",
    secondary: "#1E293B",
    tertiary: "#94A3B8",
    borderHard: "#334155",
    borderDim: "#232B3B",
    clusterColors: ["#C084FC", "#FACC15", "#2DD4BF", "#FB7185", "#38BDF8", "#FB923C", "#818CF8", "#34D399"],
  },
  "hm-10": {
    id: "hm-10",
    code: "HM 10",
    name: "HM 10 // Nanga Parbat (Night)",
    style: "dual_grid", // Tight red + ice dual-channel Bayer grid
    isLight: false,
    bgMain: "#05070C",
    bgPanel: "#090D18",
    bgElevated: "#10172A",
    bgInput: "#04060A",
    textMain: "#C8D5E8",
    textMuted: "#6B80A3",
    textBright: "#F2F7FF",
    accent: "#E32636",       // Killer Red (primary buttons)
    accentContrast: "#FFFFFF",
    secondary: "#13295C",    // Damar Navy (secondary surfaces/badges)
    tertiary: "#C8D5E8",     // Moonlight (borders & highlights)
    borderHard: "#E32636",
    borderDim: "#1B294A",
    clusterColors: ["#E32636", "#C8D5E8", "#3B6EF5", "#F87171", "#93C5FD", "#FCA5A5", "#60A5FA", "#E2E8F0"],
  },
  "hm-09": {
    id: "hm-09",
    code: "HM 09",
    name: "HM 09 // Dhaulagiri (Dusk)",
    style: "contour", // High-contrast topographic threshold & ink lines
    isLight: true,
    bgMain: "#F3EFF2",
    bgPanel: "#FAF8F9",
    bgElevated: "#E8E1E6",
    bgInput: "#FFFFFF",
    textMain: "#16141C",
    textMuted: "#5E5668",
    textBright: "#0B0A0E",
    accent: "#16141C",       // Earth Shadow
    accentContrast: "#F3EFF2",
    secondary: "#8C587A",    // Belt of Venus
    tertiary: "#E5A3B8",     // Dusk Pink
    borderHard: "#8C587A",
    borderDim: "#CFC4CC",
    clusterColors: ["#16141C", "#8C587A", "#D9779B", "#4C3B59", "#B86B8B", "#2E2738", "#9D5C82", "#6D597A"],
  },
  "hm-08": {
    id: "hm-08",
    code: "HM 08",
    name: "HM 08 // Annapurna (Golden Hour)",
    style: "warm_halftone", // Tight harvest amber + terrace earth dither
    isLight: false,
    bgMain: "#080604",
    bgPanel: "#120D08",
    bgElevated: "#1F160D",
    bgInput: "#050402",
    textMain: "#F5DEB3",
    textMuted: "#B88A44",
    textBright: "#FFF8EB",
    accent: "#F2A922",       // Rich Gold
    accentContrast: "#080604",
    secondary: "#A66A14",    // Terrace Earth
    tertiary: "#E08E1B",     // Harvest Amber
    borderHard: "#F2A922",
    borderDim: "#3D2912",
    clusterColors: ["#F2A922", "#E08E1B", "#FDE047", "#D97706", "#F5DEB3", "#FBBF24", "#B45309", "#FCD34D"],
  },
  "hm-07": {
    id: "hm-07",
    code: "HM 07",
    name: "HM 07 // Manaslu (Afternoon)",
    style: "crosshatch", // Tight 1px Bayer crosshatch & lilac screen
    isLight: true,
    bgMain: "#F2F0F7",
    bgPanel: "#F9F8FC",
    bgElevated: "#E5E1F0",
    bgInput: "#FFFFFF",
    textMain: "#262338",
    textMuted: "#625D80",
    textBright: "#141221",
    accent: "#4E469C",       // Spirit Violet
    accentContrast: "#FFFFFF",
    secondary: "#7B74B8",    // Afternoon Lilac
    tertiary: "#262338",     // Soul Ink
    borderHard: "#4E469C",
    borderDim: "#C9C3DE",
    clusterColors: ["#4E469C", "#7B74B8", "#262338", "#6366F1", "#8B5CF6", "#4338CA", "#A5B4FC", "#312E81"],
  },
  "hm-06": {
    id: "hm-06",
    code: "HM 06",
    name: "HM 06 // Shishapangma (Noon)",
    style: "halftone_screen", // Crisp ordered halftone dot screen
    isLight: true,
    bgMain: "#F5F2EA",
    bgPanel: "#FBF9F4",
    bgElevated: "#EAE4D5",
    bgInput: "#FFFFFF",
    textMain: "#211B13",
    textMuted: "#6E6250",
    textBright: "#0F0C08",
    accent: "#16489C",       // Noon Azure
    accentContrast: "#FFFFFF",
    secondary: "#B89348",    // Plateau Ochre
    tertiary: "#211B13",     // Yak Wool
    borderHard: "#16489C",
    borderDim: "#CFC6B2",
    clusterColors: ["#16489C", "#B89348", "#211B13", "#2563EB", "#D97706", "#1D4ED8", "#92400E", "#3B82F6"],
  },
  "hm-05": {
    id: "hm-05",
    code: "HM 05",
    name: "HM 05 // Cho Oyu (Late Morning)",
    style: "ascii_stream", // Dense horizontal ASCII matrix stream
    isLight: false,
    bgMain: "#040A0B",
    bgPanel: "#081417",
    bgElevated: "#0E2328",
    bgInput: "#030708",
    textMain: "#BCE3E6",
    textMuted: "#568C94",
    textBright: "#F0FCFD",
    accent: "#1FA6B8",       // Turquoise Goddess
    accentContrast: "#040A0B",
    secondary: "#136878",    // Glacier Teal
    tertiary: "#BCE3E6",     // Ice Light
    borderHard: "#1FA6B8",
    borderDim: "#14373E",
    clusterColors: ["#1FA6B8", "#5EEAD4", "#38BDF8", "#2DD4BF", "#BCE3E6", "#06B6D4", "#67E8F9", "#0EA5E9"],
  },
  "hm-04": {
    id: "hm-04",
    code: "HM 04",
    name: "HM 04 // Everest (Mid-Morning)",
    style: "mosaic_blocks", // Sharp crisp 2x2 / 3x3 pixel blocks
    isLight: true,
    bgMain: "#F3F5F8",
    bgPanel: "#FAFBFD",
    bgElevated: "#E4E8F0",
    bgInput: "#FFFFFF",
    textMain: "#0E1C36",
    textMuted: "#55688A",
    textBright: "#060D1A",
    accent: "#1D56B8",       // Jet Stream
    accentContrast: "#FFFFFF",
    secondary: "#B89F72",    // Banded Limestone
    tertiary: "#0E1C36",     // Stratosphere
    borderHard: "#1D56B8",
    borderDim: "#C4CDDE",
    clusterColors: ["#1D56B8", "#B89F72", "#0E1C36", "#2563EB", "#D97706", "#3B82F6", "#92400E", "#1E40AF"],
  },
  "hm-03": {
    id: "hm-03",
    code: "HM 03",
    name: "HM 03 // Lhotse (Early Morning)",
    style: "blue_scanline", // Tight horizontal engraved scanlines
    isLight: false,
    bgMain: "#050811",
    bgPanel: "#090F1F",
    bgElevated: "#111C38",
    bgInput: "#04060D",
    textMain: "#EAE1C8",
    textMuted: "#768CC2",
    textBright: "#FFFDF7",
    accent: "#2858B8",       // Morning Cobalt
    accentContrast: "#FFFFFF",
    secondary: "#8FA8DE",    // Thin Air
    tertiary: "#EAE1C8",     // Lhotse Light
    borderHard: "#2858B8",
    borderDim: "#1B2C57",
    clusterColors: ["#4B7FE8", "#EAE1C8", "#8FA8DE", "#60A5FA", "#FDE68A", "#93C5FD", "#3B82F6", "#FEF3C7"],
  },
  "hm-02": {
    id: "hm-02",
    code: "HM 02",
    name: "HM 02 // Makalu (Sunrise)",
    style: "ink_threshold", // Sharp 1-bit Makalu black + ember threshold
    isLight: true,
    bgMain: "#F6F1EC",
    bgPanel: "#FCF9F6",
    bgElevated: "#EBE2D8",
    bgInput: "#FFFFFF",
    textMain: "#140D0B",
    textMuted: "#6E584F",
    textBright: "#080504",
    accent: "#D94814",       // Sunrise Ember
    accentContrast: "#FFFFFF",
    secondary: "#140D0B",    // Makalu Black
    tertiary: "#F29F38",     // Granite Ash
    borderHard: "#D94814",
    borderDim: "#D4C6B8",
    clusterColors: ["#D94814", "#140D0B", "#F29F38", "#EA580C", "#B45309", "#DC2626", "#D97706", "#7C2D12"],
  },
  "hm-01": {
    id: "hm-01",
    code: "HM 01",
    name: "HM 01 // Kangchenjunga (Pre-Dawn)",
    style: "sand_grain", // Ultra-fine 1px ordered sand-grain stipple
    isLight: false,
    bgMain: "#08060C",
    bgPanel: "#110D19",
    bgElevated: "#1C1529",
    bgInput: "#050408",
    textMain: "#F7D39C",
    textMuted: "#9E788A",
    textBright: "#FFF6E5",
    accent: "#E88278",       // Alpenglow Rose
    accentContrast: "#08060C",
    secondary: "#8C3B58",    // Valley Night
    tertiary: "#F7D39C",     // First Gold
    borderHard: "#E88278",
    borderDim: "#33223D",
    clusterColors: ["#E88278", "#F7D39C", "#B84A6F", "#FDBA74", "#F472B6", "#FDE68A", "#FB7185", "#FCD34D"],
  },
};

window.DR_PALETTES["cb-dark"] = {
  id: "cb-dark",
  code: "CB DARK",
  name: "Colorblind Safe // High-Contrast Dark (Okabe-Ito)",
  style: "dual_grid",
  isLight: false,
  bgMain: "#050608",
  bgPanel: "#0B0D12",
  bgElevated: "#131720",
  bgInput: "#040507",
  textMain: "#E2E8F0",
  textMuted: "#8B9BB4",
  textBright: "#FFFFFF",
  accent: "#56B4E9",       // Sky Blue (Deuteranopia/Protanopia distinct)
  accentContrast: "#050608",
  secondary: "#E69F00",    // Amber Orange
  tertiary: "#F0E442",     // High-Luminance Yellow
  borderHard: "#56B4E9",
  borderDim: "#1E293B",
  clusterColors: ["#56B4E9", "#E69F00", "#F0E442", "#CC79A7", "#009E73", "#D55E00", "#0072B2", "#94A3B8"],
};

window.DR_PALETTES["cb-light"] = {
  id: "cb-light",
  code: "CB LIGHT",
  name: "Colorblind Safe // High-Contrast Light (Okabe-Ito)",
  style: "halftone_screen",
  isLight: true,
  bgMain: "#F6F6F4",
  bgPanel: "#FFFFFF",
  bgElevated: "#EAEAE6",
  bgInput: "#FFFFFF",
  textMain: "#111827",
  textMuted: "#4B5563",
  textBright: "#030712",
  accent: "#0072B2",       // Deep Okabe-Ito Blue
  accentContrast: "#FFFFFF",
  secondary: "#D55E00",    // Vermilion Orange
  tertiary: "#009E73",     // Bluish Green
  borderHard: "#0072B2",
  borderDim: "#CBD5E1",
  clusterColors: ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00", "#56B4E9", "#111827", "#64748B"],
};

function _hexToHsl(hex) {
  const clean = (hex || "#3b82f6").replace("#", "");
  const num = parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

function _hslToHex(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(18, Math.min(96, s)) / 100;
  const lig = Math.max(22, Math.min(84, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0, g = 0, b = 0;
  if (hue < 60) { r = c; g = x; }
  else if (hue < 120) { r = x; g = c; }
  else if (hue < 180) { g = c; b = x; }
  else if (hue < 240) { g = x; b = c; }
  else if (hue < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// Generates an unlimited theme-matched ontology palette:
// 1. Theme vibrant anchors -> 2. Square (+90/180/270 deg) harmonies -> 3. Tailwind tint/shade steps
window.applyThemeOntologyColors = function (themeId) {
  if (!window.graphState) return;
  const pal = window.DR_PALETTES?.[themeId] || window.DR_PALETTES?.["hm-10"];
  if (!pal) return;

  // Colorblind modes strictly lock to their validated Okabe-Ito 8-color bank
  const isColorblind = themeId === "cb-dark" || themeId === "cb-light";
  const anchors = [pal.accent, pal.secondary, pal.tertiary].filter(Boolean);
  const pool = [...(pal.clusterColors || anchors)];

  if (!isColorblind) {
    // Expand with Square (+90, +180, +270) harmonies from primary accent
    const baseHsl = _hexToHsl(pal.accent);
    const targetL = pal.isLight ? 42 : 62;
    const targetS = Math.max(55, baseHsl.s);
    [90, 180, 270].forEach((offset) => {
      pool.push(_hslToHex(baseHsl.h + offset, targetS, targetL));
    });

    // Expand with Tailwind-style tint & shade variations across the pool
    const basePool = [...pool];
    basePool.forEach((hex) => {
      const { h, s, l } = _hexToHsl(hex);
      pool.push(_hslToHex(h, s * 0.85, pal.isLight ? l - 11 : l + 13));
      pool.push(_hslToHex(h, s * 0.92, pal.isLight ? l + 12 : l - 12));
    });
  }

  // Sort ontology tags by paper frequency so the biggest clusters get the main vibrant theme colors first
  const metadata = window.graphState.metadata || {};
  const tagCounts = {};
  Object.values(metadata).forEach((m) => {
    (m.tags || []).forEach((t) => {
      if (!t.startsWith("#Meta:")) tagCounts[t] = (tagCounts[t] || 0) + 1;
    });
  });

  const sortedTags = (window.graphState.all_tags || [])
    .filter((t) => !t.startsWith("#Meta:"))
    .sort((a, b) => (tagCounts[b] || 0) - (tagCounts[a] || 0) || a.localeCompare(b));

  const newPalette = { ...(window.graphState.palette || {}) };
  sortedTags.forEach((tag, idx) => {
    newPalette[tag] = pool[idx % pool.length];
  });
  window.graphState.palette = newPalette;

  // Update each source node's primary_color to match its highest-priority theme-harmonized tag
  const AXIS_PRIORITY = { Subject: 0, Domain: 1, Topic: 2, Method: 3, Type: 4 };
  Object.values(metadata).forEach((m) => {
    const tags = (m.tags || []).filter((t) => !t.startsWith("#Meta:"));
    if (tags.length === 0) return;
    tags.sort((a, b) => {
      const axA = a.replace(/^#/, "").split(":")[0];
      const axB = b.replace(/^#/, "").split(":")[0];
      return (AXIS_PRIORITY[axA] ?? 9) - (AXIS_PRIORITY[axB] ?? 9);
    });
    m.primary_color = newPalette[tags[0]] || pool[0];
  });
};


