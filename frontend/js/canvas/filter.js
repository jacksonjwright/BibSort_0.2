window._frozenLayerCoords = window._frozenLayerCoords || {};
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

    const surfSt = window._surfLayersState;
    const layers = surfSt?.layers || [];
    const activeSurfId = surfSt?.activeLayerId || "root";
    const ancestorChain = activeSurfId === "root"
      ? []
      : (typeof window.getSurfAncestorChain === "function" ? window.getSurfAncestorChain(activeSurfId) : [activeSurfId]);
    const immediateParentId = ancestorChain.length >= 2 ? ancestorChain[ancestorChain.length - 2] : (ancestorChain.length === 1 ? "root" : null);

    const activeSurfEdgeNodes = new Set();
    if (activeSurfId !== "root") {
      const targetRat = `SurfLayer:${activeSurfId}`;
      (window.graphState?.edges || []).forEach((e) => {
        if (String(e.stance_rationale || "") === targetRat) {
          activeSurfEdgeNodes.add(String(e.from));
          activeSurfEdgeNodes.add(String(e.to));
        }
      });
    }

    const nodeLayerIds = (meta?.tags || [])
      .filter((t) => String(t).startsWith("#Meta:SurfLayer:"))
      .map((t) => String(t).slice("#Meta:SurfLayer:".length));
    const hasRealCuratedTags = (meta?.tags || []).some((t) => !String(t).startsWith("#Meta:"));
    const isBaseNode = hasRealCuratedTags || nodeLayerIds.length === 0;

    let isVisibleInLayerStack = true;
    let isActivePaneNode = true;
    if (layers.length > 0) {
      if (activeSurfId === "root") {
        isVisibleInLayerStack = isBaseNode;
        isActivePaneNode = isBaseNode;
      } else {
        const activeLayerObj = layers.find((l) => l.id === activeSurfId);
        const inActive = Boolean(
          activeLayerObj?.nodeIds?.has(String(n.id)) || activeLayerObj?.nodeIds?.has(n.id) || String(activeLayerObj?.anchorId || "") === String(n.id) ||
          nodeLayerIds.includes(activeSurfId) ||
          activeSurfEdgeNodes.has(String(n.id))
        );
        const inAncestorPane = immediateParentId === "root" ? isBaseNode : (immediateParentId ? nodeLayerIds.includes(immediateParentId) : false);
        isVisibleInLayerStack = inActive;
        isActivePaneNode = inActive;
      }
    }
    const isFrozenLowerPane = isVisibleInLayerStack && !isActivePaneNode;
    if (!isActivePaneNode && window.network && !window._frozenLayerCoords[n.id]) { const curP = window.network.getPositions([n.id])[n.id]; if (curP && Number.isFinite(curP.x)) window._frozenLayerCoords[n.id] = { x: curP.x, y: curP.y }; } else if (isActivePaneNode && activeSurfId === "root") { delete window._frozenLayerCoords[n.id]; }
    let isHighlighted = inTimeWindow && isActivePaneNode;
    if (hasFilter && !matchedIds.has(n.id)) isHighlighted = false;
    if (focusNodeId && !citationNeighbors.has(n.id)) isHighlighted = false;

    const paneScale = isFrozenLowerPane ? 0.13 : 1.0;
    const fillAlpha = paneScale * (isFocused
      ? ncfg.focusedFillOpacity
      : (isCitNeighbor
          ? ncfg.fillOpacity
          : (isOntNeighbor
              ? 0.18
              : (!isHighlighted ? (inTimeWindow ? 0.05 : 0.025) : ncfg.fillOpacity))));

    const borderAlpha = paneScale * ((isFocused || isCitNeighbor || (!focusNodeId && isHighlighted))
      ? 1.0
      : (!inTimeWindow ? 0.08 : (isOntNeighbor ? 0.36 : 0.14)));
    const labelAlpha = !isActivePaneNode
      ? 0
      : ((isFocused || isCitNeighbor || (!focusNodeId && isHighlighted))
          ? 1.0
          : (isOntNeighbor ? 0.40 : 0.18));

    nodeUpdates.push({
      id: n.id,
      hidden: !isActivePaneNode, _isBlurredUnderlay: isFrozenLowerPane, _underlayColor: baseColor,
      size: isFrozenLowerPane ? Math.max(5, computeConfiguredNodeSize(meta) * 0.85) : computeConfiguredNodeSize(meta), physics: isActivePaneNode, fixed: isActivePaneNode ? false : { x: true, y: true }, ...( !isActivePaneNode && window._frozenLayerCoords[n.id] ? { x: window._frozenLayerCoords[n.id].x, y: window._frozenLayerCoords[n.id].y } : {} ),
      opacity: 1.0,
      borderWidth: (localStorage.getItem("bibsort_node_material") === "luminous-rim" ? 2.6 : Math.min(3.2, 2.0 / Math.max(0.55, window.network ? window.network.getScale() : 1.0))),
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
      _origLabel: (n._origLabel !== undefined ? n._origLabel : (n.label || "")),
      label: isActivePaneNode ? (n._origLabel !== undefined ? n._origLabel : (n.label || "")) : "",
      font: getActiveNodeFontSpec(labelAlpha),
    });
  });

  const _physWasEnabled = Boolean(window.network?.physics?.physicsEnabled);
  if (window.network && _physWasEnabled && !window.activeDraggingAnchorId && !window._surfForceSim) {
    window.network.setOptions({ physics: { enabled: false } });
  }
  window.visNodes.update(nodeUpdates);
  if (window.network && window._frozenLayerCoords) {
    nodeUpdates.forEach((u) => {
      if (!u.physics) {
        const c = window._frozenLayerCoords[u.id];
        if (c && Number.isFinite(c.x)) window.network.moveNode(u.id, c.x, c.y);
      }
    });
  }
  renderStyledEdges(matchedIds);
  if (window.network && _physWasEnabled && !window.activeDraggingAnchorId && !window._surfForceSim) {
    const _wasTicking = Boolean(window.network.physics?.simulationInterval);
    window.network.setOptions({ physics: { enabled: true } });
    if (!_wasTicking) window.network.stopSimulation();
    window.network.redraw();
  }
  if (!window.activeSelectedNode && !window.activeInspectedEdgeId && !window.activeInspectedTag && document.getElementById("all-citations-list-host") && typeof renderSidebarMetadata === "function") {
    renderSidebarMetadata(null);
  }
}






























