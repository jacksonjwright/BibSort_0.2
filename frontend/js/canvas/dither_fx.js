(function () {
  window._hoveredNodeId = null;
  window._nodeSpawnTimestamps = new Map();
  window._unreadEditedNodes = new Set();

  function getActivePalette() {
    const id = document.documentElement.getAttribute("data-theme") || "hm-10";
    return window.DR_PALETTES?.[id] || window.DR_PALETTES?.["hm-10"] || {
      isLight: false,
      accent: "#E32636",
      secondary: "#13295C",
      tertiary: "#C8D5E8"
    };
  }

  window.registerNodeSpawns = function (nodeIds, stagger = true) {
    const now = performance.now();
    (nodeIds || []).forEach((id, idx) => {
      if (String(id).startsWith("physics_anchor_")) return;
      window._nodeSpawnTimestamps.set(id, now + (stagger ? Math.min(idx * 8, 360) : 0));
    });
    if (window.network) window.network.redraw();
  };

  window.markNodesEditedBeacon = function (nodeIds) {
    const activeId = window.activeSelectedNode ? String(window.activeSelectedNode) : null;
    let added = false;
    (nodeIds || []).forEach((id) => {
      const sid = String(id);
      if (sid.startsWith("physics_anchor_") || sid === activeId) return;
      window._unreadEditedNodes.add(sid);
      window._nodeSpawnTimestamps.set(sid, performance.now());
      added = true;
    });
    if (added && window.network) window.network.redraw();
  };

  window.acknowledgeNodeBeacon = function (nodeId) {
    if (!nodeId) return;
    const sid = String(nodeId);
    if (window._unreadEditedNodes.delete(sid)) {
      window._nodeSpawnTimestamps.delete(sid);
      if (window.network) window.network.redraw();
    }
  };

  setInterval(() => {
    if (!window.network || !window._unreadEditedNodes || window._unreadEditedNodes.size === 0) return;
    if (window.activeSelectedNode) {
      window._unreadEditedNodes.delete(String(window.activeSelectedNode));
    }
    if (window._unreadEditedNodes.size === 0) return;
    const now = performance.now();
    for (const sid of window._unreadEditedNodes) {
      if (!window._nodeSpawnTimestamps.has(sid)) {
        window._nodeSpawnTimestamps.set(sid, now);
      }
    }
    window.network.redraw();
  }, 2200);

  // Draws soft radial gradients behind nodes so the full-screen 8x8 Bayer shader quantizes them into organic 1-bit stipple fields
  window.renderDitherIllumination = function () {};

  function drawClusterDashedEllipse(ctx, tag, strokeColor) {
    const ecfg = window.BIBSORT_VISUAL?.ellipses || {
      strokeWidth: 1.2,
      dashPattern: [3, 3],
      padX: 24,
      padY: 20,
      minRx: 38,
      minRy: 32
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
    const pal = getActivePalette();
    const defaultRingColor = pal.isLight ? "#0f172a" : "#ffffff";
    const palette = window.graphState.palette || {};
    const rcfg = window.BIBSORT_VISUAL?.nodeHighlightRing || { extraRadius: 5, strokeWidth: 1.0, dashPattern: [3, 3] };
    const ecfg = window.BIBSORT_VISUAL?.ellipses || { opacity: 0.9 };

    // Spawn materialization pulse (soft expanding gradient subsumed by screen dither)
    if (window._nodeSpawnTimestamps.size > 0) {
      const now = performance.now();
      const duration = 520;
      const activeIds = [];
      for (const [id, start] of window._nodeSpawnTimestamps.entries()) {
        if (now - start > duration) {
          window._nodeSpawnTimestamps.delete(id);
        } else if (now >= start) {
          activeIds.push(id);
        }
      }
      if (activeIds.length > 0) {
        const positions = window.network.getPositions(activeIds);
        const metadata = window.graphState.metadata || {};
        ctx.save();
        for (const id of activeIds) {
          const pos = positions[id];
          const nodeObj = window.visNodes.get(id);
          if (!pos || !nodeObj) continue;
          const progress = Math.min(1, (now - window._nodeSpawnTimestamps.get(id)) / duration);
          const pCol = metadata[id]?.primary_color || pal.accent;
          const r = Number(nodeObj.size || 15) * (0.4 + 2.2 * progress);
          const grad = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r);
          grad.addColorStop(0, hexToRgba(pCol, (1 - progress) * 0.95));
          grad.addColorStop(1, hexToRgba(pCol, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        requestAnimationFrame(() => { if (window.network) window.network.redraw(); });
      } else if (window._nodeSpawnTimestamps.size > 0) {
        requestAnimationFrame(() => { if (window.network) window.network.redraw(); });
      }
    }

    // Dashed ring around hovered/selected node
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

    // Dashed ellipse around hovered/selected cluster label(s)
    const highlightTags = new Set(window.selectedTreeTags || []);
    if (window._hoveredClusterTag) {
      highlightTags.add(window._hoveredClusterTag);
    }
    for (const tag of highlightTags) {
      const tagHex = palette[tag] || defaultRingColor;
      drawClusterDashedEllipse(ctx, tag, hexToRgba(tagHex, ecfg.opacity));
    }
  };

    window.toggleTextAnimations = function (enabled) {
    localStorage.setItem("bibsort_text_anim", enabled ? "1" : "0");
  };

  window.triggerLabelKineticEffect = function (labelEl, finalText) {
    if (!labelEl) return;
    if (localStorage.getItem("bibsort_text_anim") !== "1") {
      labelEl.innerText = finalText;
      return;
    }
    const chars = "â–‘â–’â–“â–ªâ€¢Â·";
    const start = performance.now();
    const duration = 220;

    function step(now) {
      const p = Math.min(1, (now - start) / duration);
      if (p >= 1) {
        labelEl.innerText = finalText;
        return;
      }
      const revealed = Math.floor(finalText.length * p);
      let out = finalText.slice(0, revealed);
      for (let i = revealed; i < finalText.length; i++) {
        out += finalText[i] === " " ? " " : chars[(i + Math.floor(now / 26)) % chars.length];
      }
      labelEl.innerText = out;
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  };
})();





