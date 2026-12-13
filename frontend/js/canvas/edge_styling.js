const STANCE_COLORS = {
  favorable: "#22c55e",
  mixed: "#eab308",
  critical: "#ef4444",
};

function resolveEdgeStance(edge) {
  const useCitations = document.getElementById("layer-citations")?.checked ?? true;
  const useNlp = document.getElementById("layer-nlp")?.checked ?? true;
  const useManual = document.getElementById("layer-manual")?.checked ?? true;

  if (useManual && edge.manual_stance && edge.manual_stance !== "none") {
    return { stance: edge.manual_stance, source: "manual" };
  }
  if (useCitations && edge.is_directed_citation && edge.citation_stance && edge.citation_stance !== "neutral") {
    return { stance: edge.citation_stance, source: "citation" };
  }
  if (useNlp && edge.nlp_stance && edge.nlp_stance !== "neutral") {
    return { stance: edge.nlp_stance, source: "nlp" };
  }
  return { stance: "neutral", source: "none" };
}

function getActiveThemeEdgeColors() {
  const themeId = document.documentElement.getAttribute("data-theme") || "hm-10";
  const pal = window.DR_PALETTES?.[themeId] || {};
  return {
    bgMain: pal.bgMain || "#05070C",
    citing: pal.accent || "#E32636",
    citedBy: pal.tertiary || pal.secondary || "#C8D5E8",
    shared: pal.textMuted || "#6B80A3",
  };
}

function blendHexOpaque(bgHex, fgHex, ratio) {
  const t = Math.max(0, Math.min(1, ratio));
  const parse = (h) => {
    const clean = (h || "#05070C").replace("#", "");
    const n = parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [r1, g1, b1] = parse(bgHex);
  const [r2, g2, b2] = parse(fgHex);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function onStanceLayerToggle() {
  executeCombinedFilter();
  if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") {
    renderSidebarMetadata(window.activeSelectedNode);
  }
}

window.toggleOntologyEdges = function (enabled) { localStorage.setItem("bibsort_show_ontology_edges", enabled ? "1" : "0");
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
};

function renderStyledEdges(activeNodeIds) {
  if (!window.visEdges || !window.graphState) return;

  const cfg = window.BIBSORT_VISUAL?.edges || {
    baseWidth: 1.0,
    weightWidthSlope: 2.0,
    maxWidth: 9.0,
    selectedMinWidth: 2.6,
    baseOpacity: 0.24,
    weightOpacitySlope: 0.08,
    maxOpacity: 0.24,
    dimmedOpacity: 0.05,
    selectedOpacity: 0.56,
  };

  const themeColors = getActiveThemeEdgeColors();
const surfStHead = window._surfLayersState;
  const actSurfHead = surfStHead?.activeLayerId || "root";
  const wantedMasterEdges = (window.graphState.edges || []).filter((e) => {
    const vnFrom = window.visNodes?.get(e.from);
    const vnTo = window.visNodes?.get(e.to);
    if (!vnFrom || !vnTo) return false;
    if (e.is_anchor_edge) return Boolean(!vnFrom.fixed && !vnFrom.hidden);
    if (vnFrom.fixed || vnTo.fixed || vnFrom.hidden || vnTo.hidden) return false;
    const eRat = String(e.stance_rationale || "");
    if (eRat.startsWith("SurfLayer:")) return eRat === `SurfLayer:${actSurfHead}`;
    return true;
  }).map(({ value, ...rest }) => rest);

  const wantedIds = new Set(wantedMasterEdges.map((e) => e.id));
  const curEdgeIds = new Set(window.visEdges.getIds());
  const toDrop = [...curEdgeIds].filter((id) => !wantedIds.has(id));
  const toAdd = wantedMasterEdges.filter((e) => !curEdgeIds.has(e.id));
  if (toDrop.length) window.visEdges.remove(toDrop);
  if (toAdd.length) window.visEdges.add(toAdd);

  const allEdges = window.visEdges.get();
  const metadata = window.graphState.metadata || {};
  const selectedId = window.activeSelectedNode ? String(window.activeSelectedNode) : null;
  const inspectedEdgeId = window.activeInspectedEdgeId ? String(window.activeInspectedEdgeId) : null;
  const showOntologyEdges = localStorage.getItem("bibsort_show_ontology_edges") === "1"; const chkOnt = document.getElementById("toggle-ontology-edges"); if (chkOnt && chkOnt.checked !== showOntologyEdges) chkOnt.checked = showOntologyEdges;

  const visibleSet = activeNodeIds
    ? new Set([...activeNodeIds].map((id) => String(id)))
    : null;

  const buckets = {};
  for (const e of allEdges) {
    if (e.is_anchor_edge) continue;
    const fromId = String(e.from);
    const toId = String(e.to);
    // Keep all active-layer edges in topEdgeIds so outside-label edges dim instead of vanishing

    if (!buckets[fromId]) buckets[fromId] = [];
    if (!buckets[toId]) buckets[toId] = [];
    buckets[fromId].push(e);
    buckets[toId].push(e);
  }

  const topEdgeIds = new Set();
  for (const nid in buckets) {
    buckets[nid].sort((a, b) => Number(b.weight || b.width || 1) - Number(a.weight || a.width || 1));
    buckets[nid].slice(0, 12).forEach((edge) => topEdgeIds.add(edge.id));
  }

  const updates = [];
  for (const e of allEdges) {
    if (e.is_anchor_edge) {
      const aNode = window.visNodes?.get(e.from);
      const aActive = Boolean(aNode && !aNode.fixed && !aNode.hidden);
      if (Boolean(e.physics) !== aActive) updates.push({ id: e.id, physics: aActive });
      continue;
    }
    const surfSt = window._surfLayersState;
    const actSurf = surfSt?.activeLayerId || "root";
    const eRat = String(e.stance_rationale || "");
    const isSurfLayerEdge = eRat.startsWith("SurfLayer:");
    const isActiveLayerEdge = isSurfLayerEdge && eRat === `SurfLayer:${actSurf}`;
    if (isSurfLayerEdge && !isActiveLayerEdge) {
      updates.push({ id: e.id, hidden: true, physics: false });
      continue;
    }
    const vnFrom = window.visNodes?.get(e.from);
    const vnTo = window.visNodes?.get(e.to);
    const isCrossPaneEdge = Boolean(vnFrom && vnTo && Boolean(vnFrom.fixed) !== Boolean(vnTo.fixed));
    const bothFrozenLower = Boolean(vnFrom && vnTo && vnFrom.fixed && vnTo.fixed);
    if (isCrossPaneEdge || bothFrozenLower) {
      updates.push({ id: e.id, hidden: true, physics: false });
      continue;
    }

    const fromId = String(e.from);
    const toId = String(e.to);
    const bothVisible = !visibleSet || (visibleSet.has(fromId) && visibleSet.has(toId));
    const isInspectedEdge = Boolean(inspectedEdgeId) && String(e.id) === inspectedEdgeId;
    const isConnectedToSelected = isInspectedEdge || (Boolean(selectedId) && (fromId === selectedId || toId === selectedId));
    const isDirectedCit = Boolean(e.is_directed_citation) || e.arrows === "to" || Boolean(e.arrows?.to?.enabled);
    if (!showOntologyEdges && !isDirectedCit) {
      updates.push({ id: e.id, hidden: true, physics: false });
      continue;
    }

    if (!isDirectedCit && !topEdgeIds.has(e.id) && !isConnectedToSelected) {
      updates.push({ id: e.id, hidden: true, physics: false });
      continue;
    }

    const groupDimScale = (!bothVisible && !isConnectedToSelected) ? 0.22 : 1.0;

    const weight = Math.max(1, Number(e.weight || 1));
    const width = Math.min(cfg.baseWidth + (weight - 1) * cfg.weightWidthSlope, cfg.maxWidth);
    const strengthMix = groupDimScale * Math.min(cfg.baseOpacity + (weight - 1) * cfg.weightOpacitySlope, cfg.maxOpacity);

    if (isConnectedToSelected && isDirectedCit) {
      const resolved = resolveEdgeStance(e);
      const isCitation = true;
      let targetHex;
      let mixRatio = Math.max(0.68, cfg.selectedOpacity);
      let arrowSpec = { to: { enabled: false } };

      if (isInspectedEdge) {
        targetHex = STANCE_COLORS[resolved.stance] || themeColors.citing;
        mixRatio = 0.96;
        arrowSpec = { to: { enabled: true, scaleFactor: 0.9 } };
      } else if (STANCE_COLORS[resolved.stance]) {
        targetHex = STANCE_COLORS[resolved.stance];
      } else if (isCitation && fromId === selectedId) {
        targetHex = themeColors.citing;
        arrowSpec = { to: { enabled: true, scaleFactor: 0.65 } };
      } else if (isCitation && toId === selectedId) {
        targetHex = themeColors.citedBy;
        arrowSpec = { to: { enabled: true, scaleFactor: 0.65 } };
      } else {
        targetHex = themeColors.shared;
        mixRatio = Math.min(0.66, cfg.selectedOpacity);
      }

      const solidHex = blendHexOpaque(themeColors.bgMain, targetHex, mixRatio);
      updates.push({
        id: e.id,
        hidden: false, physics: true,
        width: Math.max(width, cfg.selectedMinWidth),
        arrows: arrowSpec,
        color: { color: solidHex, highlight: solidHex, hover: solidHex, inherit: false, opacity: 1.0 },
      });
    } else if (isConnectedToSelected && !isDirectedCit && showOntologyEdges) {
      const midHex = blendHexOpaque(themeColors.bgMain, themeColors.shared, 0.07);
      updates.push({
        id: e.id,
        hidden: false, physics: true,
        width: 0.7,
        arrows: { to: { enabled: false } },
        color: { color: midHex, highlight: midHex, hover: midHex, inherit: false, opacity: 1.0 },
      });
    } else if (selectedId) {
      updates.push({ id: e.id, hidden: false, physics: true, width: 0.5, arrows: { to: { enabled: false } }, color: { color: "rgba(0,0,0,0)", highlight: "rgba(0,0,0,0)", hover: "rgba(0,0,0,0)", inherit: false, opacity: 0 } });
      continue;
    } else {
      const metaFrom = metadata[e.from] || metadata[fromId];
      const rawDomainHex = metaFrom?.primary_color || themeColors.shared;
      const domainHex = typeof window.adaptGraphElementColorForTheme === "function" ? window.adaptGraphElementColorForTheme(rawDomainHex) : rawDomainHex;
      const mixRatio = strengthMix;
      const solidHex = blendHexOpaque(themeColors.bgMain, domainHex, mixRatio);

      updates.push({
        id: e.id,
        hidden: false, physics: true,
        width,
        arrows: { to: { enabled: false } },
        color: { color: solidHex, highlight: solidHex, hover: solidHex, inherit: false, opacity: 1.0 },
      });
    }
  }

  window.visEdges.update(updates);
}


















