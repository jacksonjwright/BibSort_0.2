window.BIBSORT_VISUAL = {
  nodes: {
    material: "standard",
    baseSize: 13,
    citationScale: 0.14,
    citationExponent: 0.65,
    maxSize: 30,
    fillOpacity: 0.48,       // Break 2: 50% Checkerboard Crosshatch
    focusedFillOpacity: 0.96,// Break 4: Solid Highlight Core
    dimmedFillOpacity: 0.18, // Break 1: Dimmed Ghost Stipple
    borderOpacity: 0.88
  },
      edges: {
    baseWidth: 1.0,
    weightWidthSlope: 2.0,
    maxWidth: 9.0,
    selectedMinWidth: 2.6,
    baseOpacity: 0.08,
    weightOpacitySlope: 0.035,
    maxOpacity: 0.24,
    dimmedOpacity: 0.05,
    selectedOpacity: 0.56
  },
  labels: {
    baseOpacity: 0.90,
    activeOpacity: 1.0,
    dimmedOpacity: 0.16,
    minFontSize: 11,
    maxFontSize: 34,
    fontBase: 8,
    fontScaleFactor: 1.9,
    stackSpacingPx: 22
  },
  ellipses: {
    strokeWidth: 1.2,
    dashPattern: [3, 3],
    opacity: 0.90,
    padX: 24,
    padY: 20,
    minRx: 38,
    minRy: 32
  },
  nodeHighlightRing: {
    extraRadius: 5,
    strokeWidth: 1.0,
    dashPattern: [3, 3]
  },
  screenDither: {
    enabled: false,
    pixelSize: 1
  }
};








