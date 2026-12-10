window.graphState = null;
window.network = null;
window.visNodes = null;
window.visEdges = null;
window.activeSelectedNode = null;

function applyGraphState(payload, fitCamera = true) {
  window.graphState = payload;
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
        stabilization: { iterations: 400, fit: true },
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
    setTimeout(() => {
      if (window.network) {
        window.network.setSize("100%", "100%");
        window.network.fit({ animation: false });
      }
    }, 80);

    attachNetworkEventHandlers();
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

    if (addedIds.length && typeof registerNodeSpawns === "function") {
      registerNodeSpawns(addedIds, true);
    }

    const incomingEdgeIds = new Set(cleanEdges.map((e) => e.id));
    const toRemoveEdges = window.visEdges.getIds().filter((id) => !incomingEdgeIds.has(id));
    if (toRemoveEdges.length) window.visEdges.remove(toRemoveEdges);
    window.visEdges.update(cleanEdges);

    if (fitCamera) window.network.fit({ animation: true });
  }

  if (typeof syncTimelineBounds === "function") syncTimelineBounds();
  buildFloatingLabels();
  executeCombinedFilter();
  requestAnimationFrame(() => {
    executeCombinedFilter();
    if (window.network) window.network.redraw();
  });
    if (typeof syncTimelineBounds === "function") syncTimelineBounds();
  buildFloatingLabels();
  executeCombinedFilter();
  requestAnimationFrame(() => {
    executeCombinedFilter();
    if (window.network) window.network.redraw();
  });
  if (typeof refreshHistoryButtons === "function") refreshHistoryButtons();
}









