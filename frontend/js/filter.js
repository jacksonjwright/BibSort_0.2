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

    if (tagMatch && textMatch) {
      matchedIds.add(meta.id);
    }
  });
  const focusNodeId = window.activeSelectedNode;
  const directNeighbors = new Set();
  if (focusNodeId) {
    directNeighbors.add(focusNodeId);
    window.visEdges.get().forEach((e) => {
      if (e.is_anchor_edge) return;
      if (e.from === focusNodeId) directNeighbors.add(e.to);
      if (e.to === focusNodeId) directNeighbors.add(e.from);
    });
  }

  const nodeUpdates = [];
  window.visNodes.get().forEach((n) => {
    if (n.is_anchor) return;
    const meta = metadata[n.id];
    const baseColor = meta ? meta.primary_color : "#64748b";

    let isHighlighted = true;
    if (hasFilter && !matchedIds.has(n.id)) isHighlighted = false;
    if (focusNodeId && !directNeighbors.has(n.id)) isHighlighted = false;

    const isFocused = focusNodeId === n.id;
    const isNeighbor = Boolean(focusNodeId) && !isFocused && directNeighbors.has(n.id);

    const fillAlpha = !isHighlighted
      ? ncfg.dimmedFillOpacity
      : (isFocused ? ncfg.focusedFillOpacity : (isNeighbor ? 0.74 : ncfg.fillOpacity));

    // Crisp 2px rim around every node (full intensity on active/resting nodes, legible 0.52 rim on dimmed nodes)
    const borderAlpha = !isHighlighted ? 0.52 : 1.0;
    const labelAlpha = isHighlighted ? 1.0 : 0.25;

    nodeUpdates.push({
      id: n.id,
      size: computeConfiguredNodeSize(meta),
      opacity: 1.0,
      borderWidth: Math.min(3.2, 2.0 / Math.max(0.55, window.network ? window.network.getScale() : 1.0)),
      borderWidthSelected: Math.min(3.2, 2.0 / Math.max(0.55, window.network ? window.network.getScale() : 1.0)),
      color: {
        background: hexToRgba(baseColor, fillAlpha),
        border: hexToRgba(baseColor, borderAlpha),
        highlight: {
          background: hexToRgba(baseColor, ncfg.focusedFillOpacity),
          border: baseColor,
        },
        hover: {
          background: hexToRgba(baseColor, 0.78),
          border: baseColor,
        },
      },
      font: getActiveNodeFontSpec(labelAlpha),
    });
  });
  window.visNodes.update(nodeUpdates);

  if (typeof renderStyledEdges === "function") {
    renderStyledEdges(hasFilter ? matchedIds : null);
  }
  if (typeof updateFloatingLabelVisualStates === "function") {
    updateFloatingLabelVisualStates(selectedTreeTags);
  }
}





