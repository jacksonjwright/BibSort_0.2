(function () {
  const DEFS = [
    { id: "discover", icon: "⌕", title: "Research: Find Papers & Ask Library", backdropId: "discovery-modal", bodySel: ".modal-body", headerSel: ".modal-header", defaultDocked: false },
    { id: "tree", icon: "⑂", title: "Ontology Tree", panelId: "sidebar-tree-dock", bodySel: "#ontology-tree-body", headerSel: "#sidebar-tree-header", defaultDocked: true },
    { id: "inspector", icon: "▤", title: "Inspector", panelId: "sidebar-inspector-dock", bodySel: "#sidebar-content", headerSel: "#sidebar-inspector-header", defaultDocked: true },
    { id: "preferences", icon: "◐", title: "Preferences & Themes", backdropId: "settings-modal", bodySel: ".modal-body", headerSel: ".modal-header", defaultDocked: false },
    { id: "pipeline", icon: "⚙", title: "4-Axis Pipeline", backdropId: "ontology-modal", bodySel: ".modal-body", headerSel: ".modal-header", defaultDocked: false },
    { id: "pdf_reader", icon: "❐", title: "PDF Reader", panelId: "pdf-reader-dock", bodySel: "#pdf-reader-body", headerSel: "#pdf-reader-header", defaultDocked: false },
  ];
  const BY_ID = Object.fromEntries(DEFS.map((d) => [d.id, d]));
  let topZ = 1300;

  function redrawKeepCamera() {
    if (!window.network) return;
    const vp = window.network.getViewPosition(), sc = window.network.getScale();
    requestAnimationFrame(() => {
      window.network.setSize("100%", "100%");
      window.network.moveTo({ position: vp, scale: sc, animation: false });
      window.network.redraw();
      if (typeof slideFloatingOverlayLabels === "function") slideFloatingOverlayLabels();
    });
  }

  function buildControlsPanel() {
    if (document.getElementById("floating-controls-panel")) return;
    const panel = document.createElement("div");
    panel.id = "floating-controls-panel";
    panel.style.cssText = "display:none;flex-direction:column;background:var(--bg-panel);border:1px solid var(--border-hard);";
    panel.innerHTML = `<div class="floating-controls-header tree-popover-header" style="flex:0 0 36px;height:36px;display:flex;justify-content:space-between;align-items:center;padding:0 10px;box-sizing:border-box;"><span style="font-weight:700;">Library Search</span></div><div class="panel-scroll-body" style="padding:12px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;"></div>`;
    document.body.appendChild(panel);
    const body = panel.querySelector(".panel-scroll-body");

    const sf = document.getElementById("search-field"), si = document.getElementById("search-input");
    if (sf && si) {
      sf.style.cssText = "width:100%;max-width:none;margin-bottom:6px;";
      si.style.cssText = "width:100%;box-sizing:border-box;";
      const g = document.createElement("div");
      g.innerHTML = `<div style="font-size:10px;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-bottom:6px;">Filter Nodes</div>`;
      g.append(sf, si);
      body.appendChild(g);
    }

    const fb = document.getElementById("filter-bar");
    if (fb) {
      fb.style.setProperty("justify-content", "flex-start", "important");
      fb.style.setProperty("gap", "14px", "important");
      fb.style.setProperty("padding", "0 14px", "important"); fb.style.setProperty("height", "40px", "important");
      fb.querySelectorAll(".bar-divider").forEach((el) => {
        if (!el.querySelector("input, select, button")) el.style.display = "none";
      });
    }
    const phg = document.getElementById("physics-and-history-group");
    if (phg) phg.style.setProperty("gap", "18px", "important");
    const sc = document.getElementById("sidebar-content"); if (sc && typeof renderAllCitationsDirectory === "function") renderAllCitationsDirectory(sc);
  }

  function ensureLeftIconRail() {
    const dash = document.getElementById("dashboard-wrapper");
    if (!dash) return null;
    let rail = document.getElementById("left-icon-rail");
    if (!rail) {
      rail = document.createElement("div");
      rail.id = "left-icon-rail";
      rail.style.cssText = "flex:0 0 40px;width:40px;height:100vh;background:transparent;border-right:none;display:flex;flex-direction:column;align-items:center;padding:8px 0;gap:6px;z-index:55;user-select:none;box-sizing:border-box;";

      const fileActions = [
        {
          id: "rail-action-load",
          title: "Load / Switch Project",
          svg: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.6l1.4 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4.5z"/></svg>',
          onClick: () => { if (typeof openProjectModal === "function") openProjectModal(); },
        },
        {
          id: "rail-action-import",
          title: "Import Sources (.ris, .bib, .csv, .json, .pdf)",
          svg: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v8"/><polyline points="5 7.5 8 10.5 11 7.5"/><path d="M2.5 11.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2"/></svg>',
          onClick: () => { if (typeof triggerBatchPdfPicker === "function") triggerBatchPdfPicker(); },
        },
        {
          id: "rail-action-export",
          title: "Export / Save Project",
          svg: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10V2"/><polyline points="5 4.5 8 1.5 11 4.5"/><path d="M2.5 11.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2"/></svg>',
          onClick: () => { if (typeof openExportModal === "function") openExportModal(); },
        },
      ];
      fileActions.forEach((fa) => {
        const b = document.createElement("button");
        b.type = "button";
        b.id = fa.id;
        b.title = fa.title;
        b.innerHTML = fa.svg;
        b.style.cssText = "width:28px;height:28px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--text-muted);cursor:pointer;display:flex;align-items:center;justify-content:center;";
        b.onmouseenter = () => { b.style.color = "var(--accent)"; b.style.background = "var(--bg-elevated)"; };
        b.onmouseleave = () => { b.style.color = "var(--text-muted)"; b.style.background = "transparent"; };
        b.onclick = fa.onClick;
        rail.appendChild(b);
      });
      const sep = document.createElement("div");
      sep.style.cssText = "width:20px;height:1px;background:var(--border-hard);margin:2px 0;flex-shrink:0;";
      rail.appendChild(sep);

      const aiBtn = document.createElement("button");
      aiBtn.type = "button";
      aiBtn.id = "left-rail-btn-ai";
      aiBtn.title = "AI Provider & Keys (Offline)";
      aiBtn.textContent = "◈";
      aiBtn.style.cssText = "width:28px;height:28px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--text-muted);font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;";
      aiBtn.onclick = (e) => { e.stopPropagation(); if (typeof toggleScholarlyApiPopover === "function") toggleScholarlyApiPopover(false); if (typeof toggleTopbarApiPopover === "function") toggleTopbarApiPopover(); };
      rail.appendChild(aiBtn);

      const apiBtn = document.createElement("button");
      apiBtn.type = "button";
      apiBtn.id = "left-rail-btn-scholarly-api";
      apiBtn.title = "Scholarly APIs: Online (OpenAlex, Crossref, S2 & Free PDFs)";
      apiBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.2"/><ellipse cx="8" cy="8" rx="2.8" ry="6.2"/><line x1="1.8" y1="8" x2="14.2" y2="8"/></svg>';
      apiBtn.style.cssText = "width:28px;height:28px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--accent);font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;";
      apiBtn.onclick = (e) => { e.stopPropagation(); if (typeof toggleTopbarApiPopover === "function") toggleTopbarApiPopover(false); if (typeof toggleScholarlyApiPopover === "function") toggleScholarlyApiPopover(); };
      rail.appendChild(apiBtn);

      DEFS.forEach((d) => {
        if (d.id === "discover") {
          const sep2 = document.createElement("div");
          sep2.style.cssText = "width:20px;height:1px;background:var(--border-hard);margin:2px 0;flex-shrink:0;";
          rail.appendChild(sep2);
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.id = `left-rail-btn-${d.id}`;
        btn.title = d.title;
        btn.textContent = d.icon;
        btn.style.cssText = "width:28px;height:28px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--text-muted);font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;";
        btn.onclick = () => window.toggleRailPanel(d.id);
        rail.appendChild(btn);
      });

      const ghLink = document.createElement("a");
      ghLink.id = "left-rail-github-link";
      ghLink.href = "https://github.com";
      ghLink.target = "_blank";
      ghLink.rel = "noopener noreferrer";
      ghLink.title = "View GitHub Repository";
      ghLink.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
      ghLink.style.cssText = "margin-top:auto;width:28px;height:28px;border-radius:5px;color:var(--text-muted);display:flex;align-items:center;justify-content:center;text-decoration:none;";
      ghLink.onmouseenter = () => { ghLink.style.color = "var(--accent)"; ghLink.style.background = "var(--bg-elevated)"; };
      ghLink.onmouseleave = () => { ghLink.style.color = "var(--text-muted)"; ghLink.style.background = "transparent"; };
      rail.appendChild(ghLink);

      dash.prepend(rail);
    }
    return rail;
  }
  function rebuildRightSplitters() {
    const rsb = document.getElementById("right-sidebar");
    if (!rsb) return;
    rsb.querySelectorAll(".dock-dynamic-splitter").forEach((s) => s.remove());
    document.getElementById("sidebar-split-handle")?.remove();
    const panels = [...rsb.querySelectorAll(":scope > .dockable-panel")].filter((p) => p.style.display !== "none");
    if (!panels.length) return;
    const pct = Math.floor(100 / panels.length);
    panels.forEach((p, i) => { p.style.maxHeight = "none"; p.style.flex = i === panels.length - 1 ? "1 1 auto" : `0 0 ${pct}%`; });
    for (let i = 0; i < panels.length - 1; i++) {
      const u = panels[i], l = panels[i + 1];
      const sp = Object.assign(document.createElement("div"), { className: "dock-dynamic-splitter", innerHTML: `<span style="width:28px;height:2px;background:var(--border-hard);display:block;opacity:0.75;"></span>` });
      sp.style.cssText = "flex:0 0 6px;cursor:row-resize;background:var(--bg-elevated);border-top:1px solid var(--border-hard);border-bottom:1px solid var(--border-hard);display:flex;align-items:center;justify-content:center;user-select:none;";
      let drag = false;
      sp.onmousedown = (e) => { e.preventDefault(); drag = true; document.body.style.cursor = "row-resize"; };
      window.addEventListener("mousemove", (e) => { if (!drag) return; const rU = u.getBoundingClientRect(), tot = rU.height + l.getBoundingClientRect().height; u.style.flex = `0 0 ${Math.max(80, Math.min(tot - 80, e.clientY - rU.top))}px`; l.style.flex = "1 1 auto"; });
      window.addEventListener("mouseup", () => { if (drag) { drag = false; document.body.style.cursor = ""; } });
      rsb.insertBefore(sp, l);
    }
  }

  let rightW = 360;

  function ensureRightResizer() {
    const rsb = document.getElementById("right-sidebar");
    if (!rsb) return;
    rsb.style.position = "relative";
    let res = document.getElementById("right-sidebar-resizer");
    if (!res) {
      res = document.createElement("div");
      res.id = "right-sidebar-resizer";
      res.title = "Drag to resize sidebar width";
      rsb.appendChild(res);
      let draggingW = false;
      res.onmousedown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        draggingW = true;
        document.body.style.cursor = "ew-resize";
        document.body.style.userSelect = "none";
      };
      window.addEventListener("mousemove", (e) => {
        if (!draggingW) return;
        e.preventDefault();
        rightW = Math.min(Math.round(window.innerWidth * 0.50), Math.max(260, window.innerWidth - e.clientX));
        rsb.style.setProperty("flex", `0 0 ${rightW}px`, "important");
        rsb.style.setProperty("width", `${rightW}px`, "important");
        if (typeof window.syncCameraPillPosition === "function") window.syncCameraPillPosition();
        redrawKeepCamera();
      });
      window.addEventListener("mouseup", () => {
        if (draggingW) {
          draggingW = false;
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
        }
      });
    }
    res.style.cssText = "position:absolute;left:0;top:0;bottom:0;width:6px;cursor:ew-resize;z-index:999;touch-action:none;";
    rsb.appendChild(res);
  }

  function syncRightSidebar() {
    document.getElementById("left-dock-sidebar")?.remove();
    ensureLeftIconRail();
    ensureRightResizer();
    if (typeof window.syncCameraPillPosition === "function") window.syncCameraPillPosition();
    const rsb = document.getElementById("right-sidebar");
    const fbH = document.getElementById("filter-bar")?.offsetHeight || 43;
    if (rsb) {
      const visibleDocked = [...rsb.querySelectorAll(":scope > .dockable-panel")].filter((p) => p.style.display !== "none");
      rsb.style.setProperty("display", visibleDocked.length ? "flex" : "none", "important");
      if (visibleDocked.length) {
        rsb.style.setProperty("flex", `0 0 ${rightW}px`, "important");
        rsb.style.setProperty("width", `${rightW}px`, "important");
        rebuildRightSplitters();
        visibleDocked.forEach((p, idx) => {
          const hdr = p.querySelector(".modal-header, #sidebar-tree-header, #sidebar-inspector-header, #pdf-reader-header, .floating-controls-header");
          if (!hdr) return;
          const h = idx === 0 ? fbH : 36;
          hdr.style.setProperty("height", `${h}px`, "important");
          hdr.style.setProperty("min-height", `${h}px`, "important");
          hdr.style.setProperty("box-sizing", "border-box", "important");
        });
      }
    }
    DEFS.forEach((d) => {
      const el = document.querySelector(`.dockable-panel[data-panel-key="${d.id}"]`);
      const btn = document.getElementById(`left-rail-btn-${d.id}`);
      if (!btn) return;
      const isVisible = el && el.style.display !== "none" && (el.classList.contains("panel-floating") || el.parentElement?.id === "right-sidebar");
      btn.style.background = isVisible ? "var(--bg-elevated)" : "transparent";
      btn.style.color = isVisible ? "var(--accent)" : "var(--text-muted)";
      btn.style.borderColor = isVisible ? "var(--border-hard)" : "transparent";
    });
    redrawKeepCamera();
  }

  window.dockPanelToRight = function (key) {
    const def = BY_ID[key], el = document.querySelector(`.dockable-panel[data-panel-key="${key}"]`);
    if (!def || !el) return;
    if (def.backdropId) document.getElementById(def.backdropId)?.classList.add("hidden");
    el.classList.remove("panel-floating");
    el.style.cssText = "display:flex;";
    document.getElementById("right-sidebar")?.appendChild(el);
    const btn = el.querySelector(".panel-dock-btn");
    if (btn) { btn.textContent = "↖"; btn.title = "Pop out as floating window"; } const hdr = el.querySelector(def.headerSel); if (hdr) hdr.style.cursor = "default";
    syncRightSidebar();
  };
  window.dockPanelToSide = (key) => window.dockPanelToRight(key);

  window.floatPanelWindow = function (key, x = null, y = null) {
    const def = BY_ID[key], el = document.querySelector(`.dockable-panel[data-panel-key="${key}"]`);
    if (!def || !el) return;
    if (def.backdropId) document.getElementById(def.backdropId)?.classList.add("hidden");
    const count = document.querySelectorAll(".dockable-panel.panel-floating").length;
    el.classList.add("panel-floating");
    document.body.appendChild(el);
    el.style.cssText = `display:flex !important;z-index:${++topZ} !important;left:${x !== null ? x : Math.min(window.innerWidth - 380, 48 + count * 26)}px !important;top:${y !== null ? y : Math.min(window.innerHeight - 320, 48 + count * 26)}px !important;width:360px !important;height:440px !important;`;
    const btn = el.querySelector(".panel-dock-btn");
    if (btn) { btn.textContent = "⇥"; btn.title = "Dock to right sidebar"; } const hdr = el.querySelector(def.headerSel); if (hdr) hdr.style.cursor = "move";
    syncRightSidebar();
  };

  window.hidePanelToRail = function (key) {
    const def = BY_ID[key], el = document.querySelector(`.dockable-panel[data-panel-key="${key}"]`);
    if (!def || !el) return;
    if (def.backdropId) document.getElementById(def.backdropId)?.classList.add("hidden");
    el.classList.remove("panel-floating");
    el.style.cssText = "display:none !important;";
    document.body.appendChild(el);
    syncRightSidebar();
  };

  window.toggleRailPanel = function (key) {
    const el = document.querySelector(`.dockable-panel[data-panel-key="${key}"]`);
    if (!el) return;
    const isVisible = el.style.display !== "none" && (el.classList.contains("panel-floating") || el.parentElement?.id === "right-sidebar");
    if (isVisible) window.hidePanelToRail(key);
    else { window.floatPanelWindow(key); if (key === "pdf_reader" && !window._activePdfViewerState?.filename && typeof window.renderProjectPdfDirectory === "function") window.renderProjectPdfDirectory(); }
  };
  function addEdgeResizers(el) {
    if (el.dataset.edgeResized) return;
    el.dataset.edgeResized = "1";
    [["n","top:0;left:6px;right:6px;height:5px;cursor:ns-resize;"],["s","bottom:0;left:6px;right:6px;height:5px;cursor:ns-resize;"],["e","right:0;top:6px;bottom:6px;width:5px;cursor:ew-resize;"],["w","left:0;top:6px;bottom:6px;width:5px;cursor:ew-resize;"],["nw","top:0;left:0;width:8px;height:8px;cursor:nwse-resize;"],["ne","top:0;right:0;width:8px;height:8px;cursor:nesw-resize;"],["sw","bottom:0;left:0;width:8px;height:8px;cursor:nesw-resize;"],["se","bottom:0;right:0;width:8px;height:8px;cursor:nwse-resize;"]].forEach(([dir, css]) => {
      const h = Object.assign(document.createElement("div"), { className: "panel-resize-edge" }); h.style.cssText = css;
      h.onmousedown = (e) => {
        if (!el.classList.contains("panel-floating")) return;
        e.preventDefault(); e.stopPropagation();
        const r = el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
        const mv = (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          let nl = r.left, nt = r.top, nw = r.width, nh = r.height;
          if (dir.includes("e")) nw = Math.max(260, r.width + dx);
          if (dir.includes("s")) nh = Math.max(160, r.height + dy);
          if (dir.includes("w")) { nw = Math.max(260, r.width - dx); nl = r.right - nw; }
          if (dir.includes("n")) { nh = Math.max(160, r.height - dy); nt = r.bottom - nh; }
          el.style.setProperty("left", `${Math.round(nl)}px`, "important"); el.style.setProperty("top", `${Math.round(nt)}px`, "important");
          el.style.setProperty("width", `${Math.round(nw)}px`, "important"); el.style.setProperty("height", `${Math.round(nh)}px`, "important");
        };
        const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
        window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
      };
      el.appendChild(h);
    });
  }

  window.addEventListener("DOMContentLoaded", () => {
    buildControlsPanel(); if (typeof window.ensurePdfReaderPanel === "function") window.ensurePdfReaderPanel();
    ensureLeftIconRail();
    const rDz = document.getElementById("right-snap-dropzone") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "right-snap-dropzone" });

    DEFS.forEach((def) => {
      const el = def.backdropId ? document.querySelector(`#${def.backdropId} .modal-card`) : document.getElementById(def.panelId);
      if (!el) return;
      el.classList.add("dockable-panel"); el.dataset.panelKey = def.id;
      el.querySelector(def.bodySel)?.classList.add("panel-scroll-body");
      const h = el.querySelector(def.headerSel);
      if (h) {
        h.style.cursor = "default";
        h.querySelectorAll(".panel-dock-btn, .panel-close-rail-btn, button[onclick*='closeModal']").forEach((oldB) => oldB.remove());
        const btnCluster = document.createElement("div");
        btnCluster.className = "panel-header-actions";
        btnCluster.style.cssText = "display:inline-flex;align-items:center;gap:4px;margin-left:auto;flex-shrink:0;";
        const dockBtn = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline panel-dock-btn", textContent: "↖", title: "Pop out as floating window" });
        dockBtn.style.cssText = "padding:1px 6px;font-size:11px;line-height:1.1;";
        dockBtn.onclick = (e) => { e.stopPropagation(); el.classList.contains("panel-floating") ? window.dockPanelToRight(def.id) : window.floatPanelWindow(def.id); };
        const closeBtn = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline panel-close-rail-btn", textContent: "×", title: "Minimize to left bar" });
        closeBtn.style.cssText = "padding:1px 6px;font-size:12px;line-height:1.1;";
        closeBtn.onclick = (e) => { e.stopPropagation(); window.hidePanelToRail(def.id); };
        btnCluster.append(dockBtn, closeBtn);
        h.appendChild(btnCluster);
      }
      addEdgeResizers(el);
      if (def.defaultDocked) window.dockPanelToRight(def.id);
      else window.hidePanelToRail(def.id);
    });

    if (typeof renderPipelineCircuit === "function") renderPipelineCircuit(); document.documentElement.classList.remove("ui-booting");

    let dragEl = null, dragKey = "", sx = 0, sy = 0, sl = 0, st = 0, snapRight = false;
    document.addEventListener("mousedown", (e) => {
      const el = e.target?.closest?.(".dockable-panel");
      if (el?.classList.contains("panel-floating")) el.style.setProperty("z-index", String(++topZ), "important");
      const header = e.target?.closest?.(".modal-header, #sidebar-tree-header, #sidebar-inspector-header, #pdf-reader-header, .floating-controls-header");
      if (!header || !el || e.target?.closest?.("button, input, select")) return;
      const key = el.dataset.panelKey; if (!key) return;
      if (!el.classList.contains("panel-floating")) return;
      const r = el.getBoundingClientRect(); dragEl = el; dragKey = key; sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top; snapRight = false;
      e.preventDefault();
    }, true);

    window.addEventListener("mousemove", (e) => {
      if (!dragEl) return;
      const nl = Math.max(0, Math.min(window.innerWidth - 160, sl + (e.clientX - sx))), nt = Math.max(44, Math.min(window.innerHeight - 48, st + (e.clientY - sy)));
      dragEl.style.setProperty("left", `${Math.round(nl)}px`, "important"); dragEl.style.setProperty("top", `${Math.round(nt)}px`, "important");
      if (e.clientX >= window.innerWidth - 85 || nl + dragEl.offsetWidth >= window.innerWidth - 45) { rDz.style.display = "block"; snapRight = true; }
      else { rDz.style.display = "none"; snapRight = false; }
    });

    window.addEventListener("mouseup", () => {
      rDz.style.display = "none";
      if (dragEl && snapRight) window.dockPanelToRight(dragKey);
      dragEl = null; dragKey = ""; snapRight = false;
    });

    if (typeof openProjectModal === "function") setTimeout(() => openProjectModal(), 40);
  });
})();



























