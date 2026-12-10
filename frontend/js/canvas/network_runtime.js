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
    if (typeof scheduleFullScreenDither === "function") {
      scheduleFullScreenDither();
    }
    if (typeof slideFloatingOverlayLabels === "function") {
      slideFloatingOverlayLabels();
    }
  });

  window.network.on("viewChanged", slideFloatingOverlayLabels);

  window.network.on("oncontext", (params) => {
    if (params.event && typeof params.event.preventDefault === "function") {
      params.event.preventDefault();
    }
    const domPt = params.pointer && params.pointer.DOM;
    if (!domPt) return;
    const hitNode = window.network.getNodeAt(domPt);
    if (hitNode && String(hitNode) === String(window.activeSelectedNode)) {
      window.activeSelectedNode = null;
      window.network.unselectAll();
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      return;
    }
    const hitEdge = !hitNode ? window.network.getEdgeAt(domPt) : null;
    if (hitEdge && String(hitEdge) === String(window.activeInspectedEdgeId)) {
      window.activeInspectedEdgeId = null;
      window.network.unselectAll();
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      return;
    }
    if (!hitNode && !hitEdge) {
      const searchEl = document.getElementById("search-input");
      const fieldEl = document.getElementById("search-field");
      if (searchEl && searchEl.value.trim().length > 0) {
        searchEl.value = "";
        if (fieldEl) fieldEl.value = "all";
        if (typeof executeCombinedFilter === "function") executeCombinedFilter();
        if (typeof showToast === "function") showToast("Cleared library filter.", 2000);
      }
    }
  });
}

window._physicsTarget = { grav: -100, dist: 140, damp: 0.55, maxVel: 14 };
window._physicsCurrent = { grav: -100, dist: 140 };
window._physicsRampRaf = null;

function adjustNetworkPhysicsRuntime() {
  if (!window.network) return;
  const grav = parseInt(document.getElementById("physics-gravity").value, 10);
  const dist = parseInt(document.getElementById("physics-distance").value, 10);
  const dampPct = parseInt(document.getElementById("physics-damping").value, 10);
  const maxVel = parseInt(document.getElementById("physics-maxvel")?.value || "14", 10);
  const damp = dampPct / 100;

  document.getElementById("val-gravity").textContent = grav;
  document.getElementById("val-distance").textContent = dist;
  document.getElementById("val-damping").textContent = dampPct === 100 ? "100%" : damp.toFixed(2);
  const mvEl = document.getElementById("val-maxvel");
  if (mvEl) mvEl.textContent = maxVel;

  if (dampPct >= 100) {
    if (window._physicsRampRaf) cancelAnimationFrame(window._physicsRampRaf);
    window._physicsRampRaf = null;
    window.network.stopSimulation();
    window.network.setOptions({ physics: { enabled: false } });
    slideFloatingOverlayLabels();
    return;
  }

  window._physicsTarget = { grav, dist, damp, maxVel };
  if (window._physicsRampRaf) return;

  function stepPhysicsRamp() {
    if (!window.network) {
      window._physicsRampRaf = null;
      return;
    }
    const tgt = window._physicsTarget;
    const cur = window._physicsCurrent;
    const dGrav = tgt.grav - cur.grav;
    const dDist = tgt.dist - cur.dist;

    cur.grav = Math.abs(dGrav) < 0.4 ? tgt.grav : cur.grav + dGrav * 0.18;
    cur.dist = Math.abs(dDist) < 0.4 ? tgt.dist : cur.dist + dDist * 0.18;

    window.network.setOptions({
      physics: {
        forceAtlas2Based: {
          gravitationalConstant: cur.grav,
          springLength: cur.dist,
          damping: tgt.damp,
        },
        maxVelocity: tgt.maxVel,
        minVelocity: tgt.damp >= 0.8 ? 4.0 : 2.2,
      },
    });
    window.network.startSimulation();

    if (cur.grav !== tgt.grav || cur.dist !== tgt.dist) {
      window._physicsRampRaf = requestAnimationFrame(stepPhysicsRamp);
    } else {
      window._physicsRampRaf = null;
    }
  }

  window._physicsRampRaf = requestAnimationFrame(stepPhysicsRamp);
}








