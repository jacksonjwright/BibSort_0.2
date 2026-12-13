(function () {
  let collapsed = false;
  let showAll = false;

  window.renderCanvasDomainLegend = function () {
    const host = document.getElementById("canvas-stage") || document.getElementById("graph-wrapper") || document.getElementById("left-pane");
    if (!host || !window.graphState) return;

    let box = document.getElementById("canvas-domain-legend");
    if (!box) {
      box = document.createElement("div");
      box.id = "canvas-domain-legend";
      box.style.cssText = "position:absolute;bottom:12px;left:12px;z-index:20;background:color-mix(in srgb, var(--bg-panel) 48%, transparent);border:1px solid color-mix(in srgb, var(--border-dim) 60%, transparent);border-radius:4px;padding:6px 9px;font-size:11px;max-width:250px;backdrop-filter:blur(4px);opacity:0.60;transition:opacity 0.16s ease, border-color 0.16s ease;user-select:none;";
      box.onmouseenter = () => { box.style.opacity = "0.95"; box.style.borderColor = "var(--border-dim)"; };
      box.onmouseleave = () => { box.style.opacity = "0.60"; box.style.borderColor = "color-mix(in srgb, var(--border-dim) 60%, transparent)"; };
      host.appendChild(box);
    }

    const meta = Object.values(window.graphState.metadata || {});
    const palette = window.graphState.palette || {};
    const hiddenSet = new Set(window.graphState.hidden_tags || []);
    const visibleNodes = window.visNodes ? window.visNodes.get().filter((n) => !n.hidden && !n.is_anchor) : meta;
    const visSet = new Set(visibleNodes.map((n) => String(n.id)));

    const counts = new Map();
    for (const m of meta) {
      if (!visSet.has(String(m.id))) continue;
      for (const t of (m.tags || [])) {
        if (hiddenSet.has(t)) continue;
        if (/^#(Meta|Medium|Type):/i.test(t)) continue;
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }

    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const top = collapsed ? [] : (showAll ? sorted : sorted.slice(0, 7));
    const activeTags = window.selectedTreeTags || new Set();

    const rowsHtml = top.map(([tag, cnt]) => {
      const clean = tag.split(":").pop().replace(/^#/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim();
      const rawCol = palette[tag] || "#38bdf8";
      const col = typeof window.adaptLabelColorForTheme === "function" ? window.adaptLabelColorForTheme(rawCol) : rawCol;
      const isAct = activeTags.has(tag);
      const safeTag = tag.replace(/'/g, "\\'");
      return `<div onclick="if(typeof setSingleTreeTag==='function'){setSingleTreeTag('${safeTag}');}window.renderCanvasDomainLegend();" style="display:flex;align-items:center;gap:6px;padding:1.5px 3px;cursor:pointer;border-radius:3px;opacity:${activeTags.size && !isAct ? "0.45" : "1"};font-weight:${isAct ? "600" : "400"};" title="${escapeHtml(tag)} (${cnt})">
        <span style="width:6px;height:6px;border-radius:50%;background:${col};flex-shrink:0;"></span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-main);">${escapeHtml(clean)}</span>
        <span style="margin-left:auto;font-size:9.5px;color:var(--text-muted);">${cnt}</span>
      </div>`;
    }).join("");

    const moreCount = Math.max(0, sorted.length - 7);
    const footerHtml = moreCount > 0
      ? `<div id="legend-more-btn" style="font-size:10px;color:var(--text-muted);padding-left:12px;margin-top:3px;cursor:pointer;">${showAll ? "Show less" : `+${moreCount} more...`}</div>`
      : "";

    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;" id="legend-toggle-hdr">
        <span style="font-family:var(--font-mono, monospace);font-size:10px;color:var(--text-muted);letter-spacing:0.04em;">${visibleNodes.length.toLocaleString()} PAPERS</span>
        <span style="font-size:10px;color:var(--text-muted);">${collapsed ? "▸" : "▾"}</span>
      </div>
      ${collapsed ? "" : `<div style="margin-top:4px;display:flex;flex-direction:column;gap:1px;max-height:${showAll ? "260px" : "none"};overflow-y:${showAll ? "auto" : "visible"};padding-right:${showAll ? "4px" : "0"};">${rowsHtml}</div>${footerHtml}`}
    `;
    document.getElementById("legend-toggle-hdr").onclick = () => { collapsed = !collapsed; window.renderCanvasDomainLegend(); };
    const moreBtn = document.getElementById("legend-more-btn");
    if (moreBtn) moreBtn.onclick = (e) => { e.stopPropagation(); showAll = !showAll; window.renderCanvasDomainLegend(); };
  };

  function syncLegendAndLabels() {
    if (typeof window.renderCanvasDomainLegend === "function") window.renderCanvasDomainLegend();
    if (typeof window.updateFloatingLabelVisualStates === "function") {
      window.updateFloatingLabelVisualStates(window.selectedTreeTags || new Set());
    }
  }

  window.addEventListener("load", () => {
    if (typeof window.executeCombinedFilter === "function" && !window.executeCombinedFilter._legendWrapped) {
      const origFilter = window.executeCombinedFilter;
      window.executeCombinedFilter = function (...args) {
        const res = origFilter.apply(this, args);
        syncLegendAndLabels();
        return res;
      };
      window.executeCombinedFilter._legendWrapped = true;
    }
    syncLegendAndLabels();
  });

  setInterval(() => { if (window.graphState) window.renderCanvasDomainLegend(); }, 2500);
})();


