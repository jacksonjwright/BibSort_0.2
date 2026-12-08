function attachNetworkEventHandlers() {
  if (!window.network) return;

  window.network.on("click", (params) => {
    if (params.nodes.length > 0) {
      const clickedId = params.nodes[0];
      window.activeSelectedNode = clickedId;
      window.activeInspectedTag = null;
      window.activeInspectedEdgeId = null;
      renderSidebarMetadata(clickedId);
    } else if (params.edges && params.edges.length > 0) {
      const clickedEdgeId = params.edges[0];
      if (typeof renderSidebarEdgeView === "function") {
        renderSidebarEdgeView(clickedEdgeId);
      }
    } else {
      window.activeSelectedNode = null;
      window.activeInspectedTag = null;
      window.activeInspectedEdgeId = null;
      if (window.selectedTreeTags && window.selectedTreeTags.size > 0) {
        window.selectedTreeTags.clear();
        if (typeof syncTreeCheckboxes === "function") syncTreeCheckboxes();
        if (typeof updateTreeTriggerLabel === "function") updateTreeTriggerLabel();
      }
      renderSidebarMetadata(null);
    }
    executeCombinedFilter();
  });

  window.network.on("hoverNode", (params) => {
    window._hoveredNodeId = params.node;
    window.network.redraw();
  });

  window.network.on("blurNode", () => {
    window._hoveredNodeId = null;
    window.network.redraw();
  });

  window.network.on("beforeDrawing", (ctx) => {
    if (typeof renderDitherIllumination === "function") {
      renderDitherIllumination(ctx);
    }
  });

  window.network.on("afterDrawing", (ctx) => {
    if (typeof renderDitheredNodes === "function") {
      renderDitheredNodes(ctx);
    }
    if (typeof slideFloatingOverlayLabels === "function") {
      slideFloatingOverlayLabels();
    }
  });

  window.network.on("viewChanged", slideFloatingOverlayLabels);
}

function adjustNetworkPhysicsRuntime() {
  if (!window.network) return;
  const grav = parseInt(document.getElementById("physics-gravity").value, 10);
  const dist = parseInt(document.getElementById("physics-distance").value, 10);
  const dampPct = parseInt(document.getElementById("physics-damping").value, 10);
  const damp = dampPct / 100;

  document.getElementById("val-gravity").textContent = grav;
  document.getElementById("val-distance").textContent = dist;
  document.getElementById("val-damping").textContent = dampPct === 100 ? "100%" : damp.toFixed(2);

  if (dampPct >= 100) {
    window.network.stopSimulation();
    slideFloatingOverlayLabels();
    return;
  }

  window.network.setOptions({
    physics: {
      forceAtlas2Based: {
        gravitationalConstant: grav,
        springLength: dist,
        damping: damp,
      },
      minVelocity: damp >= 0.8 ? 4.0 : 2.2,
    },
  });
  window.network.startSimulation();
}
