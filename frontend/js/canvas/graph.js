window.graphState = null;
window.network = null;
window.visNodes = null;
window.visEdges = null;
window.activeSelectedNode = null;

function _computeNodeDataFingerprint(m) {
  if (!m) return "";
  return JSON.stringify([
    m.title || "",
    m.authors || "",
    m.year || "",
    m.doi || "",
    m.abstract || "",
    m.quotes || "",
    m.pdf_filename || "",
    m.citation_count || 0,
    m.claim_count || 0,
    (m.attachments || []).length,
    [...(m.tags || [])].sort(),
  ]);
}

function applyGraphState(payload, fitCamera = true) {
  const prevMeta = window.graphState?.metadata || null;
  const nextMeta = payload?.metadata || {};
  const changedNodeIds = [];
  if (prevMeta && !fitCamera) {
    for (const [id, m] of Object.entries(nextMeta)) {
      if (_computeNodeDataFingerprint(prevMeta[id]) !== _computeNodeDataFingerprint(m)) {
        changedNodeIds.push(id);
      }
    }
  }
  window.graphState = payload;
  const totalRealNodes = Object.keys(nextMeta).length;
  if (fitCamera && window._unreadEditedNodes) {
    window._unreadEditedNodes.clear();
  } else if (changedNodeIds.length > 0) {
    const isFullRebuild = totalRealNodes >= 4 && changedNodeIds.length >= Math.floor(totalRealNodes * 0.70);
    if (isFullRebuild) {
      if (window._unreadEditedNodes) window._unreadEditedNodes.clear();
      if (typeof registerNodeSpawns === "function") registerNodeSpawns(changedNodeIds, true);
    } else if (typeof markNodesEditedBeacon === "function") {
      markNodesEditedBeacon(changedNodeIds);
    }
  }
  if (typeof populateTagHighlighter === "function") {
    populateTagHighlighter(payload.all_tags || []);
  }

    const activeThemeId = localStorage.getItem("bibsort_theme") || "hm-10";
  if (typeof applyThemeOntologyColors === "function") {
    applyThemeOntologyColors(activeThemeId);
  }

  if (payload.settings?.physics) {
    const p = payload.settings.physics;
    if (p.gravitationalConstant !== undefined) {
      document.getElementById("physics-gravity").value = p.gravitationalConstant;
      document.getElementById("val-gravity").textContent = p.gravitationalConstant;
    }
    if (p.springLength !== undefined) {
      document.getElementById("physics-distance").value = p.springLength;
      document.getElementById("val-distance").textContent = p.springLength;
    }
    if (p.damping !== undefined) {
      const dPct = Math.round(p.damping * 100);
      document.getElementById("physics-damping").value = dPct;
      document.getElementById("val-damping").textContent = dPct === 100 ? "100%" : Number(p.damping).toFixed(2);
    }
  }

  const fontSpec = typeof getActiveNodeFontSpec === "function"
    ? getActiveNodeFontSpec(1.0)
    : { size: 12, face: "'Space Grotesk', sans-serif", align: "center", color: "#f8fafc" };

  const themedNodes = (payload.nodes || []).map((n) => (
    n.is_anchor ? n : { ...n, font: fontSpec }
  ));

  const cleanEdges = (payload.edges || []).map(({ value, ...rest }) => rest);
  window._masterGraphNodes = new Map(themedNodes.map((n) => [String(n.id), { ...n, _origLabel: n.label || "" }]));
  window._masterGraphEdges = cleanEdges.map((e) => ({ ...e }));
  const container = document.getElementById("mynetwork");

  if (!window.network) {
    window.visNodes = new vis.DataSet(themedNodes);
    window.visEdges = new vis.DataSet(cleanEdges);

    const options = {
      nodes: {
        shape: "dot",
        font: fontSpec,
      },
      edges: { smooth: { type: "continuous", roundness: 0.2 }, chosen: false },
      interaction: { selectConnectedEdges: false, hover: true },
      physics: {
        forceAtlas2Based: {
          gravitationalConstant: -100,
          centralGravity: 0.02,
          springLength: 140,
          springConstant: 0.03,
          damping: 0.55,
        },
        maxVelocity: 30,
        minVelocity: 2.2,
        solver: "forceAtlas2Based",
        timestep: 0.35,
        adaptiveTimestep: true,
        stabilization: { iterations: 400, fit: false },
      },
      interaction: { hover: true, navigationButtons: true, tooltipDelay: 0 },
    };

    window.network = new vis.Network(
      container,
      { nodes: window.visNodes, edges: window.visEdges },
      options
    );

    const savedTheme = localStorage.getItem("bibsort_theme") || "dr-10";
    if (typeof applyDitherTheme === "function") applyDitherTheme(savedTheme);
    setTimeout(() => { if (typeof executeCombinedFilter === "function") executeCombinedFilter(); if (window.network) window.network.redraw(); }, 160);
    setTimeout(() => {
      if (window.network) {
        window.network.setSize("100%", "100%");
        window.network.fit({ animation: false });
      }
    }, 80);

    attachNetworkEventHandlers();
    if (window.network && !window.network._viewportAwareFitWrapped) {
      const origFit = window.network.fit.bind(window.network);
      window.network.fit = function (opts = {}) {
        const anim = opts && opts.animation !== undefined ? opts.animation : true;
        const netEl = document.getElementById("mynetwork");
        const allVis = window.visNodes ? window.visNodes.get().filter((n) => !n.hidden && !n.is_anchor) : [];
        if (!netEl || allVis.length === 0) {
          origFit(Object.assign({}, opts, { animation: anim }));
          return;
        }
        const posMap = window.network.getPositions(allVis.map((n) => n.id));
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        allVis.forEach((n) => {
          const p = posMap[n.id];
          if (!p) return;
          const r = Number(n.size || 16) + 24;
          minX = Math.min(minX, p.x - r);
          maxX = Math.max(maxX, p.x + r);
          minY = Math.min(minY, p.y - r);
          maxY = Math.max(maxY, p.y + r);
        });
        if (!Number.isFinite(minX)) {
          origFit(Object.assign({}, opts, { animation: anim }));
          return;
        }
        const sb = document.getElementById("right-sidebar");
        const fb = document.getElementById("filter-bar");
        const nRect = netEl.getBoundingClientRect();
        const sbRect = sb ? sb.getBoundingClientRect() : null;
        const fbRect = fb ? fb.getBoundingClientRect() : null;
        const occludedRight = (sbRect && sbRect.width > 10 && sbRect.left < nRect.right) ? Math.max(0, nRect.right - sbRect.left) : 0;
        const occludedLeft = 44;
        const occludedTop = (fbRect && fbRect.height > 10 && fbRect.bottom > nRect.top) ? Math.max(0, fbRect.bottom - nRect.top) : 44;
        const availW = Math.max(220, nRect.width - occludedRight - occludedLeft);
        const availH = Math.max(200, nRect.height - occludedTop - 24);
        const graphW = Math.max(120, maxX - minX);
        const graphH = Math.max(120, maxY - minY);
        const scale = Math.min(1.6, Math.max(0.18, Math.min(availW / graphW, availH / graphH) * 0.86));
        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        const shiftX = ((occludedRight - occludedLeft) / 2) / scale;
        const shiftY = -(occludedTop / 2) / scale;
        window.network.moveTo({
          position: { x: cx + shiftX, y: cy + shiftY },
          scale: scale,
          animation: anim,
        });
      };

      window.network._viewportAwareFitWrapped = true;
    }
    if (typeof registerNodeSpawns === "function") {
      registerNodeSpawns(themedNodes.map((n) => n.id), true);
    }
  } else {
    const existingIds = new Set(window.visNodes.getIds());
    const incomingNodeIds = new Set(themedNodes.map((n) => n.id));
    if (window.activeSelectedNode && !incomingNodeIds.has(window.activeSelectedNode)) { window.activeSelectedNode = null; }
    const addedIds = themedNodes.filter((n) => !existingIds.has(n.id)).map((n) => n.id);
    const toRemoveNodes = [...existingIds].filter((id) => !incomingNodeIds.has(id));

    if (toRemoveNodes.length) window.visNodes.remove(toRemoveNodes);
    window.visNodes.update(themedNodes);

    if (!window._suppressSpawnDoorbells && addedIds.length && typeof registerNodeSpawns === "function") {
      registerNodeSpawns(addedIds, true);
    }

    const incomingEdgeIds = new Set(cleanEdges.map((e) => e.id));
    const toRemoveEdges = window.visEdges.getIds().filter((id) => !incomingEdgeIds.has(id));
    if (toRemoveEdges.length) window.visEdges.remove(toRemoveEdges);
    window.visEdges.update(cleanEdges);
    if (typeof executeCombinedFilter === "function") executeCombinedFilter();
    if (window.network) window.network.startSimulation();

    if (fitCamera) { window.network.fit({ animation: false }); setTimeout(() => { if (window.network) window.network.fit({ animation: false }); }, 90); setTimeout(() => { if (window.network) window.network.fit({ animation: false }); }, 420); }
    window.network.once("stabilizationIterationsDone", () => { if (window.network && !window.activeDraggingAnchorId) window.network.stopSimulation(); });
  }

  if (typeof syncTimelineBounds === "function") syncTimelineBounds();
  if (typeof window.syncSurfLayersFromGraphPayload === "function") window.syncSurfLayersFromGraphPayload(payload);
  if (typeof applyLayerPhysicsProfile === "function") applyLayerPhysicsProfile(window._surfLayersState?.activeLayerId || "root");
  buildFloatingLabels();
  executeCombinedFilter();
  requestAnimationFrame(() => {
    executeCombinedFilter();
    if (window.network) window.network.redraw();
  });
    if (typeof syncTimelineBounds === "function") syncTimelineBounds();
  if (typeof window.syncSurfLayersFromGraphPayload === "function") window.syncSurfLayersFromGraphPayload(payload);
  if (typeof applyLayerPhysicsProfile === "function") applyLayerPhysicsProfile(window._surfLayersState?.activeLayerId || "root");
  buildFloatingLabels();
  executeCombinedFilter();
  requestAnimationFrame(() => {
    executeCombinedFilter();
    if (window.network) window.network.redraw();
  });
  if (typeof refreshHistoryButtons === "function") refreshHistoryButtons();
  if (!window.activeSelectedNode && !window.activeInspectedEdgeId && !window.activeInspectedTag && typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
}


























