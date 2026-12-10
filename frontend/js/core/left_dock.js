(function () {
  const DOCKABLE = ["ontology-modal", "settings-modal"];
  const DOCK_SET = new Set(DOCKABLE);
  let savedW = 350, collapsed = false;
  const getDz = () => document.getElementById("left-snap-dropzone") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "left-snap-dropzone" });

  function setCollapsedState(wantCollapsed) {
    const dock = document.getElementById("left-dock-sidebar");
    if (!dock) return;
    collapsed = Boolean(wantCollapsed);
    const c = document.getElementById("left-dock-content");
    const r = document.getElementById("left-dock-resizer");
    const t = document.getElementById("left-dock-toggle-tab");
    if (c) c.style.display = collapsed ? "none" : "flex";
    if (r) r.style.display = collapsed ? "none" : "";
    if (t) t.textContent = collapsed ? "▶" : "◀";
    const px = collapsed ? 0 : savedW;
    dock.style.setProperty("flex", `0 0 ${px}px`, "important");
    dock.style.setProperty("width", `${px}px`, "important");
    if (window.network) { const vp = window.network.getViewPosition(), sc = window.network.getScale(); requestAnimationFrame(() => { window.network.setSize("100%", "100%"); window.network.moveTo({ position: vp, scale: sc, animation: false }); if (typeof slideFloatingOverlayLabels === "function") slideFloatingOverlayLabels(); }); }
  }

  function ensureShell() {
    const row = document.getElementById("dashboard-wrapper"), stage = document.getElementById("left-pane");
    if (!row || !stage) return null;
    let dock = document.getElementById("left-dock-sidebar");
    if (!dock) {
      dock = Object.assign(document.createElement("aside"), { id: "left-dock-sidebar", innerHTML: `<div id="left-dock-content"></div>` });
      row.insertBefore(dock, stage);
      const resizer = Object.assign(document.createElement("div"), { id: "left-dock-resizer" });
      resizer.style.cssText = "position:absolute;right:-4px;top:0;bottom:0;width:8px;cursor:ew-resize;z-index:45;";
      const tab = Object.assign(document.createElement("button"), { id: "left-dock-toggle-tab", type: "button", textContent: "▶", title: "Expand / Collapse Left Dock" });
      tab.style.cssText = "position:absolute;right:-18px;top:50%;transform:translateY(-50%);width:18px;height:44px;padding:0;display:flex;align-items:center;justify-content:center;background:var(--bg-panel);border:1px solid var(--border-strong);border-left:none;border-radius:0 4px 4px 0;color:var(--text-muted);font-size:10px;cursor:pointer;z-index:46;box-shadow:2px 0 8px rgba(0,0,0,0.35);";
      dock.append(resizer, tab);
      tab.onclick = (e) => { e.stopPropagation(); setCollapsedState(!collapsed); };
      let dragW = false;
      resizer.onmousedown = (e) => { if (!collapsed) { e.preventDefault(); dragW = true; } };
      window.addEventListener("mousemove", (e) => { if (dragW) { savedW = Math.min(640, Math.max(270, e.clientX)); setCollapsedState(false); } });
      window.addEventListener("mouseup", () => { dragW = false; });
    }
    return dock;
  }

  function refreshLayout() {
    const dock = ensureShell(), content = document.getElementById("left-dock-content");
    if (!dock || !content) return;
    document.getElementById("left-dock-mid-splitter")?.remove();
    const cards = [...content.querySelectorAll(".modal-card.docked-in-left-panel")];
    if (!cards.length) { dock.classList.add("hidden"); if (window.network) { const vp = window.network.getViewPosition(), sc = window.network.getScale(); requestAnimationFrame(() => { window.network.setSize("100%", "100%"); window.network.moveTo({ position: vp, scale: sc, animation: false }); if (typeof slideFloatingOverlayLabels === "function") slideFloatingOverlayLabels(); }); } return; }
    dock.classList.remove("hidden");
    setCollapsedState(collapsed);
    if (cards.length === 1) { cards[0].style.flex = "1 1 100%"; cards[0].style.height = "100%"; }
    else {
      cards[0].style.flex = "0 0 50%"; cards[1].style.flex = "1 1 50%";
      const sp = Object.assign(document.createElement("div"), { id: "left-dock-mid-splitter", innerHTML: `<span style="width:28px;height:2px;background:var(--border-hard);display:block;opacity:0.75;"></span>` });
      sp.style.cssText = "flex:0 0 6px;cursor:row-resize;background:var(--bg-elevated);border-top:1px solid var(--border-hard);border-bottom:1px solid var(--border-hard);display:flex;align-items:center;justify-content:center;user-select:none;";
      content.insertBefore(sp, cards[1]);
      let dragH = false;
      sp.onmousedown = (e) => { e.preventDefault(); dragH = true; document.body.style.cursor = "row-resize"; };
      window.addEventListener("mousemove", (e) => { if (!dragH) return; const r = content.getBoundingClientRect(); cards[0].style.flex = `0 0 ${Math.max(130, Math.min(r.height - 130, e.clientY - r.top))}px`; cards[1].style.flex = "1 1 auto"; });
      window.addEventListener("mouseup", () => { if (dragH) { dragH = false; document.body.style.cursor = ""; } });
    }
  }

  window.toggleDockModalLeft = function (modalId, force = null, silentInit = false) {
    const bd = document.getElementById(modalId), dock = ensureShell(), content = document.getElementById("left-dock-content");
    const card = bd?.querySelector(".modal-card") || content?.querySelector(`.modal-card[data-home-backdrop="${modalId}"]`);
    if (!bd || !dock || !content || !card) return;
    card.dataset.homeBackdrop = modalId;
    const dockIt = force !== null ? force : !card.classList.contains("docked-in-left-panel");
    if (dockIt) {
      bd.classList.add("hidden");
      card.classList.add("docked-in-left-panel");
      card.style.cssText = "";
      if (modalId === "ontology-modal" && content.firstChild) { content.insertBefore(card, content.firstChild); } else { content.appendChild(card); }
      if (!silentInit) collapsed = false;
    } else {
      card.classList.remove("docked-in-left-panel");
      card.style.flex = ""; card.style.height = "";
      bd.appendChild(card);
      bd.classList.remove("hidden");
      card.style.left = `${(collapsed ? 24 : savedW + 24)}px`;
      card.style.top = "68px";
      card.dataset.positioned = "1";
    }
    const btn = card.querySelector(".dock-toggle-btn");
    if (btn) { btn.textContent = dockIt ? "↗" : "↙"; btn.title = dockIt ? "Pop out as floating window" : "Dock into left panel"; }
    refreshLayout();
  };

  window.addEventListener("DOMContentLoaded", () => {
    const origOpen = window.openModal, origClose = window.closeModal;
    window.openModal = (id) => {
      const dockedCard = document.querySelector(`#left-dock-content .modal-card[data-home-backdrop="${id}"]`);
      if (dockedCard) {
        if (collapsed) { setCollapsedState(false); }
        else { setCollapsedState(false); }
        return;
      }
      if (!document.getElementById(id)?.classList.contains("hidden")) { window.closeModal(id); return; }
      if (origOpen) origOpen(id);
    };
    window.closeModal = (id) => {
      if (document.querySelector(`#left-dock-content .modal-card[data-home-backdrop="${id}"]`)) {
        setCollapsedState(false);
    if (typeof openProjectModal === "function") setTimeout(() => openProjectModal(), 40);
    function syncLeftDockHeaderHeight() {
      const fb = document.getElementById("filter-bar");
      const topHeader = document.querySelector("#left-dock-content .modal-card.docked-in-left-panel .modal-header");
      if (!fb || !topHeader) return;
      const h = fb.offsetHeight;
      if (h > 20) {
        topHeader.style.height = `${h}px`;
        topHeader.style.minHeight = `${h}px`;
      }
    }
    syncLeftDockHeaderHeight();
    const fbEl = document.getElementById("filter-bar");
    if (fbEl && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(syncLeftDockHeaderHeight).observe(fbEl);
    }
        return;
      }
      if (origClose) origClose(id);
    };

    DOCKABLE.forEach((mid) => {
      const h = document.querySelector(`#${mid} .modal-header`), x = h?.querySelector(".close-btn");
      if (h && x && !h.querySelector(".dock-toggle-btn")) {
        const b = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-sm btn-outline dock-toggle-btn", textContent: "↗", title: "Pop out as floating window" });
        b.style.cssText = "padding:1px 6px;font-size:11px;line-height:1.1;margin-left:auto;margin-right:0;";
        b.onclick = (e) => { e.stopPropagation(); window.toggleDockModalLeft(mid); };
        h.appendChild(b);
      }
      // Pre-dock both Pipeline & Preferences on startup in collapsed (hidden) state
      window.toggleDockModalLeft(mid, true, true);
    });
    setCollapsedState(false);
    if (typeof openProjectModal === "function") setTimeout(() => openProjectModal(), 40);
    function syncLeftDockHeaderHeight() {
      const fb = document.getElementById("filter-bar");
      const topHeader = document.querySelector("#left-dock-content .modal-card.docked-in-left-panel .modal-header");
      if (!fb || !topHeader) return;
      const h = fb.offsetHeight;
      if (h > 20) {
        topHeader.style.height = `${h}px`;
        topHeader.style.minHeight = `${h}px`;
      }
    }
    syncLeftDockHeaderHeight();
    const fbEl = document.getElementById("filter-bar");
    if (fbEl && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(syncLeftDockHeaderHeight).observe(fbEl);
    }

    let dragCard = null, dragMid = "", sx = 0, sy = 0, sl = 0, st = 0, snapReady = false;
    document.addEventListener("mousedown", (e) => {
      const header = e.target?.closest?.(".modal-header"), card = header?.closest?.(".modal-card");
      if (!header || !card || e.target?.closest?.("button")) return;
      const mid = card.dataset.homeBackdrop || card.closest(".modal-backdrop")?.id || "";
      if (!mid) return;
      if (card.classList.contains("docked-in-left-panel")) { window.toggleDockModalLeft(mid, false); card.style.left = `${Math.max(16, e.clientX - 110)}px`; card.style.top = `${Math.max(48, e.clientY - 14)}px`; }
      const r = card.getBoundingClientRect(); dragCard = card; dragMid = mid; sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top; snapReady = false;
    }, true);
    window.addEventListener("mousemove", (e) => {
      if (!dragCard) return;
      const nl = Math.max(0, Math.min(window.innerWidth - 180, sl + (e.clientX - sx))), nt = Math.max(44, Math.min(window.innerHeight - 48, st + (e.clientY - sy)));
      dragCard.style.left = `${Math.round(nl)}px`; dragCard.style.top = `${Math.round(nt)}px`;
      const dz = getDz(), topBarH = document.getElementById("filter-bar")?.offsetHeight || 46;
      const threshold = !collapsed && !document.getElementById("left-dock-sidebar")?.classList.contains("hidden") ? savedW + 40 : 60;
      if (DOCK_SET.has(dragMid) && (e.clientX <= threshold || nl <= 24)) { dz.style.top = `${topBarH}px`; dz.style.height = `calc(100vh - ${topBarH}px)`; dz.style.width = `${savedW}px`; dz.style.display = "block"; snapReady = true; }
      else { dz.style.display = "none"; snapReady = false; }
    });
    window.addEventListener("mouseup", () => { getDz().style.display = "none"; if (dragCard && snapReady && DOCK_SET.has(dragMid)) window.toggleDockModalLeft(dragMid, true); dragCard = null; dragMid = ""; snapReady = false; });
  });
})();







