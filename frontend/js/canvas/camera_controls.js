(function () {
  function initCameraControls() {
    const host = document.getElementById("canvas-stage") || document.getElementById("left-pane");
    if (!host || document.getElementById("canvas-camera-pill")) return;

    const pill = document.createElement("div");
    pill.id = "canvas-camera-pill";
    pill.style.cssText = "position:absolute;top:12px;right:12px;z-index:22;display:flex;flex-direction:column;background:color-mix(in srgb, var(--bg-panel) 48%, transparent);border:1px solid color-mix(in srgb, var(--border-dim) 60%, transparent);border-radius:4px;overflow:hidden;backdrop-filter:blur(4px);opacity:0.55;transition:opacity 0.16s ease, border-color 0.16s ease;user-select:none;";
    pill.onmouseenter = () => { pill.style.opacity = "0.95"; pill.style.borderColor = "var(--border-dim)"; };
    pill.onmouseleave = () => { pill.style.opacity = "0.55"; pill.style.borderColor = "color-mix(in srgb, var(--border-dim) 60%, transparent)"; };

    const divCol = "color-mix(in srgb, var(--border-dim) 45%, transparent)";
    const btnCss = "width:28px;height:28px;border:none;background:transparent;color:var(--text-muted);cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:15px;padding:0;transition:color 0.14s ease, background 0.14s ease;";

    const fitBtn = document.createElement("button");
    fitBtn.type = "button";
    fitBtn.title = "Fit entire graph in frame";
    fitBtn.style.cssText = btnCss + `border-bottom:1px solid ${divCol};`;
    fitBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 2 2 2 2 5"/><polyline points="11 2 14 2 14 5"/><polyline points="14 11 14 14 11 14"/><polyline points="2 11 2 14 5 14"/><line x1="2" y1="2" x2="6" y2="6"/><line x1="14" y1="2" x2="10" y2="6"/><line x1="14" y1="14" x2="10" y2="10"/><line x1="2" y1="14" x2="6" y2="10"/></svg>`;
    fitBtn.onclick = () => window.network?.fit({ animation: { duration: 280, easingFunction: "easeInOutQuad" } });

    const zoomInBtn = document.createElement("button");
    zoomInBtn.type = "button";
    zoomInBtn.title = "Zoom in";
    zoomInBtn.textContent = "+";
    zoomInBtn.style.cssText = btnCss + `border-bottom:1px solid ${divCol};font-size:16px;font-weight:400;`;
    zoomInBtn.onclick = () => {
      if (!window.network) return;
      window.network.moveTo({ scale: window.network.getScale() * 1.28, animation: { duration: 180, easingFunction: "easeOutQuad" } });
    };

    const zoomOutBtn = document.createElement("button");
    zoomOutBtn.type = "button";
    zoomOutBtn.title = "Zoom out";
    zoomOutBtn.textContent = "−";
    zoomOutBtn.style.cssText = btnCss + "font-size:16px;font-weight:400;";
    zoomOutBtn.onclick = () => {
      if (!window.network) return;
      window.network.moveTo({ scale: window.network.getScale() / 1.28, animation: { duration: 180, easingFunction: "easeOutQuad" } });
    };

    [fitBtn, zoomInBtn, zoomOutBtn].forEach((b) => {
      b.onmouseenter = () => { b.style.background = "color-mix(in srgb, var(--bg-elevated) 55%, transparent)"; b.style.color = "var(--text-bright)"; };
      b.onmouseleave = () => { b.style.background = "transparent"; b.style.color = "var(--text-muted)"; };
      pill.appendChild(b);
    });

    host.appendChild(pill);
    function syncCameraPillPosition() {
      const histGrp = document.getElementById("history-right-group");
      const fb = document.getElementById("filter-bar");
      if (histGrp && histGrp.offsetWidth > 0) {
        const r = histGrp.getBoundingClientRect();
        const rightOffset = Math.max(12, Math.round(window.innerWidth - r.right));
        const topOffset = Math.max(48, Math.round(r.bottom) + 12);
        pill.style.setProperty("top", `${topOffset}px`, "important");
        pill.style.setProperty("right", `${rightOffset}px`, "important");
        return;
      }
      const rsb = document.getElementById("right-sidebar");
      const fbH = fb ? Math.round(fb.getBoundingClientRect().height) : 40;
      const rightOffset = (rsb && rsb.offsetWidth > 0 && rsb.style.display !== "none")
        ? Math.max(12, Math.round(window.innerWidth - rsb.getBoundingClientRect().left) + 12)
        : 12;
      pill.style.setProperty("top", `${fbH + 12}px`, "important");
      pill.style.setProperty("right", `${rightOffset}px`, "important");
    }
    window.syncCameraPillPosition = syncCameraPillPosition;
    syncCameraPillPosition();
    window.addEventListener("resize", syncCameraPillPosition);
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(syncCameraPillPosition);
      const rsb = document.getElementById("right-sidebar");
      const fb = document.getElementById("filter-bar");
      if (rsb) ro.observe(rsb);
      if (fb) ro.observe(fb);
    }
    setTimeout(syncCameraPillPosition, 120);
  }

  window.addEventListener("DOMContentLoaded", initCameraControls);
})();


