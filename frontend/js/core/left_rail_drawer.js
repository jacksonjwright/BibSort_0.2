(function () {
  let activeDrawerTab = null;

  window.switchAtlasQuickTheme = function (themeId) {
    const sel = document.getElementById("settings-ui-theme");
    if (sel) {
      sel.value = themeId;
      if (typeof previewVisualAppearance === "function") previewVisualAppearance();
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };

  function initSlimLeftRail() {
    const row = document.getElementById("left-workspace-row");
    const stage = document.getElementById("canvas-stage");
    const filterBar = document.getElementById("filter-bar");
    if (!row || !stage || !filterBar || document.getElementById("slim-left-rail")) return;

    const rail = document.createElement("div");
    rail.id = "slim-left-rail";
    rail.style.cssText = "flex:0 0 38px;width:38px;background:var(--bg-panel);border-right:1px solid var(--border-dim);display:flex;flex-direction:column;align-items:center;padding:8px 0;gap:6px;z-index:22;user-select:none;";

    const drawer = document.createElement("div");
    drawer.id = "slim-left-drawer";
    drawer.style.cssText = "display:none;flex:0 0 236px;width:236px;background:var(--bg-panel);border-right:1px solid var(--border-dim);padding:12px;overflow-y:auto;z-index:21;flex-direction:column;gap:10px;";

    const tabs = [
      { id: "search", icon: "⌕", title: "Search & Filter" },
      { id: "physics", icon: "⚛", title: "Force Layout" },
      { id: "timeline", icon: "◷", title: "Publication Years" },
      { id: "appearance", icon: "◐", title: "Quick Themes" },
    ];

    tabs.forEach((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `rail-tab-${t.id}`;
      btn.title = t.title;
      btn.textContent = t.icon;
      btn.style.cssText = "width:28px;height:28px;border-radius:5px;border:1px solid transparent;background:transparent;color:var(--text-muted);font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;";
      btn.onclick = () => toggleDrawerTab(t.id);
      rail.appendChild(btn);
    });

    row.insertBefore(drawer, stage);
    row.insertBefore(rail, drawer);

    const searchField = document.getElementById("search-field");
    const searchInput = document.getElementById("search-input");
    const secSearch = document.createElement("div");
    secSearch.id = "drawer-sec-search";
    secSearch.innerHTML = `<div style="font-size:10px;font-weight:700;letter-spacing:0.06em;color:var(--text-muted);text-transform:uppercase;margin-bottom:8px;">Library Search</div>`;
    if (searchField && searchInput) {
      searchField.style.cssText = "width:100%;max-width:none;margin-bottom:8px;";
      searchInput.style.cssText = "width:100%;box-sizing:border-box;";
      secSearch.appendChild(searchField);
      secSearch.appendChild(searchInput);
    }

    const secPhysics = document.createElement("div");
    secPhysics.id = "drawer-sec-physics";
    secPhysics.innerHTML = `<div style="font-size:10px;font-weight:700;letter-spacing:0.06em;color:var(--text-muted);text-transform:uppercase;margin-bottom:8px;">Force Layout</div>`;
    ["physics-gravity", "physics-distance", "physics-damping"].forEach((id) => {
      const cell = document.getElementById(id)?.closest(".slider-cell");
      if (cell) {
        cell.style.cssText = "width:100%;max-width:none;margin-bottom:10px;";
        secPhysics.appendChild(cell);
      }
    });

    const secTime = document.createElement("div");
    secTime.id = "drawer-sec-timeline";
    secTime.innerHTML = `<div style="font-size:10px;font-weight:700;letter-spacing:0.06em;color:var(--text-muted);text-transform:uppercase;margin-bottom:8px;">Time Window</div>`;
    const timeHud = document.getElementById("timeline-hud");
    if (timeHud) {
      timeHud.style.cssText = "width:100%;max-width:none;";
      secTime.appendChild(timeHud);
    }

    const secApp = document.createElement("div");
    secApp.id = "drawer-sec-appearance";
    secApp.innerHTML = `<div style="font-size:10px;font-weight:700;letter-spacing:0.06em;color:var(--text-muted);text-transform:uppercase;margin-bottom:8px;">Quick Themes</div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        <button type="button" class="btn btn-sm btn-outline" onclick="switchAtlasQuickTheme('atlas-01')">AT 01 // Map of arXiv (Dark)</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="switchAtlasQuickTheme('hm-10')">HM 10 // Nanga Parbat</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="switchAtlasQuickTheme('hm-09')">HM 09 // Dhaulagiri (Light)</button>
      </div>`;

    drawer.append(secSearch, secPhysics, secTime, secApp);
    filterBar.querySelectorAll(".bar-divider").forEach((el) => {
      if (!el.querySelector("input, select, button")) el.style.display = "none";
    });
  }

  function toggleDrawerTab(tabId) {
    const drawer = document.getElementById("slim-left-drawer");
    if (!drawer) return;
    activeDrawerTab = activeDrawerTab === tabId ? null : tabId;
    drawer.style.display = activeDrawerTab ? "flex" : "none";
    ["search", "physics", "timeline", "appearance"].forEach((id) => {
      const sec = document.getElementById(`drawer-sec-${id}`);
      if (sec) sec.style.display = id === activeDrawerTab ? "block" : "none";
    });
    document.querySelectorAll("#slim-left-rail button").forEach((b) => {
      const isAct = b.id === `rail-tab-${activeDrawerTab}`;
      b.style.background = isAct ? "var(--bg-elevated)" : "transparent";
      b.style.color = isAct ? "var(--accent)" : "var(--text-muted)";
      b.style.borderColor = isAct ? "var(--border-hard)" : "transparent";
    });
    if (window.network) setTimeout(() => window.network.redraw(), 50);
  }

  window.addEventListener("load", () => setTimeout(initSlimLeftRail, 120));
})();
