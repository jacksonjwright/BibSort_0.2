(function () {
  window._hoveredNodeId = null;

  window.renderDitherIllumination = function () {
    if (!window.BIBSORT_VISUAL?.ditherGlow?.enabled) return;
  };

  function drawClusterDashedEllipse(ctx, tag, strokeColor) {
    const ecfg = window.BIBSORT_VISUAL?.ellipses || {
      strokeWidth: 0.9,
      dashPattern: [3, 3],
      padX: 24,
      padY: 20,
      minRx: 38,
      minRy: 32,
    };

    const metadata = window.graphState?.metadata || {};
    const memberIds = Object.values(metadata)
      .filter((m) => (m.tags || []).includes(tag))
      .map((m) => m.id);

    if (memberIds.length === 0) return;
    const positions = window.network.getPositions(memberIds);
    const pts = [];
    for (const id of memberIds) {
      if (positions[id]) {
        const nodeObj = window.visNodes.get(id);
        pts.push({ x: positions[id].x, y: positions[id].y, r: Number(nodeObj?.size || 15) });
      }
    }
    if (pts.length === 0) return;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x - p.r);
      maxX = Math.max(maxX, p.x + p.r);
      minY = Math.min(minY, p.y - p.r);
      maxY = Math.max(maxY, p.y + p.r);
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const rx = Math.max(ecfg.minRx, (maxX - minX) * 0.72 + ecfg.padX);
    const ry = Math.max(ecfg.minRy, (maxY - minY) * 0.72 + ecfg.padY);

    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = ecfg.strokeWidth;
    ctx.setLineDash(ecfg.dashPattern);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  window.renderDitheredNodes = function (ctx) {
    if (!window.network || !window.visNodes || !window.graphState) return;
    const theme = document.documentElement.getAttribute("data-theme") || "dark";
    const defaultRingColor = theme === "light" ? "#0f172a" : "#ffffff";
    const palette = window.graphState.palette || {};
    const rcfg = window.BIBSORT_VISUAL?.nodeHighlightRing || { extraRadius: 4, strokeWidth: 0.6, dashPattern: [3, 3] };
    const ecfg = window.BIBSORT_VISUAL?.ellipses || { opacity: 0.88 };

    // 1. Dashed ring around hovered/selected individual node
    const focusId = window._hoveredNodeId || window.activeSelectedNode;
    if (focusId && !String(focusId).startsWith("physics_anchor_")) {
      const pos = window.network.getPositions([focusId])[focusId];
      const nodeObj = window.visNodes.get(focusId);
      if (pos && nodeObj) {
        const r = Number(nodeObj.size || 15) + rcfg.extraRadius;
        ctx.save();
        ctx.strokeStyle = defaultRingColor;
        ctx.lineWidth = rcfg.strokeWidth;
        ctx.setLineDash(rcfg.dashPattern);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. Dashed ellipse around hovered and/or active selected cluster label(s)
    const highlightTags = new Set(window.selectedTreeTags || []);
    if (window._hoveredClusterTag) {
      highlightTags.add(window._hoveredClusterTag);
    }
    for (const tag of highlightTags) {
      const tagHex = palette[tag] || defaultRingColor;
      drawClusterDashedEllipse(ctx, tag, hexToRgba(tagHex, ecfg.opacity));
    }
  };
})();
