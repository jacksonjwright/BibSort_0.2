window.jumpToNodeSurfLayerIfNeeded = function (nodeId) {
  const surfSt = window._surfLayersState;
  const layers = surfSt?.layers || [];
  if (!layers.length || !nodeId) return;
  const curId = surfSt.activeLayerId || "root";
  const meta = window.graphState?.metadata?.[nodeId];
  const nodeLayerIds = (meta?.tags || [])
    .filter((t) => String(t).startsWith("#Meta:SurfLayer:"))
    .map((t) => String(t).slice("#Meta:SurfLayer:".length));
  const hasBaseTags = (meta?.tags || []).some((t) => !String(t).startsWith("#Meta:"));
  const isBase = hasBaseTags || nodeLayerIds.length === 0;

  if (curId === "root" && isBase) return;
  if (curId !== "root") {
    const curLayer = layers.find((l) => l.id === curId);
    if (curLayer?.nodeIds?.has(nodeId) || nodeLayerIds.includes(curId)) return;
  }
  const targetLayer = nodeLayerIds.length > 0 ? nodeLayerIds[nodeLayerIds.length - 1] : "root";
  if (targetLayer !== curId && typeof window.switchSurfLayer === "function") {
    window.switchSurfLayer(targetLayer);
  }
};
function attachNetworkEventHandlers() {
  if (!window.network) return;

  window.network.on("click", (params) => {
    const clearLabelSelection = () => {
      window.activeInspectedTag = null;
      if (window.selectedTreeTags && window.selectedTreeTags.size > 0) {
        window.selectedTreeTags.clear();
        if (typeof syncTreeCheckboxes === "function") syncTreeCheckboxes();
        if (typeof updateTreeTriggerLabel === "function") updateTreeTriggerLabel();
      }
      if (typeof updateFloatingLabelVisualStates === "function") {
        updateFloatingLabelVisualStates(new Set());
      }
    };

    if (params.nodes.length > 0) {
      const clickedId = params.nodes[0];
      clearLabelSelection();
      window.activeSelectedNode = clickedId;
      window.activeInspectedEdgeId = null;
      if (typeof window.jumpToNodeSurfLayerIfNeeded === "function") window.jumpToNodeSurfLayerIfNeeded(clickedId);
      renderSidebarMetadata(clickedId);
    } else if (params.edges && params.edges.length > 0) {
      const clickedEdgeId = params.edges[0];
      clearLabelSelection();
      window.activeSelectedNode = null;
      window.activeInspectedEdgeId = clickedEdgeId;
      if (typeof renderSidebarEdgeView === "function") {
        renderSidebarEdgeView(clickedEdgeId);
      }
    } else {
      clearLabelSelection();
      window.activeSelectedNode = null;
      window.activeInspectedEdgeId = null;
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
    if (localStorage.getItem("bibsort_canvas_dotgrid") === "1" && window.network) {
      const sc = window.network.getScale();
      const vp = window.network.getViewPosition();
      const dpr = window.devicePixelRatio || 1;
      const cw = ctx.canvas.width / dpr;
      const ch = ctx.canvas.height / dpr;
      const step = sc < 0.35 ? 160 : (sc < 0.75 ? 80 : 40);
      const halfW = (cw / 2) / sc;
      const halfH = (ch / 2) / sc;
      const startX = Math.floor((vp.x - halfW) / step) * step;
      const endX = Math.ceil((vp.x + halfW) / step) * step;
      const startY = Math.floor((vp.y - halfH) / step) * step;
      const endY = Math.ceil((vp.y + halfH) / step) * step;
      const isLight = document.documentElement.getAttribute("data-theme-mode") === "light";
      ctx.save();
      ctx.fillStyle = isLight ? "rgba(15, 23, 42, 0.16)" : "rgba(148, 163, 184, 0.15)";
      const r = Math.max(1.0, 1.35 / sc);
      for (let gx = startX; gx <= endX; gx += step) {
        for (let gy = startY; gy <= endY; gy += step) {
          ctx.fillRect(gx - r * 0.5, gy - r * 0.5, r, r);
        }
      }
      ctx.restore();
    }
    if (typeof window.drawBakedSurfUnderlay === "function") window.drawBakedSurfUnderlay(ctx);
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
  if (typeof window.recordActiveLayerPhysics === "function") {
    window.recordActiveLayerPhysics({ gravitationalConstant: grav, springLength: dist, damping: damp, maxVelocity: maxVel });
  }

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

  window.network.setOptions({ physics: { enabled: true } }); window._physicsTarget = { grav, dist, damp, maxVel };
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
(function initMiddleClickAutoPan() {
  window.addEventListener("DOMContentLoaded", () => {
    const stage = document.getElementById("canvas-stage") || document.getElementById("mynetwork");
    if (!stage) return;

    let active = false;
    let originX = 0, originY = 0;
    let curX = 0, curY = 0;
    let rafId = null;
    let markerEl = null;

    function stopAutoPan() {
      if (!active) return;
      active = false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      if (markerEl) { markerEl.remove(); markerEl = null; }
      document.body.style.cursor = "";
    }

    function tickAutoPan() {
      if (!active || !window.network) { rafId = null; return; }
      const dx = curX - originX;
      const dy = curY - originY;
      const deadZone = 16;
      const dist = Math.hypot(dx, dy);

      if (dist > deadZone) {
        const eff = dist - deadZone;
        const speed = Math.min(20, (eff * 0.055) + (eff * eff * 0.00035));
        const nx = dx / dist;
        const ny = dy / dist;
        const sc = window.network.getScale() || 1;
        const vp = window.network.getViewPosition();
        window.network.moveTo({
          position: { x: vp.x + (nx * speed) / sc, y: vp.y + (ny * speed) / sc },
          animation: false,
        });
      }
      rafId = requestAnimationFrame(tickAutoPan);
    }

    stage.addEventListener("mousedown", (e) => {
      if (active) {
        e.preventDefault();
        e.stopPropagation();
        stopAutoPan();
        return;
      }
      if (e.button !== 1 || !window.network) return;
      const rect = stage.getBoundingClientRect();
      const domPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (window.network.getNodeAt(domPt) || window.network.getEdgeAt(domPt)) return;

      e.preventDefault();
      e.stopPropagation();
      active = true;
      originX = curX = e.clientX;
      originY = curY = e.clientY;
      document.body.style.cursor = "all-scroll";

      markerEl = document.createElement("div");
      markerEl.style.cssText = `position:fixed;left:${originX - 14}px;top:${originY - 14}px;width:28px;height:28px;border-radius:50%;border:1px solid var(--border-hard, rgba(148,163,184,0.35));background:color-mix(in srgb, var(--bg-panel, #0f172a) 48%, transparent);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 2px 8px rgba(0,0,0,0.28);pointer-events:none;z-index:2500;display:flex;align-items:center;justify-content:center;color:var(--text-muted, #94a3b8);`;
      markerEl.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 2v12M2 8h12"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>';
      document.body.appendChild(markerEl);

      rafId = requestAnimationFrame(tickAutoPan);
    }, true);

    window.addEventListener("mousemove", (e) => {
      if (!active) return;
      curX = e.clientX;
      curY = e.clientY;
    }, true);

    window.addEventListener("mousedown", (e) => {
      if (active && !stage.contains(e.target)) stopAutoPan();
    }, true);

    window.addEventListener("keydown", (e) => {
      if (active && e.key === "Escape") stopAutoPan();
    });
  });
})();

