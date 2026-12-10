(function () {
  const DEFS = [
    { id: "pipeline", home: "left", backdropId: "ontology-modal", bodySel: ".modal-body", headerSel: ".modal-header" },
    { id: "preferences", home: "left", backdropId: "settings-modal", bodySel: ".modal-body", headerSel: ".modal-header" },
    { id: "tree", home: "right", panelId: "sidebar-tree-dock", bodySel: "#ontology-tree-body", headerSel: "#sidebar-tree-header" },
    { id: "inspector", home: "right", panelId: "sidebar-inspector-dock", bodySel: "#sidebar-content", headerSel: "#sidebar-inspector-header" },
    { id: "pdf_reader", home: "left", panelId: "pdf-reader-dock", bodySel: "#pdf-reader-body", headerSel: "#pdf-reader-header" },
  ];
  const BY_ID = Object.fromEntries(DEFS.map((d) => [d.id, d]));
  let leftW = 350, leftCollapsed = false, topZ = 1240;
  const getDz = (s) => document.getElementById(`${s}-snap-dropzone`) || Object.assign(document.body.appendChild(document.createElement("div")), { id: `${s}-snap-dropzone` });

  function redrawKeepCamera() {
    if (!window.network) return;
    const vp = window.network.getViewPosition(), sc = window.network.getScale();
    requestAnimationFrame(() => { window.network.setSize("100%", "100%"); window.network.moveTo({ position: vp, scale: sc, animation: false }); window.network.redraw(); if (typeof slideFloatingOverlayLabels === "function") slideFloatingOverlayLabels(); });
  }

  function ensureLeftDock() {
    const wrap = document.getElementById("dashboard-wrapper"), leftPane = document.getElementById("left-pane");
    if (!wrap || !leftPane) return null;
    let dock = document.getElementById("left-dock-sidebar");
    if (!dock) {
      dock = Object.assign(document.createElement("aside"), { id: "left-dock-sidebar", innerHTML: `<div id="left-dock-content"></div>` });
      wrap.insertBefore(dock, leftPane);
      const res = Object.assign(document.createElement("div"), { id: "left-dock-resizer" });
      res.style.cssText = "position:absolute;right:-4px;top:0;bottom:0;width:8px;cursor:ew-resize;z-index:45;";
      const tab = Object.assign(document.createElement("button"), { id: "left-dock-toggle-tab", type: "button", textContent: "◀" });
      tab.style.cssText = "position:absolute;right:-18px;top:50%;transform:translateY(-50%);width:18px;height:44px;padding:0;display:flex;align-items:center;justify-content:center;background:var(--bg-panel);border:1px solid var(--paper-hairline, var(--border-hard));border-left:none;border-radius:0 4px 4px 0;color:var(--text-muted);font-size:10px;cursor:pointer;z-index:46;";
      dock.append(res, tab);
      tab.onclick = (e) => { e.stopPropagation(); setLeftCollapsed(!leftCollapsed); };
      let dw = false;
      res.onmousedown = (e) => { if (!leftCollapsed) { e.preventDefault(); dw = true; } };
      window.addEventListener("mousemove", (e) => { if (dw) { leftW = Math.min(640, Math.max(260, e.clientX)); setLeftCollapsed(false); } });
      window.addEventListener("mouseup", () => { dw = false; });
    }
    return dock;
  }

  function setLeftCollapsed(want) {
    const dock = ensureLeftDock(); if (!dock) return;
    leftCollapsed = Boolean(want);
    const c = document.getElementById("left-dock-content"), r = document.getElementById("left-dock-resizer"), t = document.getElementById("left-dock-toggle-tab");
    if (c) c.style.display = leftCollapsed ? "none" : "flex";
    if (r) r.style.display = leftCollapsed ? "none" : "";
    if (t) t.textContent = leftCollapsed ? "▶" : "◀";
    const px = leftCollapsed ? 0 : leftW;
    dock.style.setProperty("flex", `0 0 ${px}px`, "important"); dock.style.setProperty("width", `${px}px`, "important");
    const fbH = document.getElementById("filter-bar")?.offsetHeight || 36;
    ["left-dock-content", "right-sidebar"].forEach((cid) => {
      const c = document.getElementById(cid);
      const panels = c ? [...c.querySelectorAll(":scope > .dockable-panel")] : [];
      panels.forEach((p, idx) => {
        const hdr = p.querySelector(".modal-header, #sidebar-tree-header, #sidebar-inspector-header");
        if (!hdr) return;
        const h = idx === 0 ? 43 : 36;
        hdr.style.height = `${h}px`;
        hdr.style.minHeight = `${h}px`;
      });
    });
    redrawKeepCamera();
  }

  function rebuildSplitters(container) {
    if (!container) return;
    container.querySelectorAll(".dock-dynamic-splitter").forEach((s) => s.remove());
    if (container.id === "right-sidebar") document.getElementById("sidebar-split-handle")?.remove();
    const panels = [...container.querySelectorAll(":scope > .dockable-panel")];
    if (!panels.length) return;
    const pct = Math.floor(100 / panels.length);
    panels.forEach((p, i) => { p.style.maxHeight = "none"; p.style.flex = i === panels.length - 1 ? "1 1 auto" : `0 0 ${pct}%`; });
    for (let i = 0; i < panels.length - 1; i++) {
      const u = panels[i], l = panels[i + 1];
      const sp = Object.assign(document.createElement("div"), { className: "dock-dynamic-splitter", innerHTML: `<span style="width:28px;height:2px;background:var(--border-hard);display:block;opacity:0.75;"></span>` });
      sp.style.cssText = "flex:0 0 6px;cursor:row-resize;background:var(--bg-elevated);border-top:1px solid var(--paper-hairline, var(--border-hard));border-bottom:1px solid var(--paper-hairline, var(--border-hard));display:flex;align-items:center;justify-content:center;user-select:none;";
      let drag = false;
      sp.onmousedown = (e) => { e.preventDefault(); drag = true; document.body.style.cursor = "row-resize"; };
      window.addEventListener("mousemove", (e) => { if (!drag) return; const rU = u.getBoundingClientRect(), tot = rU.height + l.getBoundingClientRect().height; u.style.flex = `0 0 ${Math.max(80, Math.min(tot - 80, e.clientY - rU.top))}px`; l.style.flex = "1 1 auto"; });
      window.addEventListener("mouseup", () => { if (drag) { drag = false; document.body.style.cursor = ""; } });
      container.insertBefore(sp, l);
    }
  }

  function syncSidebars() {
    const ld = ensureLeftDock(), lc = document.getElementById("left-dock-content"), rsb = document.getElementById("right-sidebar");
    if (ld && lc) {
      if (!lc.querySelector(":scope > .dockable-panel")) ld.classList.add("hidden");
      else { ld.classList.remove("hidden"); setLeftCollapsed(leftCollapsed); rebuildSplitters(lc); }
    }
    if (rsb) {
      if (!rsb.querySelector(":scope > .dockable-panel")) rsb.style.setProperty("display", "none", "important");
      else { rsb.style.setProperty("display", "flex", "important"); rebuildSplitters(rsb); }
    }
    const fbH = document.getElementById("filter-bar")?.offsetHeight || 36;
    ["left-dock-content", "right-sidebar"].forEach((cid) => {
      const c = document.getElementById(cid);
      const panels = c ? [...c.querySelectorAll(":scope > .dockable-panel")] : [];
      panels.forEach((p, idx) => {
        const hdr = p.querySelector(".modal-header, #sidebar-tree-header, #sidebar-inspector-header");
        if (!hdr) return;
        const h = idx === 0 ? 43 : 36;
        hdr.style.height = `${h}px`;
        hdr.style.minHeight = `${h}px`;
      });
    });
    redrawKeepCamera();
  }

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

  window.dockPanelToSide = function (key, side) {
    const def = BY_ID[key], el = document.querySelector(`.dockable-panel[data-panel-key="${key}"]`);
    if (!def || !el) return;
    if (def.backdropId) document.getElementById(def.backdropId)?.classList.add("hidden");
    el.classList.remove("panel-floating"); el.style.cssText = "";
    const target = side === "left" ? document.getElementById("left-dock-content") : document.getElementById("right-sidebar");
    if (target) target.appendChild(el);
    if (side === "left") leftCollapsed = false;
    const btn = el.querySelector(".panel-dock-btn"); if (btn) { btn.textContent = "↗"; btn.title = "Pop out as resizable floating window"; }
    syncSidebars();
  };

window.floatPanelWindow = function (key, x = null, y = null) {
    const el = document.querySelector(`.dockable-panel[data-panel-key="${key}"]`); if (!el) return;
    const prevRect = el.getBoundingClientRect();
    const wasOnLeft = prevRect.left < window.innerWidth * 0.5;
    const defaultX = wasOnLeft
      ? Math.min(window.innerWidth - 400, Math.max(24, Math.round(prevRect.left + 38)))
      : Math.max(24, Math.round(prevRect.left - 38));
    const defaultY = Math.max(48, Math.min(window.innerHeight - 260, Math.round(prevRect.top + 20)));

    el.classList.add("panel-floating"); document.body.appendChild(el);
    el.style.zIndex = String(++topZ);
    el.style.setProperty("left", `${x !== null ? x : defaultX}px`, "important");
    el.style.setProperty("top", `${y !== null ? y : defaultY}px`, "important");
    el.style.setProperty("width", `${Math.max(320, Math.min(460, Math.round(prevRect.width || 360)))}px`, "important");
    el.style.setProperty("height", `${Math.max(260, Math.min(540, Math.round(prevRect.height || 420)))}px`, "important");
    const btn = el.querySelector(".panel-dock-btn"); if (btn) { btn.textContent = "↙"; btn.title = "Dock back into sidebar"; }
    syncSidebars();
  };

  window.addEventListener("DOMContentLoaded", () => {
    ensureLeftDock();
    DEFS.forEach((def) => {
      const el = def.backdropId ? document.querySelector(`#${def.backdropId} .modal-card`) : document.getElementById(def.panelId);
      if (!el) return;
      el.classList.add("dockable-panel"); el.dataset.panelKey = def.id;
      el.querySelector(def.bodySel)?.classList.add("panel-scroll-body");
      const h = el.querySelector(def.headerSel);
      if (h && !h.querySelector(".panel-dock-btn")) {
        h.style.cursor = "move";
        const b = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline panel-dock-btn", textContent: "↗" });
        b.style.cssText = "padding:1px 6px;font-size:11px;line-height:1.1;margin-left:6px;flex-shrink:0;";
        b.onclick = (e) => { e.stopPropagation(); el.classList.contains("panel-floating") ? window.dockPanelToSide(def.id, def.home) : window.floatPanelWindow(def.id); };
        (h.children.length > 1 && h.lastElementChild.tagName === "DIV" ? h.lastElementChild : h).appendChild(b);
      }
      addEdgeResizers(el); if (def.id !== "pdf_reader") window.dockPanelToSide(def.id, def.home);
    });
    if (typeof renderPipelineCircuit === "function") renderPipelineCircuit();
    const fbEl = document.getElementById("filter-bar"); if (fbEl && typeof ResizeObserver !== "undefined") new ResizeObserver(syncSidebars).observe(fbEl);
    if (typeof openProjectModal === "function") setTimeout(() => openProjectModal(), 40);

    let dragEl = null, dragKey = "", sx = 0, sy = 0, sl = 0, st = 0, snapSide = "";
    document.addEventListener("mousedown", (e) => {
      const el = e.target?.closest?.(".dockable-panel");
      if (el?.classList.contains("panel-floating")) el.style.zIndex = String(++topZ);
      const header = e.target?.closest?.(".modal-header, #sidebar-tree-header, #sidebar-inspector-header, #pdf-reader-header");
      if (!header || !el || e.target?.closest?.("button, input, select")) return;
      const key = el.dataset.panelKey; if (!key) return;
      if (!el.classList.contains("panel-floating")) window.floatPanelWindow(key, Math.max(16, e.clientX - 160), Math.max(48, e.clientY - 14));
      const r = el.getBoundingClientRect(); dragEl = el; dragKey = key; sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top; snapSide = "";
      e.preventDefault();
    }, true);
    window.addEventListener("mousemove", (e) => {
      if (!dragEl) return;
      const nl = Math.max(0, Math.min(window.innerWidth - 160, sl + (e.clientX - sx))), nt = Math.max(44, Math.min(window.innerHeight - 48, st + (e.clientY - sy)));
      dragEl.style.setProperty("left", `${Math.round(nl)}px`, "important"); dragEl.style.setProperty("top", `${Math.round(nt)}px`, "important");
      const lDz = getDz("left"), rDz = getDz("right");
      if (e.clientX <= 65 || nl <= 20) { lDz.style.display = "block"; rDz.style.display = "none"; snapSide = "left"; }
      else if (e.clientX >= window.innerWidth - 65 || nl + dragEl.offsetWidth >= window.innerWidth - 20) { rDz.style.display = "block"; lDz.style.display = "none"; snapSide = "right"; }
      else { lDz.style.display = "none"; rDz.style.display = "none"; snapSide = ""; }
    });
    window.addEventListener("mouseup", () => {
      getDz("left").style.display = "none"; getDz("right").style.display = "none";
      if (dragEl && snapSide) window.dockPanelToSide(dragKey, snapSide);
      dragEl = null; dragKey = ""; snapSide = "";
    });
  });
})();











