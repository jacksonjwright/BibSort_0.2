window.activeDraggingAnchorId = null;
window._hoveredClusterTag = null;
window._labelRafStarted = false;

function hexToRgba(hex, alpha) {
  if (!hex || !hex.startsWith("#")) return `rgba(148, 163, 184, ${alpha})`;
  const clean = hex.replace("#", "");
  const bigint = parseInt(clean, 16);
  const r = (bigint >> 16) & 255;
  const g = (bigint >> 8) & 255;
  const b = bigint & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function _parseHexRgb(hex) {
  const clean = String(hex || "#64748b").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function _mixHex(hexA, hexB, ratioB) {
  const a = _parseHexRgb(hexA);
  const b = _parseHexRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  const r = Math.round(a.r * (1 - t) + b.r * t);
  const g = Math.round(a.g * (1 - t) + b.g * t);
  const bl = Math.round(a.b * (1 - t) + b.b * t);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

window.getCanvasBgHex = function () {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--bg-main").trim();
  if (raw.startsWith("#")) return raw;
  const m = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("")}`;
  return "#0f172a";
};

window.isCanvasLightTheme = function () {
  const { r, g, b } = _parseHexRgb(window.getCanvasBgHex());
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.55;
};

window.adaptLabelColorForTheme = function (hex) {
  return window.isCanvasLightTheme() ? _mixHex(hex, "#090d16", 0.54) : _mixHex(hex, "#f8fafc", 0.46);
};

window.adaptGraphElementColorForTheme = function (hex) {
  const bg = window.getCanvasBgHex();
  return window.isCanvasLightTheme() ? _mixHex(hex, bg, 0.22) : _mixHex(hex, "#020617", 0.22);
};

function buildFloatingLabels() {
  const overlay = document.getElementById("cluster-floating-labels-layer");
  if (!overlay || !window.graphState) return;
  overlay.innerHTML = "";

  const lcfg = window.BIBSORT_VISUAL?.labels || { baseOpacity: 0.90, activeOpacity: 1.0, dimmedOpacity: 0.16 };
  const palette = window.graphState.palette || {};
  const allTags = window.graphState.floating_tags || window.graphState.all_tags || [];

  allTags.forEach((rawTag) => {
    if (rawTag.startsWith("#Meta:") || rawTag.startsWith("#Medium:") || rawTag.startsWith("#Type:")) return;

    const cleanText = rawTag
      .split(":")
      .pop()
      .replace(/^#(Domain|Cluster|Topic)_/, "")
      .replace(/^#/, "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/_/g, " ")
      .trim();

    const rawHex = palette[rawTag] || "#94a3b8";
    const hexColor = window.adaptLabelColorForTheme(rawHex);
    const baseColor = hexToRgba(hexColor, lcfg.baseOpacity);
    const activeColor = hexToRgba(hexColor, lcfg.activeOpacity);
    const dimmedColor = hexToRgba(hexColor, lcfg.dimmedOpacity);

    const div = document.createElement("div");
    div.className = "floating-cluster-label tag-pill";
    div.style.color = baseColor;
    div.style.setProperty("--label-accent", rawHex);
    div.style.setProperty("--label-tint-glass", hexToRgba(rawHex, 0.22));
    div.style.borderColor = rawHex;
    div.style.transform = "translate(-50%, -50%)";
    div.innerText = cleanText;
    div.setAttribute("data-clean-text", cleanText);
    div.setAttribute("data-tag-target", rawTag);
    div.setAttribute("data-base-color", baseColor);
    div.setAttribute("data-active-color", activeColor);
    div.setAttribute("data-dimmed-color", dimmedColor);

    div.onmousedown = function (e) {
      e.stopPropagation();
      e.preventDefault();
      window.activeDraggingAnchorId = "physics_anchor_" + rawTag.replace(/^#/, "");
      if (window.network) {
        window.network.setOptions({ interaction: { dragView: false } });
      }
      this.style.color = activeColor;
    };

    div.onclick = function (e) {
      e.stopPropagation();
      if (typeof triggerLabelKineticEffect === "function") {
        triggerLabelKineticEffect(this, cleanText);
      }
      window.activeSelectedNode = null;
      window.activeInspectedEdgeId = null;
      if (window.network) window.network.unselectAll();
      if (typeof setSingleTreeTag === "function") {
        setSingleTreeTag(rawTag);
      }
      updateFloatingLabelVisualStates(window.selectedTreeTags || new Set());
    };

    div.oncontextmenu = function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (window.selectedTreeTags && window.selectedTreeTags.has(rawTag)) {
        window.selectedTreeTags.delete(rawTag);
        if (window.activeInspectedTag === rawTag) {
          const remaining = [...window.selectedTreeTags];
          window.activeInspectedTag = remaining.length > 0 ? remaining[remaining.length - 1] : null;
          if (typeof renderSidebarClusterView === "function") renderSidebarClusterView(window.activeInspectedTag);
        }
        if (typeof syncTreeCheckboxes === "function") syncTreeCheckboxes();
        if (typeof updateTreeTriggerLabel === "function") updateTreeTriggerLabel();
        updateFloatingLabelVisualStates(window.selectedTreeTags);
        if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      }
    };

    div.onmouseenter = function () {
      window._hoveredClusterTag = rawTag;
      this.style.transform = "translate(-50%, -50%) scale(1.06)";
      this.style.color = activeColor;
      if (typeof triggerLabelKineticEffect === "function") {
        triggerLabelKineticEffect(this, cleanText);
      }
      if (window.network) window.network.redraw();
    };

    div.onmouseleave = function () {
      if (window._hoveredClusterTag === rawTag) {
        window._hoveredClusterTag = null;
        if (window.network) window.network.redraw();
      }
      updateFloatingLabelVisualStates(window.selectedTreeTags || new Set());
    };

    overlay.appendChild(div);
  });

  updateFloatingLabelVisualStates(window.selectedTreeTags || new Set());
  startContinuousLabelLoop();
}

function startContinuousLabelLoop() {
  if (window._labelRafStarted) return;
  window._labelRafStarted = true;
  function tick() {
    slideFloatingOverlayLabels();
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function updateFloatingLabelVisualStates(selectedSet) {
  const overlay = document.getElementById("cluster-floating-labels-layer");
  if (!overlay) return;

  const hasSelection = selectedSet && selectedSet.size > 0;
  const applicableTags = new Set(selectedSet || []);
  if (hasSelection && window.graphState?.metadata) {
    Object.values(window.graphState.metadata).forEach((meta) => {
      const tags = meta.tags || [];
      if (tags.some((t) => selectedSet.has(t))) {
        tags.forEach((t) => applicableTags.add(t));
      }
    });
  }

  const activeLayer = window._surfLayersState?.activeLayerId || "root";
  let visibleTagSet = null;
  if (activeLayer !== "root" && window.visNodes && window.graphState?.metadata) {
    visibleTagSet = new Set();
    const metaMap = window.graphState.metadata;
    window.visNodes.get().forEach((n) => {
      if (!n.hidden && !n.is_anchor && metaMap[n.id]) {
        (metaMap[n.id].tags || []).forEach((t) => visibleTagSet.add(t));
      }
    });
  }

  for (const labelDiv of overlay.children) {
    const targetTag = labelDiv.getAttribute("data-tag-target");
    if (visibleTagSet && !visibleTagSet.has(targetTag)) {
      labelDiv.style.display = "none";
      continue;
    }
    labelDiv.style.display = "";
    const baseColor = labelDiv.getAttribute("data-base-color");
    const activeColor = labelDiv.getAttribute("data-active-color");
    const dimmedColor = labelDiv.getAttribute("data-dimmed-color");

    if (hasSelection) {
      if (selectedSet.has(targetTag)) {
        labelDiv.style.opacity = "1";
        labelDiv.style.transform = "translate(-50%, -50%) scale(1.07)";
        labelDiv.style.color = activeColor;
      } else if (applicableTags.has(targetTag)) {
        labelDiv.style.opacity = "0.92";
        labelDiv.style.transform = "translate(-50%, -50%) scale(1.0)";
        labelDiv.style.color = baseColor;
      } else {
        labelDiv.style.opacity = "0.22";
        labelDiv.style.transform = "translate(-50%, -50%) scale(0.97)";
        labelDiv.style.color = dimmedColor;
      }
    } else {
      labelDiv.style.opacity = "1";
      labelDiv.style.transform = "translate(-50%, -50%) scale(1.0)";
      labelDiv.style.color = baseColor;
    }
  }
}
function slideFloatingOverlayLabels() {
  const overlay = document.getElementById("cluster-floating-labels-layer");
  if (!overlay || !window.network || !window.visNodes || !window.graphState) return;

  const lcfg = window.BIBSORT_VISUAL?.labels || {
    minFontSize: 11,
    maxFontSize: 34,
    fontBase: 8,
    fontScaleFactor: 1.9,
    stackSpacingPx: 22,
  };

  const curScale = window.network.getScale();
  const allNodes = window.visNodes.get();
  const metadata = window.graphState.metadata || {};
  const clustersMap = {};

  const visibleNodes = allNodes.filter((n) => !n.is_anchor && !n.hidden && n.opacity !== 0.1);
  if (visibleNodes.length === 0) return;

  const positions = window.network.getPositions(visibleNodes.map((n) => n.id));

  for (const n of visibleNodes) {
    const meta = metadata[n.id];
    const canvasPos = positions[n.id];
    if (!meta || !canvasPos) continue;

    const r = Number(n.size || 15);
    (meta.tags || []).forEach((t) => {
      if (!clustersMap[t]) clustersMap[t] = [];
      clustersMap[t].push({ x: canvasPos.x, y: canvasPos.y, r });
    });
  }

  const placedLabels = [];

  for (const labelDiv of overlay.children) {
    const rawTag = labelDiv.getAttribute("data-tag-target");
    const pts = clustersMap[rawTag];

    let minSizeRequired = 3;
    if (curScale >= 0.75) minSizeRequired = 2;

    if (pts && pts.length >= minSizeRequired) {
      let cX = 0;
      let cY = 0;
      pts.forEach((p) => {
        cX += p.x;
        cY += p.y;
      });
      cX /= pts.length;
      cY /= pts.length;

      const dynamicFontSize = Math.min(
        21,
        Math.max(11, Math.round(9.5 + Math.sqrt(pts.length) * 1.65))
      );
      labelDiv.style.fontSize = `${dynamicFontSize}px`;

      placedLabels.push({
        tag: rawTag,
        el: labelDiv,
        cx: window.network.canvasToDOM({ x: cX, y: cY }).x,
        cy: window.network.canvasToDOM({ x: cX, y: cY }).y,
      });
      continue;
    }

    labelDiv.style.left = "-9999px";
  }

  overlay.style.top = "0px";
  overlay.style.left = "0px";
  const canvasEl = window.network?.canvas?.frame?.canvas || document.querySelector("canvas");
  const overlayRect = overlay.getBoundingClientRect();
  let offX = 0, offY = 0;
  if (canvasEl && overlayRect.width > 0) {
    const cRect = canvasEl.getBoundingClientRect();
    offX = cRect.left - overlayRect.left;
    offY = cRect.top - overlayRect.top;
  }

  const mergeDist = curScale < 0.65 ? 48 : 26;
  const buckets = [];
  for (const item of placedLabels) {
    item.cx += offX;
    item.cy += offY;
    let bucket = buckets.find((b) => Math.hypot(b.cx - item.cx, b.cy - item.cy) < mergeDist);
    if (!bucket) {
      bucket = { cx: item.cx, cy: item.cy, items: [] };
      buckets.push(bucket);
    }
    bucket.items.push(item);
  }

  const maxPerBucket = curScale < 0.55 ? 1 : (curScale < 0.85 ? 2 : 4);
  for (const bucket of buckets) {
    bucket.items.sort((a, b) => parseFloat(b.el.style.fontSize || 12) - parseFloat(a.el.style.fontSize || 12));
    const visibleItems = bucket.items.slice(0, maxPerBucket);
    const hiddenItems = bucket.items.slice(maxPerBucket);
    hiddenItems.forEach((h) => { h.el.style.left = "-9999px"; });

    const count = visibleItems.length;
    const stepY = lcfg.stackSpacingPx || 24;
    const startOffset = -((count - 1) * stepY) * 0.5;

    visibleItems.forEach((item, idx) => {
      item.el.style.left = `${bucket.cx}px`;
      item.el.style.top = `${bucket.cy + startOffset + idx * stepY}px`;
    });
  }

  syncNodeAuthorLabels();
}

function ensureNodeAuthorOverlay() {
  const host = document.getElementById("canvas-stage") || document.getElementById("left-pane");
  if (!host) return null;
  let layer = document.getElementById("node-author-labels-layer");
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "node-author-labels-layer";
    layer.style.position = "absolute";
    layer.style.top = host.id === "canvas-stage" ? "0" : "46px";
    layer.style.left = "0";
    layer.style.right = "0";
    layer.style.bottom = "0";
    layer.style.pointerEvents = "none";
    layer.style.zIndex = "6";
    layer.style.overflow = "hidden";
    host.appendChild(layer);
  }
  return layer;
}

window.toggleAllAuthorNameplates = function (enabled) {
  localStorage.setItem("bibsort_show_all_nameplates", enabled ? "1" : "0");
  if (typeof syncNodeAuthorLabels === "function") syncNodeAuthorLabels();
};

function syncNodeAuthorLabels() {
  const layer = ensureNodeAuthorOverlay();
  if (!layer || !window.network || !window.visNodes || !window.graphState) return;

  const showAll = localStorage.getItem("bibsort_show_all_nameplates") === "1";
  const chk = document.getElementById("toggle-all-nameplates");
  if (chk && chk.checked !== showAll) chk.checked = showAll;

  const selectedTreeTags = window.selectedTreeTags || new Set();
  const query = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  const hasFilter = selectedTreeTags.size > 0 || query.length > 0;
  const clickedId = window.activeSelectedNode;
  const hoveredId = window._hoveredNodeId;
  const hoveredCluster = window._hoveredClusterTag;

  if (!window._authorLabelMap) window._authorLabelMap = new Map();

  if (!showAll && !hasFilter && !clickedId && !hoveredId && !hoveredCluster) {
    for (const el of window._authorLabelMap.values()) {
      el.style.display = "none";
    }
    return;
  }

  const themeId = document.documentElement.getAttribute("data-theme") || "hm-10";
  const pal = window.DR_PALETTES?.[themeId];
  const isLight = pal ? Boolean(pal.isLight) : false;
  const textRgb = isLight ? "15, 23, 42" : "248, 250, 252";
  const haloHex = pal ? pal.bgMain : (isLight ? "#f4f5f8" : "#05070A");
  const fontFace = typeof getActiveUiFontStack === "function" ? getActiveUiFontStack() : "'Segoe UI', Tahoma, sans-serif";

  const metadata = window.graphState.metadata || {};
  const allNodes = window.visNodes.get().filter((n) => !n.is_anchor);
  const positions = window.network.getPositions(allNodes.map((n) => n.id));
  const activeIds = new Set();

  for (const n of allNodes) {
    const pos = positions[n.id];
    const meta = metadata[n.id];
    if (!pos || !meta) continue;

    activeIds.add(n.id);
    let el = window._authorLabelMap.get(n.id);
    if (!el) {
      el = document.createElement("div");
      el.style.position = "absolute";
      el.style.transform = "translate(-50%, 0)";
      el.style.whiteSpace = "nowrap";
      el.style.fontWeight = "500";
      el.style.letterSpacing = "0.01em";
      el.style.pointerEvents = "none";
      layer.appendChild(el);
      window._authorLabelMap.set(n.id, el);
    }

    let isVisible = showAll;
    if (!isVisible) {
      if (clickedId || hoveredId) {
        isVisible = (n.id === clickedId) || (n.id === hoveredId);
      } else if (hasFilter) {
        const tagMatch = selectedTreeTags.size === 0 || (meta.tags || []).some((t) => selectedTreeTags.has(t));
        let textMatch = true;
        if (query.length > 0) {
          const hay = `${meta.authors} ${meta.title} ${meta.abstract} ${meta.generated_summary} ${meta.notes} ${meta.quotes}`.toLowerCase();
          textMatch = hay.includes(query);
        }
        isVisible = tagMatch && textMatch;
      } else if (hoveredCluster) {
        isVisible = (meta.tags || []).includes(hoveredCluster);
      }
    }

    if (!isVisible) {
      el.style.display = "none";
      continue;
    }

    const isPrimary = (clickedId === n.id) || (hoveredId === n.id);
    const r = Number(n.size || 15);
    const domPt = window.network.canvasToDOM({ x: pos.x, y: pos.y + r });

    el.style.display = "block";
    el.textContent = n.label || "";
    el.style.fontFamily = fontFace;
    el.style.fontSize = `${isPrimary ? 11.5 : 10}px`;
    el.style.color = `rgba(${textRgb}, ${isPrimary ? 0.98 : 0.80})`;
    el.style.textShadow = `0 0 4px ${haloHex}, 1px 1px 0 ${haloHex}, -1px -1px 0 ${haloHex}`;
    el.style.left = `${domPt.x}px`;
    el.style.top = `${domPt.y + 4}px`;
  }

  for (const [id, el] of window._authorLabelMap.entries()) {
    if (!activeIds.has(id)) {
      el.remove();
      window._authorLabelMap.delete(id);
    }
  }
}

window.addEventListener("mousemove", (e) => {
  if (!window.activeDraggingAnchorId || !window.network) return;
  const canvasEl = document.getElementById("mynetwork");
  if (!canvasEl) return;
  const rect = canvasEl.getBoundingClientRect();
  const canvasPos = window.network.DOMtoCanvas({
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  });
  window.network.moveNode(window.activeDraggingAnchorId, canvasPos.x, canvasPos.y);
  slideFloatingOverlayLabels();
  window.network.startSimulation();
});

window.addEventListener("mouseup", () => {
  if (!window.activeDraggingAnchorId) return;
  window.activeDraggingAnchorId = null;
  if (window.network) {
    window.network.setOptions({ interaction: { dragView: true } });
    window.network.startSimulation();
  }
  updateFloatingLabelVisualStates(window.selectedTreeTags || new Set());
});





















