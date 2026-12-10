(function () {
  const PANELS = [
    { dockId: "sidebar-tree-dock", headerId: "sidebar-tree-header" },
    { dockId: "sidebar-inspector-dock", headerId: "sidebar-inspector-header" },
  ];
  const getDz = () => document.getElementById("right-snap-dropzone") || Object.assign(document.body.appendChild(document.createElement("div")), { id: "right-snap-dropzone" });

  function syncRightSidebarLayout() {
    const sb = document.getElementById("right-sidebar");
    const split = document.getElementById("sidebar-split-handle");
    const tree = document.getElementById("sidebar-tree-dock");
    const insp = document.getElementById("sidebar-inspector-dock");
    if (!sb || !tree || !insp) return;

    const treeDocked = !tree.classList.contains("right-panel-floating");
    const inspDocked = !insp.classList.contains("right-panel-floating");

    if (!treeDocked && !inspDocked) {
      sb.style.setProperty("display", "none", "important");
      if (window.network) {
        const vp = window.network.getViewPosition(), sc = window.network.getScale();
        requestAnimationFrame(() => { window.network.setSize("100%", "100%"); window.network.moveTo({ position: vp, scale: sc, animation: false }); if (typeof slideFloatingOverlayLabels === "function") slideFloatingOverlayLabels(); });
      }
      return;
    }

    sb.style.setProperty("display", "flex", "important");
    if (split) split.style.display = (treeDocked && inspDocked) ? "flex" : "none";

    if (treeDocked && inspDocked) {
      const savedPct = parseFloat(localStorage.getItem("bibsort_tree_split_pct") || "42");
      tree.style.flex = `0 0 ${Number.isFinite(savedPct) ? savedPct : 42}%`;
      insp.style.flex = "1 1 auto";
    } else if (treeDocked) {
      tree.style.flex = "1 1 100%";
      tree.style.maxHeight = "none";
    } else if (inspDocked) {
      insp.style.flex = "1 1 100%";
    }

    if (window.network) {
      const vp = window.network.getViewPosition(), sc = window.network.getScale();
      requestAnimationFrame(() => { window.network.setSize("100%", "100%"); window.network.moveTo({ position: vp, scale: sc, animation: false }); if (typeof slideFloatingOverlayLabels === "function") slideFloatingOverlayLabels(); });
    }
  }

  window.toggleFloatRightPanel = function (dockId, forceFloat = null) {
    const sb = document.getElementById("right-sidebar");
    const split = document.getElementById("sidebar-split-handle");
    const el = document.getElementById(dockId);
    if (!sb || !el) return;

    const isFloating = el.classList.contains("right-panel-floating");
    const shouldFloat = forceFloat !== null ? forceFloat : !isFloating;

    if (shouldFloat) {
      el.classList.add("right-panel-floating");
      document.body.appendChild(el);
      const offset = dockId === "sidebar-tree-dock" ? 64 : 110;
      el.style.left = `${Math.max(40, window.innerWidth - 460)}px`;
      el.style.top = `${offset}px`;
    } else {
      el.classList.remove("right-panel-floating");
      el.style.left = "";
      el.style.top = "";
      if (dockId === "sidebar-tree-dock" && split) {
        sb.insertBefore(el, split);
      } else {
        sb.appendChild(el);
      }
    }

    const btn = el.querySelector(".right-dock-toggle-btn");
    if (btn) {
      btn.textContent = shouldFloat ? "↙" : "↗";
      btn.title = shouldFloat ? "Dock back into right panel" : "Pop out as floating window";
    }
    syncRightSidebarLayout();
  };

  window.addEventListener("DOMContentLoaded", () => {
    PANELS.forEach(({ dockId, headerId }) => {
      const header = document.getElementById(headerId);
      if (!header || header.querySelector(".right-dock-toggle-btn")) return;
      header.style.cursor = "move";
      const btn = Object.assign(document.createElement("button"), {
        type: "button",
        className: "btn btn-sm btn-outline right-dock-toggle-btn",
        textContent: "↗",
        title: "Pop out as floating window",
      });
      btn.style.cssText = "padding:1px 6px;font-size:11px;line-height:1.1;margin-left:6px;flex-shrink:0;";
      btn.onclick = (e) => {
        e.stopPropagation();
        window.toggleFloatRightPanel(dockId);
      };
      // Append inside the right-most action group if present, or directly to header
      const rightActions = header.children.length > 1 ? header.lastElementChild : null;
      if (rightActions && rightActions.tagName === "DIV") {
        rightActions.appendChild(btn);
      } else {
        header.appendChild(btn);
      }
    });

    let dragEl = null, dragId = "", sx = 0, sy = 0, sl = 0, st = 0, snapReady = false;
    document.addEventListener("mousedown", (e) => {
      const header = e.target?.closest?.("#sidebar-tree-header, #sidebar-inspector-header");
      if (!header || e.target?.closest?.("button, input, select")) return;
      const panel = header.closest("#sidebar-tree-dock, #sidebar-inspector-dock");
      if (!panel) return;
      if (!panel.classList.contains("right-panel-floating")) {
        window.toggleFloatRightPanel(panel.id, true);
        panel.style.left = `${Math.max(24, Math.min(window.innerWidth - 420, e.clientX - 180))}px`;
        panel.style.top = `${Math.max(48, e.clientY - 14)}px`;
      }
      const r = panel.getBoundingClientRect();
      dragEl = panel; dragId = panel.id; sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top; snapReady = false;
      e.preventDefault();
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragEl) return;
      const nl = Math.max(0, Math.min(window.innerWidth - 180, sl + (e.clientX - sx)));
      const nt = Math.max(44, Math.min(window.innerHeight - 48, st + (e.clientY - sy)));
      dragEl.style.left = `${Math.round(nl)}px`;
      dragEl.style.top = `${Math.round(nt)}px`;
      const dz = getDz();
      if (e.clientX >= window.innerWidth - 65 || nl + dragEl.offsetWidth >= window.innerWidth - 20) {
        dz.style.display = "block";
        snapReady = true;
      } else {
        dz.style.display = "none";
        snapReady = false;
      }
    });

    window.addEventListener("mouseup", () => {
      getDz().style.display = "none";
      if (dragEl && snapReady) {
        window.toggleFloatRightPanel(dragId, false);
      }
      dragEl = null; dragId = ""; snapReady = false;
    });
  });
})();
