(function () {
  window._surfLayersState = { layers: [], activeLayerId: "root" };
  window._surfCandidateModalState = { sourceId: "", shortTitle: "", candidates: [], filterDir: "all", query: "" };

  function getNodeShortLabel(sourceId) {
    const m = window.graphState?.metadata?.[sourceId];
    if (!m) return sourceId;
    const firstAuth = String(m.authors || "").split(";")[0].split(",")[0].trim() || "Paper";
    return `${firstAuth}${m.year ? ` (${m.year})` : ""}`;
  }

  window.getSurfAncestorChain = function (layerId) {
    const layers = window._surfLayersState?.layers || [];
    const byId = new Map(layers.map((l) => [l.id, l]));
    const chain = [];
    let cur = byId.get(layerId);
    const guard = new Set();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      chain.unshift(cur.id);
      const pid = cur.parentLayerId || "root";
      if (pid === "root") break;
      cur = byId.get(pid);
    }
    return chain;
  };

  window.getOrderedSurfTreeList = function () {
    const layers = window._surfLayersState?.layers || [];
    const byParent = new Map();
    layers.forEach((l) => {
      const pid = l.parentLayerId || "root";
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(l);
    });
    for (const arr of byParent.values()) {
      arr.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.layerNum ?? 0) - (b.layerNum ?? 0));
    }
    const ordered = [];
    function crawl(parentId, depth) {
      const kids = byParent.get(parentId) || [];
      kids.forEach((k, idx) => {
        ordered.push({ layer: k, depth, siblingIndex: idx, siblingCount: kids.length });
        crawl(k.id, depth + 1);
      });
    }
    crawl("root", 1);
    layers.forEach((l) => {
      if (!ordered.some((o) => o.layer.id === l.id)) {
        ordered.push({ layer: l, depth: 1, siblingIndex: 0, siblingCount: 1 });
      }
    });
    return ordered;
  };

  window.moveSurfSibling = async function (layerId, delta, evt) {
    if (evt) evt.stopPropagation();
    const layers = window._surfLayersState?.layers || [];
    const target = layers.find((l) => l.id === layerId);
    if (!target) return;
    const pid = target.parentLayerId || "root";
    const siblings = layers
      .filter((l) => (l.parentLayerId || "root") === pid)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.layerNum ?? 0) - (b.layerNum ?? 0));
    const idx = siblings.findIndex((s) => s.id === layerId);
    const swapIdx = idx + delta;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;
    const tmp = siblings[idx];
    siblings[idx] = siblings[swapIdx];
    siblings[swapIdx] = tmp;
    const orderMap = {};
    siblings.forEach((s, i) => { s.sortOrder = i; orderMap[s.id] = i; });
    renderSurfBreadcrumbBar(); if (typeof window.bakeFrozenSurfUnderlay === "function") requestAnimationFrame(() => window.bakeFrozenSurfUnderlay());
    await fetch("/api/sources/surf-layers/reorder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_map: orderMap }),
    });
  };

  window.triggerSurfLayerSettlePhase = function (durationMs = 1500) {
    clearTimeout(window._surfSettleTimer);
    window._surfEdgeSettleActive = true;
    if (typeof executeCombinedFilter === "function") executeCombinedFilter();
    if (window.network) window._surfForceSim = true; window.network.startSimulation(); window.network.once("stabilizationIterationsDone", () => { window._surfForceSim = false; if (window.network && !window.activeDraggingAnchorId) window.network.stopSimulation(); });
    window._surfSettleTimer = setTimeout(() => {
      window._surfEdgeSettleActive = false;
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      if (window.network) {
        window.network.stopSimulation();
        window._surfForceSim = true; window.network.startSimulation(); window.network.once("stabilizationIterationsDone", () => { window._surfForceSim = false; if (window.network && !window.activeDraggingAnchorId) window.network.stopSimulation(); });
      }
    }, durationMs);
  };

  window._layerPhysicsProfiles = window._layerPhysicsProfiles || {};
  window._layerPhysicsSaveTimer = null;

  function parsePhysObj(raw) {
    if (!raw) return null;
    if (typeof raw === "string") {
      try { return JSON.parse(raw); } catch (_) { return null; }
    }
    return typeof raw === "object" && !Array.isArray(raw) && raw.gravitationalConstant !== undefined ? { ...raw } : null;
  }

  window.getCurrentSliderPhysics = function () {
    return {
      gravitationalConstant: parseInt(document.getElementById("physics-gravity")?.value || "-100", 10),
      springLength: parseInt(document.getElementById("physics-distance")?.value || "140", 10),
      damping: parseInt(document.getElementById("physics-damping")?.value || "55", 10) / 100,
      maxVelocity: parseInt(document.getElementById("physics-maxvel")?.value || "14", 10),
    };
  };

  window.recordActiveLayerPhysics = function (physObj) {
    if (window._applyingLayerPhysics) return;
    const actId = window._surfLayersState?.activeLayerId || "root";
    window._layerPhysicsProfiles[actId] = { ...physObj };
    const layerObj = (window._surfLayersState?.layers || []).find((l) => l.id === actId);
    if (layerObj) layerObj.physics = { ...physObj };
    if (actId !== "root") {
      clearTimeout(window._layerPhysicsSaveTimer);
      window._layerPhysicsSaveTimer = setTimeout(() => {
        fetch("/api/sources/surf-layers/physics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ layer_id: actId, physics: physObj }),
        });
      }, 350);
    }
  };

  window.applyLayerPhysicsProfile = function (layerId) {
    const targetId = layerId || window._surfLayersState?.activeLayerId || "root";
    if (!window._layerPhysicsProfiles.root) {
      const rootP = parsePhysObj(window.graphState?.settings?.physics);
      if (rootP) window._layerPhysicsProfiles.root = rootP;
    }
    const layerObj = (window._surfLayersState?.layers || []).find((l) => l.id === targetId);
    const savedLayerP = parsePhysObj(layerObj?.physics);
    const prof = window._layerPhysicsProfiles[targetId] || savedLayerP || window._layerPhysicsProfiles.root || window.getCurrentSliderPhysics();
    window._layerPhysicsProfiles[targetId] = { ...prof };

    window._applyingLayerPhysics = true;
    try {
      const gEl = document.getElementById("physics-gravity");
      const dEl = document.getElementById("physics-distance");
      const dpEl = document.getElementById("physics-damping");
      const mvEl = document.getElementById("physics-maxvel");
      if (gEl && prof.gravitationalConstant !== undefined) gEl.value = prof.gravitationalConstant;
      if (dEl && prof.springLength !== undefined) dEl.value = prof.springLength;
      if (dpEl && prof.damping !== undefined) dpEl.value = Math.round(Number(prof.damping) * 100);
      if (mvEl && prof.maxVelocity !== undefined) mvEl.value = prof.maxVelocity;

      const grav = Number(prof.gravitationalConstant ?? -100);
      const dist = Number(prof.springLength ?? 140);
      const damp = Number(prof.damping ?? 0.55);
      const maxVel = Number(prof.maxVelocity ?? 14);
      const dampPct = Math.round(damp * 100);

      if (document.getElementById("val-gravity")) document.getElementById("val-gravity").textContent = grav;
      if (document.getElementById("val-distance")) document.getElementById("val-distance").textContent = dist;
      if (document.getElementById("val-damping")) document.getElementById("val-damping").textContent = dampPct === 100 ? "100%" : damp.toFixed(2);
      if (document.getElementById("val-maxvel")) document.getElementById("val-maxvel").textContent = maxVel;

      if (window._physicsRampRaf) { cancelAnimationFrame(window._physicsRampRaf); window._physicsRampRaf = null; }
      window._physicsCurrent = { grav, dist };
      window._physicsTarget = { grav, dist, damp, maxVel };

      if (window.network) {
        if (dampPct >= 100) {
          window.network.stopSimulation();
          window.network.setOptions({ physics: { enabled: false } });
        } else {
          window.network.setOptions({
            physics: {
              enabled: true,
              maxVelocity: maxVel,
              forceAtlas2Based: { gravitationalConstant: grav, springLength: dist, damping: damp },
            },
          });
          window._surfForceSim = true; window.network.startSimulation(); window.network.once("stabilizationIterationsDone", () => { window._surfForceSim = false; if (window.network && !window.activeDraggingAnchorId) window.network.stopSimulation(); });
        }
      }
    } finally {
      window._applyingLayerPhysics = false;
    }
  };

  window.fitCameraToActiveSurfLayer = function (animate = true) {
    if (!window.network || !window.visNodes) return;
    const activeIds = window.visNodes
      .get({ filter: (n) => !n.hidden && !n.is_anchor })
      .map((n) => n.id);
    if (activeIds.length > 0) {
      window.network.fit({ nodes: activeIds, animation: animate });
    } else {
      window.network.fit({ animation: animate });
    }
  };



  window._surfLayerFittedOnce = window._surfLayerFittedOnce || new Set();
  window._layerSnapshots = window._layerSnapshots || {};

  function getLayerMemberIdSet(layerId) {
    const ids = new Set();
    if (!layerId || layerId === "root") return ids;
    const layerObj = (window._surfLayersState?.layers || []).find((l) => l.id === layerId);
    if (layerObj?.anchorId) ids.add(String(layerObj.anchorId));
    if (layerObj?.nodeIds) layerObj.nodeIds.forEach((id) => ids.add(String(id)));
    const tag = `#Meta:SurfLayer:${layerId}`;
    Object.values(window.graphState?.metadata || {}).forEach((m) => {
      if ((m.tags || []).includes(tag)) ids.add(String(m.id));
    });
    const rat = `SurfLayer:${layerId}`;
    (window.graphState?.edges || []).forEach((e) => {
      if (String(e.stance_rationale || "") === rat) {
        ids.add(String(e.from));
        ids.add(String(e.to));
      }
    });
    return ids;
  }

  window.bakeLayerSnapshot = function (layerId, excludeLayerId = "") {
    const lid = layerId || window._surfLayersState?.activeLayerId || "root";
    if (!window.network || !window.visNodes || !window.graphState) return;

    const liveNodes = window.visNodes.get({ filter: (n) => !n.hidden && !n.is_anchor });
    if (!liveNodes.length) return;

    const positions = window.network.getPositions(liveNodes.map((n) => n.id));
    const pulledIds = getLayerMemberIdSet(excludeLayerId);
    const drawnNodes = liveNodes.filter((n) => !pulledIds.has(String(n.id)));
    const drawnIds = new Set(drawnNodes.map((n) => String(n.id)));

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    liveNodes.forEach((n) => {
      const p = positions[n.id];
      if (!p || !Number.isFinite(p.x)) return;
      window._frozenLayerCoords = window._frozenLayerCoords || {};
      window._frozenLayerCoords[n.id] = { x: p.x, y: p.y };
      if (!drawnIds.has(String(n.id))) return;
      const r = Number(n.size || 12) + 36;
      if (p.x - r < minX) minX = p.x - r;
      if (p.y - r < minY) minY = p.y - r;
      if (p.x + r > maxX) maxX = p.x + r;
      if (p.y + r > maxY) maxY = p.y + r;
    });
    if (!Number.isFinite(minX) || !drawnNodes.length) {
      delete window._layerSnapshots[`${lid}::${excludeLayerId}`];
      return;
    }

    const worldW = Math.max(1, maxX - minX);
    const worldH = Math.max(1, maxY - minY);
    const maxDim = 960;
    const scale = Math.min(maxDim / worldW, maxDim / worldH, 0.55);
    const w = Math.max(64, Math.ceil(worldW * scale));
    const h = Math.max(64, Math.ceil(worldH * scale));

    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d");
    octx.save();
    octx.filter = "blur(2.5px)";
    octx.scale(scale, scale);
    octx.translate(-minX, -minY);

    octx.globalAlpha = 0.20;
    octx.strokeStyle = "#94a3b8";
    octx.lineWidth = Math.max(1.4, 1.0 / scale);
    octx.beginPath();
    (window.graphState.edges || []).forEach((e) => {
      if (e.is_anchor_edge || !drawnIds.has(String(e.from)) || !drawnIds.has(String(e.to))) return;
      const eRat = String(e.stance_rationale || "");
      if (lid === "root" && eRat.startsWith("SurfLayer:")) return;
      if (lid !== "root" && eRat.startsWith("SurfLayer:") && eRat !== `SurfLayer:${lid}`) return;
      const p1 = positions[e.from];
      const p2 = positions[e.to];
      if (!p1 || !p2) return;
      octx.moveTo(p1.x, p1.y);
      octx.lineTo(p2.x, p2.y);
    });
    octx.stroke();

    octx.globalAlpha = 0.30;
    drawnNodes.forEach((n) => {
      const p = positions[n.id];
      if (!p) return;
      const r = Number(n.size || 10);
      octx.fillStyle = n._underlayColor || n.color?.background || "#64748b";
      octx.beginPath();
      octx.arc(p.x, p.y, r, 0, Math.PI * 2);
      octx.fill();
    });
    octx.restore();

    window._layerSnapshots[`${lid}::${excludeLayerId}`] = { canvas: off, x: minX, y: minY, width: worldW, height: worldH };
  };

  window.bakeFrozenSurfUnderlay = function () {
    const actId = window._surfLayersState?.activeLayerId || "root";
    if (actId === "root") return;
    const chain = typeof window.getSurfAncestorChain === "function" ? window.getSurfAncestorChain(actId) : [actId];
    const parentId = chain.length >= 2 ? chain[chain.length - 2] : "root";
    if (!window._layerSnapshots[`${parentId}::${actId}`]) {
      window.bakeLayerSnapshot(parentId, actId);
    }
  };

  window.drawBakedSurfUnderlay = function (ctx) {
    const actId = window._surfLayersState?.activeLayerId || "root";
    if (actId === "root") return;
    const chain = typeof window.getSurfAncestorChain === "function" ? window.getSurfAncestorChain(actId) : [actId];
    const parentId = chain.length >= 2 ? chain[chain.length - 2] : "root";
    const snap = window._layerSnapshots[`${parentId}::${actId}`];
    if (!snap || !snap.canvas) return;
    ctx.drawImage(snap.canvas, snap.x, snap.y, snap.width, snap.height);
  };

  window._hydratedSurfLayers = window._hydratedSurfLayers || new Set();

  window.rebuildSurfLayersFromGraph = function () {
    const meta = window.graphState?.metadata || {};
    const summaryList = window.graphState?.surf_layers || [];
    const discovered = new Map();
    window._hydratedSurfLayers.clear();

    summaryList.forEach((s) => {
      if (s?.id) discovered.set(s.id, { count: Number(s.count || 0), label: s.label || "", anchorId: s.anchor_id || "", parentLayerId: s.parent_layer_id || "root", layerNum: Number(s.layer_num || 0), sortOrder: Number(s.sort_order ?? 0), physics: s.physics || null, nodeIds: new Set() });
    });

    Object.values(meta).forEach((m) => {
      (m.tags || []).forEach((t) => {
        if (String(t).startsWith("#Meta:SurfLayer:")) {
          const lid = String(t).slice("#Meta:SurfLayer:".length);
          if (!discovered.has(lid)) discovered.set(lid, { count: 0, label: "", anchorId: "", nodeIds: new Set() });
          discovered.get(lid).nodeIds.add(m.id);
        }
      });
    });

    const existingMap = new Map((window._surfLayersState.layers || []).map((l) => [l.id, l]));
    const nextLayers = [];
    for (const [lid, info] of discovered.entries()) {
      const prev = existingMap.get(lid);
      const entry = {
        id: lid,
        label: info.label || prev?.label || `Layer ${nextLayers.length + 1}`,
        anchorId: info.anchorId || prev?.anchorId || "", parentLayerId: info.parentLayerId || prev?.parentLayerId || "root", layerNum: info.layerNum || prev?.layerNum || (nextLayers.length + 1), sortOrder: info.sortOrder ?? prev?.sortOrder ?? nextLayers.length, physics: info.physics || prev?.physics || null,
        nodeIds: info.nodeIds,
        summaryCount: info.count || info.nodeIds.size,
      };
      if (info.nodeIds.size > 0 && info.nodeIds.size >= (info.count || 1)) window._hydratedSurfLayers.add(lid);
      if (false) {
      };
      nextLayers.push(entry);
    }
    window._surfLayersState.layers = nextLayers;
    if (!nextLayers.some((l) => l.id === window._surfLayersState.activeLayerId)) {
      window._surfLayersState.activeLayerId = "root";
    }
    renderSurfBreadcrumbBar(); if (typeof window.bakeFrozenSurfUnderlay === "function") requestAnimationFrame(() => window.bakeFrozenSurfUnderlay());
  };



  window.switchSurfLayer = async function (layerId) {
    const targetId = layerId || "root"; const prevActId = window._surfLayersState?.activeLayerId || "root"; if (prevActId !== targetId && typeof window.bakeLayerSnapshot === "function") window.bakeLayerSnapshot(prevActId, targetId); window._layerPhysicsProfiles[prevActId] = window.getCurrentSliderPhysics(); window._surfLayersState.activeLayerId = targetId; window._frozenLayerCoords = window._frozenLayerCoords || {}; if (window.network && window.visNodes) { const allPos = window.network.getPositions(); Object.entries(allPos).forEach(([id, p]) => { if (p && Number.isFinite(p.x)) window._frozenLayerCoords[id] = { x: p.x, y: p.y }; }); }
    if (window._nodeSpawnTimestamps) window._nodeSpawnTimestamps.clear();
    if (window._unreadEditedNodes) window._unreadEditedNodes.clear();

    if (targetId !== "root" && !window._hydratedSurfLayers.has(targetId)) {
      try {
        if (typeof showLoadingToast === "function") showLoadingToast("Loading layer"); else showToast("Loading layer...", 4000);
        const ancestors = typeof window.getSurfAncestorChain === "function" ? window.getSurfAncestorChain(targetId) : [targetId];
        const stackSet = new Set([...(window._hydratedSurfLayers || []), ...ancestors, targetId]);
        const stackIds = [...stackSet].join(",");
        const res = await fetch(`/api/sources/surf-layer/${encodeURIComponent(targetId)}?stack=${encodeURIComponent(stackIds)}`);
        const data = await res.json();
        if (res.ok && data.graph && typeof applyGraphState === "function") {
          window._suppressSpawnDoorbells = true;
          try {
            applyGraphState(data.graph, false);
          } finally {
            window._suppressSpawnDoorbells = false;
          }
          stackSet.forEach((id) => window._hydratedSurfLayers.add(id)); if (typeof showToast === "function") showToast("Layer ready", 1200);
        }
      } catch (err) {
        showToast(`Layer load error: ${err.message}`, 4000);
      }
    }
    window._surfLayersState.activeLayerId = targetId;
    window.activeSelectedNode = null;
    window._surfForceSim = true;
    renderSurfBreadcrumbBar();
    if (typeof executeCombinedFilter === "function") executeCombinedFilter();
    if (typeof window.applyLayerPhysicsProfile === "function") window.applyLayerPhysicsProfile(targetId);
    window._surfForceSim = false;
    if (targetId !== "root" && !window._surfLayerFittedOnce.has(targetId) && typeof window.fitCameraToActiveSurfLayer === "function") { window._surfLayerFittedOnce.add(targetId); setTimeout(() => window.fitCameraToActiveSurfLayer(true), 120); }
  };

  window.deleteSurfLayer = async function (layerId, evt) {
    if (evt) evt.stopPropagation();
    if (!layerId) return;
    try {
      const res = await fetch(`/api/sources/surf-layer/${encodeURIComponent(layerId)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) return showToast(data.detail || "Could not delete layer.", 4000);
      window._surfLayersState.layers = (window._surfLayersState.layers || []).filter((l) => l.id !== layerId);
      if (window._surfLayersState.activeLayerId === layerId) window._surfLayersState.activeLayerId = "root";
      window.activeSelectedNode = null;
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      renderSurfBreadcrumbBar(); if (typeof window.bakeFrozenSurfUnderlay === "function") requestAnimationFrame(() => window.bakeFrozenSurfUnderlay());
      window._surfEdgeSettleActive = false; if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      if (window.network) setTimeout(() => window.network.fit({ animation: true }), 100);
      if (typeof refreshUndoRedoButtons === "function") refreshUndoRedoButtons(); showToast(`Removed layer (${data.deleted_stubs || 0} unpinned nodes removed).`);
    } catch (err) {
      showToast(`Delete layer error: ${err.message}`, 4000);
    }
  };
  function ensureSurfPreviewModal() {
    let backdrop = document.getElementById("surf-preview-modal");
    if (backdrop) return backdrop;
    backdrop = document.createElement("div");
    backdrop.id = "surf-preview-modal";
    backdrop.className = "modal-backdrop hidden";
    backdrop.style.zIndex = "1400";
    backdrop.innerHTML = `
      <div class="modal-card" style="width:680px;max-width:94vw;max-height:84vh;display:flex;flex-direction:column;">
        <div class="modal-header" style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span style="font-weight:700;font-size:13px;">Surf Citation Network</span>
            <span id="surf-modal-subtitle" class="muted" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
          </div>
          <button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('surf-preview-modal').classList.add('hidden')">×</button>
        </div>
        <div style="padding:8px 14px;border-bottom:1px solid var(--border-dim);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:var(--bg-panel);">
          <div style="display:inline-flex;gap:4px;">
            <button type="button" class="btn btn-sm btn-primary" id="surf-dir-all" onclick="setSurfCandidateDir('all')">All</button>
            <button type="button" class="btn btn-sm btn-outline" id="surf-dir-reference" onclick="setSurfCandidateDir('reference')">References</button>
            <button type="button" class="btn btn-sm btn-outline" id="surf-dir-citing" onclick="setSurfCandidateDir('citing')">Citing Works</button>
          </div>
          <div style="display:inline-flex;align-items:center;gap:6px;">
            <input type="text" id="surf-cand-search" placeholder="Filter candidates..." oninput="window._surfCandidateModalState.query=this.value;renderSurfCandidateRows();" style="font-size:11px;padding:3px 7px;height:24px;width:170px;" />
            <button type="button" class="btn btn-sm btn-outline" onclick="toggleAllSurfCandidates(true)">All</button>
            <button type="button" class="btn btn-sm btn-outline" onclick="toggleAllSurfCandidates(false)">None</button>
          </div>
        </div>
        <div id="surf-candidate-list" style="flex:1 1 auto;min-height:180px;overflow-y:auto;padding:8px 14px;display:flex;flex-direction:column;gap:5px;"></div>
        <div style="padding:10px 14px;border-top:1px solid var(--border-dim);display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--bg-panel);">
          <span id="surf-selected-count" class="muted" style="font-size:11px;">0 selected</span>
          <div style="display:inline-flex;gap:8px;">
            <button type="button" class="btn btn-sm btn-outline" onclick="commitSelectedSurfCandidates('current_layer')">Add to Current Layer</button>
            <button type="button" class="btn btn-sm btn-primary" onclick="commitSelectedSurfCandidates('new_layer')">Spawn in New Layer</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    return backdrop;
  }

  window.setSurfCandidateDir = function (dir) {
    window._surfCandidateModalState.filterDir = dir;
    ["all", "reference", "citing"].forEach((d) => {
      const b = document.getElementById(`surf-dir-${d}`);
      if (b) b.className = `btn btn-sm ${d === dir ? "btn-primary" : "btn-outline"}`;
    });
    renderSurfCandidateRows();
  };

  window.toggleAllSurfCandidates = function (checked) {
    const st = window._surfCandidateModalState;
    const q = (st.query || "").toLowerCase();
    st.candidates.forEach((c) => {
      if (st.filterDir !== "all" && c.direction !== st.filterDir) return;
      if (q && !`${c.title} ${c.authors} ${c.year}`.toLowerCase().includes(q)) return;
      c._checked = checked;
    });
    renderSurfCandidateRows();
  };

  window.renderSurfCandidateRows = function () {
    const st = window._surfCandidateModalState;
    const listEl = document.getElementById("surf-candidate-list");
    const countEl = document.getElementById("surf-selected-count");
    if (!listEl) return;

    const q = (st.query || "").toLowerCase();
    const filtered = st.candidates.filter((c) => {
      if (st.filterDir !== "all" && c.direction !== st.filterDir) return false;
      if (q && !`${c.title} ${c.authors} ${c.year}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const selectedTotal = st.candidates.filter((c) => c._checked).length;
    if (countEl) countEl.textContent = `${selectedTotal} selected of ${st.candidates.length}`;
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state" style="margin:auto;">No matching references or citing works.</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((c) => {
      const idx = st.candidates.indexOf(c);
      const badge = c.direction === "citing"
        ? `<span style="font-size:9.5px;padding:1px 5px;border-radius:3px;background:rgba(56,189,248,0.16);color:#38bdf8;border:1px solid rgba(56,189,248,0.4);">Citing</span>`
        : `<span style="font-size:9.5px;padding:1px 5px;border-radius:3px;background:rgba(168,85,247,0.16);color:#c084fc;border:1px solid rgba(168,85,247,0.4);">Ref</span>`;
      const inLib = (c.existing_layers && c.existing_layers.length) ? `<span style="font-size:9.5px;color:#4ade80;margin-left:6px;">● In ${escapeHtml(c.existing_layers.join(", "))}</span>` : "";
      return `<label style="display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border:1px solid var(--border-dim);border-radius:4px;cursor:pointer;background:var(--bg-elevated);">
        <input type="checkbox" ${c._checked ? "checked" : ""} onchange="window._surfCandidateModalState.candidates[${idx}]._checked=this.checked;renderSurfCandidateRows();" style="margin-top:3px;" />
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
            ${badge}
            <span style="font-weight:700;font-size:11.5px;color:var(--text-bright);">${escapeHtml(c.title)}</span>
          </div>
          <div class="muted" style="font-size:10.5px;">${escapeHtml(c.authors || "Unknown")} (${escapeHtml(c.year || "N/A")}) · ${c.citation_count || 0} citations${inLib}</div>
        </div>
      </label>`;
    }).join("");
  };
  window.surfBibliographyForNode = async function (sourceId) {
    if (!sourceId) return;
    const shortTitle = getNodeShortLabel(sourceId);
    const modal = ensureSurfPreviewModal();
    document.getElementById("surf-modal-subtitle").textContent = `— ${shortTitle}`;
    document.getElementById("surf-candidate-list").innerHTML = `<div class="empty-state" style="margin:auto;">Querying references & citing works for ${escapeHtml(shortTitle)}...</div>`;
    modal.classList.remove("hidden");

    try {
      const res = await fetch("/api/sources/surf-candidates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: sourceId }),
      });
      const data = await res.json();
      if (!res.ok) {
        document.getElementById("surf-candidate-list").innerHTML = `<div class="empty-state">${escapeHtml(data.detail || "Lookup failed")}</div>`;
        return;
      }
      const cands = (data.candidates || []).map((c) => ({ ...c, _checked: false }));
      window._surfCandidateModalState = { sourceId, shortTitle, candidates: cands, filterDir: "all", query: "" };
      document.getElementById("surf-cand-search").value = "";
      setSurfCandidateDir("all");
    } catch (err) {
      document.getElementById("surf-candidate-list").innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  };

  window.commitSelectedSurfCandidates = async function (mode) {
    const st = window._surfCandidateModalState;
    const picked = (st.candidates || []).filter((c) => c._checked);
    if (!picked.length) return showToast("Select at least one paper first.", 3000);

    const isNew = mode === "new_layer";
    const existingNums = (window._surfLayersState.layers || []).map((l) => Number(l.layerNum || 0)); const layerIdx = Math.max(0, ...existingNums) + 1;
    const curAct = window._surfLayersState?.activeLayerId || "root"; const layerId = isNew ? `L${layerIdx}_${Date.now().toString(36).slice(-4)}` : (curAct !== "root" ? curAct : "");

    document.getElementById("surf-preview-modal")?.classList.add("hidden");
    showToast(isNew ? `Spawning Layer ${layerIdx} (${picked.length} papers)...` : `Adding ${picked.length} papers to current layer...`, 12000);

    try {
      const res = await fetch("/api/sources/surf-commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: st.sourceId, mode, layer_id: layerId, parent_layer_id: curAct, papers: picked }),
      });
      const data = await res.json();
      if (!res.ok) return showToast(data.detail || "Could not add surfed papers.", 4000);

      if (isNew && layerId) {
        window._surfLayersState.layers.push({
          id: layerId,
          label: `Layer ${layerIdx}: ${st.shortTitle}`,
          anchorId: st.sourceId, parentLayerId: curAct, layerNum: layerIdx, sortOrder: (window._surfLayersState.layers || []).filter((l) => (l.parentLayerId || "root") === curAct).length,
          nodeIds: new Set([st.sourceId, ...(data.node_ids || [])]),
        });
        window._surfLayersState.activeLayerId = layerId;
      }

      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      window.activeSelectedNode = null;
      renderSurfBreadcrumbBar(); if (typeof window.bakeFrozenSurfUnderlay === "function") requestAnimationFrame(() => window.bakeFrozenSurfUnderlay());
      window._surfEdgeSettleActive = false; if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      if (window.network) setTimeout(() => window.network.fit({ animation: true }), 120);
      if (typeof refreshUndoRedoButtons === "function") refreshUndoRedoButtons(); showToast(isNew ? `Spawned Layer ${layerIdx} above lower pane!` : `Added ${data.count} papers to active layer!`);
    } catch (err) {
      showToast(`Commit error: ${err.message}`, 4000);
    }
  };

  function renderSurfBreadcrumbBar() {
    const layers = window._surfLayersState?.layers || [];
    let bar = document.getElementById("surf-layer-breadcrumb-bar");
    if (!layers.length) return bar && bar.remove();
    const host = document.getElementById("canvas-stage") || document.body;
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "surf-layer-breadcrumb-bar";
      bar.style.cssText = "position:absolute;top:10px;left:12px;z-index:25;display:flex;align-items:flex-start;gap:6px;background:color-mix(in srgb, var(--bg-panel) 84%, transparent);border:1px solid var(--border-dim);border-radius:4px;padding:5px 8px;backdrop-filter:blur(6px);font-size:11px;max-width:calc(100% - 90px);overflow-x:auto;";
      host.appendChild(bar);
    }

    const byParent = new Map();
    layers.forEach((l) => {
      const pid = l.parentLayerId || "root";
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(l);
    });
    for (const arr of byParent.values()) {
      arr.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.layerNum ?? 0) - (b.layerNum ?? 0));
    }

    const cur = window._surfLayersState.activeLayerId || "root";

    function renderBranchStack(parentId, depth) {
      const kids = byParent.get(parentId) || [];
      if (!kids.length) return "";
      const rows = kids.map((l, idx) => {
        const hydCnt = Math.max(0, l.nodeIds.size - (l.anchorId && l.nodeIds.has(l.anchorId) ? 1 : 0));
        const cnt = Math.max(hydCnt, Number(l.summaryCount || 0));
        const moveUp = kids.length > 1 && idx > 0
          ? `<button type="button" class="btn btn-sm btn-outline" title="Move branch up" style="padding:1px 4px;font-size:9px;border-left:none;border-radius:0;color:var(--text-muted);" onclick="moveSurfSibling('${l.id}', -1, event)">▲</button>`
          : "";
        const moveDown = kids.length > 1 && idx < kids.length - 1
          ? `<button type="button" class="btn btn-sm btn-outline" title="Move branch down" style="padding:1px 4px;font-size:9px;border-left:none;border-radius:0;color:var(--text-muted);" onclick="moveSurfSibling('${l.id}', 1, event)">▼</button>`
          : "";
        const childCol = renderBranchStack(l.id, depth + 1);
        return `<div style="display:flex;align-items:flex-start;gap:5px;">
          <span class="muted" style="line-height:20px;font-family:var(--font-mono, monospace);font-size:10px;user-select:none;">${kids.length > 1 ? (idx === kids.length - 1 ? "└─" : "├─") : "─"}</span>
          <span style="display:inline-flex;align-items:stretch;flex-shrink:0;">
            <button type="button" class="btn btn-sm ${cur === l.id ? "btn-primary" : "btn-outline"}" style="padding:1px 7px;font-size:10.5px;border-top-right-radius:0;border-bottom-right-radius:0;white-space:nowrap;" onclick="switchSurfLayer('${l.id}')">${escapeHtml(l.label)} (${cnt})</button>${moveUp}${moveDown}
            <button type="button" class="btn btn-sm btn-outline" title="Delete Layer" style="padding:1px 5px;font-size:10.5px;border-left:none;border-top-left-radius:0;border-bottom-left-radius:0;color:var(--text-muted);" onclick="deleteSurfLayer('${l.id}', event)">×</button>
          </span>
          ${childCol}
        </div>`;
      }).join("");
      return `<div style="display:flex;flex-direction:column;gap:4px;">${rows}</div>`;
    }

    bar.innerHTML = `
      <button type="button" class="btn btn-sm ${cur === "root" ? "btn-primary" : "btn-outline"}" style="padding:1px 7px;font-size:10.5px;flex-shrink:0;" onclick="switchSurfLayer('root')">Base Layer</button>
      ${renderBranchStack("root", 1)}
    `;
  }
})();








































