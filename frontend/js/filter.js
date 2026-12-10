function blendNodeFauxTransparent(fgHex, ratio) {
  const bgHex = typeof window.getCanvasBgHex === "function" ? window.getCanvasBgHex() : "#0f172a";
  if (typeof blendHexOpaque === "function") return blendHexOpaque(bgHex, fgHex, ratio);
  const parse = (h) => {
    const c = String(h || "#000000").replace("#", "").padEnd(6, "0").slice(0, 6);
    const n = parseInt(c, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [r1, g1, b1] = parse(bgHex);
  const [r2, g2, b2] = parse(fgHex);
  const t = Math.max(0, Math.min(1, ratio));
  return "#" + [
    Math.round(r1 * (1 - t) + r2 * t),
    Math.round(g1 * (1 - t) + g2 * t),
    Math.round(b1 * (1 - t) + b2 * t),
  ].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function getActiveNodeFontSpec(opacity = 1.0) {
  return {
    color: "rgba(0,0,0,0)",
    size: 0,
    strokeWidth: 0,
  };
}

function computeConfiguredNodeSize(meta) {
  const ncfg = window.BIBSORT_VISUAL?.nodes || {
    baseSize: 13,
    citationScale: 0.14,
    citationExponent: 0.65,
    maxSize: 30,
  };
  const extCits = Math.max(0, Number(meta?.citation_count || 0));
  const locCits = Math.max(0, Number(meta?.local_citations || 0));
  const impact = extCits + locCits * 25;
  if (impact <= 0) return ncfg.baseSize;
  const scaled = ncfg.baseSize + ncfg.citationScale * Math.pow(impact, ncfg.citationExponent);
  return Math.round(Math.min(ncfg.maxSize, Math.max(ncfg.baseSize, scaled)) * 10) / 10;
}

function executeCombinedFilter() {
  if (!window.visNodes || !window.visEdges || !window.graphState) return;

  const ncfg = window.BIBSORT_VISUAL?.nodes || {
    fillOpacity: 0.48,
    focusedFillOpacity: 0.96,
    dimmedFillOpacity: 0.18,
    borderOpacity: 1.0,
  };

  const selectedTreeTags = window.selectedTreeTags || new Set();
  const field = document.getElementById("search-field")?.value || "all";
  const query = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  const hasFilter = selectedTreeTags.size > 0 || query.length > 0;

  const metadata = window.graphState.metadata || {};
  const matchedIds = new Set();

  Object.values(metadata).forEach((meta) => {
    const tagMatch = selectedTreeTags.size === 0 || (meta.tags || []).some((t) => selectedTreeTags.has(t));
    let textMatch = true;
    if (query.length > 0) {
      let haystack = "";
      if (field === "authors") haystack = meta.authors;
      else if (field === "title") haystack = meta.title;
      else if (field === "abstract") haystack = `${meta.abstract} ${meta.generated_summary}`;
      else if (field === "notes") haystack = `${meta.notes} ${meta.quotes}`;
      else haystack = `${meta.authors} ${meta.title} ${meta.abstract} ${meta.generated_summary} ${meta.notes} ${meta.quotes}`;
      textMatch = haystack.toLowerCase().includes(query);
    }

    const win = typeof getActiveTimelineWindow === "function" ? getActiveTimelineWindow() : null;
    const pubYear = parseInt(String(meta?.year || "").slice(0, 4), 10);
    const yearMatch = !win || !Number.isFinite(pubYear) || (pubYear >= win.start && pubYear <= win.end);

    if (tagMatch && textMatch && yearMatch) {
      matchedIds.add(meta.id);
    }
  });

  const focusNodeId = window.activeSelectedNode;
  const citationNeighbors = new Set();
  const ontologyNeighbors = new Set();
  if (focusNodeId) {
    citationNeighbors.add(focusNodeId);
    window.visEdges.get().forEach((e) => {
      if (e.is_anchor_edge) return;
      const isCit = e.is_directed_citation === true || e.is_directed_citation === 1 || e.arrows === "to";
      const other = e.from === focusNodeId ? e.to : (e.to === focusNodeId ? e.from : null);
      if (!other) return;
      if (isCit) {
        citationNeighbors.add(other);
      } else {
        ontologyNeighbors.add(other);
      }
    });
  }

  const nodeUpdates = [];
  window.visNodes.get().forEach((n) => {
    if (n.is_anchor) return;
    const meta = metadata[n.id];
    const rawBaseColor = meta ? meta.primary_color : "#64748b";
    const baseColor = typeof window.adaptGraphElementColorForTheme === "function" ? window.adaptGraphElementColorForTheme(rawBaseColor) : rawBaseColor;

    const isFocused = focusNodeId === n.id;
    const isCitNeighbor = Boolean(focusNodeId) && !isFocused && citationNeighbors.has(n.id);
    const isOntNeighbor = Boolean(focusNodeId) && !isFocused && !isCitNeighbor && ontologyNeighbors.has(n.id);

    const win = typeof getActiveTimelineWindow === "function" ? getActiveTimelineWindow() : null;
    const nYear = parseInt(String(meta?.year || "").slice(0, 4), 10);
    const inTimeWindow = !win || !Number.isFinite(nYear) || (nYear >= win.start && nYear <= win.end);

    let isHighlighted = inTimeWindow;
    if (hasFilter && !matchedIds.has(n.id)) isHighlighted = false;
    if (focusNodeId && !citationNeighbors.has(n.id)) isHighlighted = false;

    const fillAlpha = isFocused
      ? ncfg.focusedFillOpacity
      : (isCitNeighbor
          ? ncfg.fillOpacity
          : (isOntNeighbor
              ? 0.18
              : (!isHighlighted ? (inTimeWindow ? 0.05 : 0.025) : ncfg.fillOpacity)));

    const borderAlpha = (isFocused || isCitNeighbor || (!focusNodeId && isHighlighted))
      ? 1.0
      : (!inTimeWindow ? 0.08 : (isOntNeighbor ? 0.36 : 0.14));
    const labelAlpha = (isFocused || isCitNeighbor || (!focusNodeId && isHighlighted))
      ? 1.0
      : (isOntNeighbor ? 0.40 : 0.18);

    nodeUpdates.push({
      id: n.id,
      size: computeConfiguredNodeSize(meta),
      opacity: 1.0,
      borderWidth: Math.min(3.2, 2.0 / Math.max(0.55, window.network ? window.network.getScale() : 1.0)),
      borderWidthSelected: Math.min(3.2, 2.0 / Math.max(0.55, window.network ? window.network.getScale() : 1.0)),
      color: {
        background: (focusNodeId && !isFocused && !isCitNeighbor)
          ? hexToRgba(baseColor, 0.10)
          : blendNodeFauxTransparent(baseColor, fillAlpha),
        border: (focusNodeId && !isFocused && !isCitNeighbor)
          ? hexToRgba(baseColor, 0.24)
          : blendNodeFauxTransparent(baseColor, borderAlpha),
        highlight: {
          background: blendNodeFauxTransparent(baseColor, ncfg.focusedFillOpacity),
          border: baseColor,
        },
        hover: {
          background: blendNodeFauxTransparent(baseColor, 0.78),
          border: baseColor,
        },
      },
      font: getActiveNodeFontSpec(labelAlpha),
    });
  });

  window.visNodes.update(nodeUpdates);
  renderStyledEdges(matchedIds);
}







