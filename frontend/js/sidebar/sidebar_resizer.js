(function () {
  function initSidebarResizer() {
    const sidebar = document.getElementById("right-sidebar");
    const leftPane = document.getElementById("left-pane");
    if (!sidebar || !leftPane || document.getElementById("sidebar-resizer")) return;

    // Ensure sidebar has relative positioning and clean transitions
    sidebar.style.position = "relative";
    sidebar.style.overflow = "visible";

    const content = document.getElementById("sidebar-content");
    if (content) {
      content.style.flex = "1 1 auto";
      content.style.height = "100%";
      content.style.overflowY = "auto";
    }

    // 1. Left-edge drag handle
    const resizer = document.createElement("div");
    resizer.id = "sidebar-resizer";
    resizer.title = "Drag to resize inspector width";
    resizer.style.cssText = [
      "position:absolute",
      "left:-4px",
      "top:0",
      "bottom:0",
      "width:8px",
      "cursor:ew-resize",
      "z-index:45",
      "background:transparent",
    ].join(";");
    sidebar.appendChild(resizer);

    // 2. Centered collapse/expand tab
    const tab = document.createElement("button");
    tab.id = "sidebar-toggle-tab";
    tab.type = "button";
    tab.title = "Collapse / Expand Inspector";
    tab.textContent = "▶";
    tab.style.cssText = [
      "position:absolute",
      "left:-18px",
      "top:50%",
      "transform:translateY(-50%)",
      "width:18px",
      "height:44px",
      "padding:0",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "background:var(--bg-panel)",
      "border:1px solid var(--border-strong)",
      "border-right:none",
      "border-radius:4px 0 0 4px",
      "color:var(--text-muted)",
      "font-size:10px",
      "cursor:pointer",
      "z-index:46",
      "box-shadow:-2px 0 8px rgba(0,0,0,0.35)",
    ].join(";");
    sidebar.appendChild(tab);

    let savedWidth = 400;
    let collapsed = false;

    function applyWidth(px) {
      sidebar.style.setProperty("flex", `0 0 ${px}px`, "important");
      sidebar.style.setProperty("width", `${px}px`, "important");
      if (window.network && typeof window.network.redraw === "function") {
        requestAnimationFrame(() => window.network.redraw());
      }
    }

    tab.addEventListener("click", (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      if (collapsed) {
        if (content) content.style.display = "none";
        resizer.style.display = "none";
        tab.textContent = "◀";
        applyWidth(0);
      } else {
        if (content) content.style.display = "";
        resizer.style.display = "";
        tab.textContent = "▶";
        applyWidth(savedWidth);
      }
    });

    let dragging = false;
    resizer.addEventListener("mousedown", (e) => {
      if (collapsed) return;
      e.preventDefault();
      dragging = true;
      document.body.style.cursor = "ew-resize";
      document.body.style.userSelect = "none";
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const newWidth = Math.min(780, Math.max(280, window.innerWidth - e.clientX));
      savedWidth = newWidth;
      applyWidth(newWidth);
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSidebarResizer);
  } else {
    initSidebarResizer();
  }
})();





