window.showOntologyTreeWeights = false;
window.selectedTreeTags = new Set();
window.ontologyTreeSortMode = localStorage.getItem("bibsort_tree_sort") || "alpha"; // "alpha" | "count"

function populateTagHighlighter(allTags) {
  if (typeof buildOntologyTree === "function") {
    buildOntologyTree(allTags);
  }
}

function toggleOntologyTreePopover(e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("ontology-tree-popover");
  if (pop) pop.classList.toggle("hidden");
}

function toggleOntologyTreeSort(e) {
  if (e) e.stopPropagation();
  window.ontologyTreeSortMode = window.ontologyTreeSortMode === "count" ? "alpha" : "count";
  localStorage.setItem("bibsort_tree_sort", window.ontologyTreeSortMode);
  const btn = document.getElementById("btn-tree-sort");
  if (btn) {
    btn.textContent = window.ontologyTreeSortMode === "count" ? "Sort: Size" : "Sort: A-Z";
  }
  buildOntologyTree(window.graphState?.all_tags || []);
}

async function clearOntologyTreeSelection(e) {
  if (e) e.stopPropagation();
  window.selectedTreeTags.clear();
  window.activeInspectedTag = null;
  window.activeSelectedNode = null;
  window.activeInspectedEdgeId = null;
  document.querySelectorAll(".tree-branch-cb").forEach((cb) => { cb.checked = false; cb.indeterminate = false; });
  syncTreeCheckboxes();
  updateTreeTriggerLabel();

  const hiddenList = [...(window.graphState?.hidden_tags || [])];
  for (const hTag of hiddenList) {
    await fetch("/api/curate/hide-tag", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: hTag, hidden: false }),
    });
  }
  if (hiddenList.length > 0) {
    const res = await fetch("/api/projects/active/graph");
    if (res.ok) {
      const g = await res.json();
      if (typeof applyGraphState === "function") applyGraphState(g, false);
    }
  }
  if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
  executeCombinedFilter();
  if (typeof showToast === "function") showToast("Cleared selections & restored all branches.");
}

function toggleSingleTreeTag(tag) {
  if (!tag) return;
  if (window.selectedTreeTags.has(tag)) {
    window.selectedTreeTags.delete(tag);
  } else {
    window.selectedTreeTags.add(tag);
  }
  syncTreeCheckboxes();
  updateTreeTriggerLabel();
  executeCombinedFilter();
}

function setSingleTreeTag(tag) {
  if (!tag) return;
  window.activeSelectedNode = null;
  if (window.network) window.network.unselectAll();

  if (window.selectedTreeTags.size === 1 && window.selectedTreeTags.has(tag)) {
    window.selectedTreeTags.clear();
    if (typeof renderSidebarClusterView === "function") renderSidebarClusterView(null);
  } else {
    window.selectedTreeTags.clear();
    window.selectedTreeTags.add(tag);
    if (typeof renderSidebarClusterView === "function") renderSidebarClusterView(tag);
  }
  syncTreeCheckboxes();
  updateTreeTriggerLabel();
  executeCombinedFilter();
}

function toggleBranchSelection(branchPrefix, checked) {
  if (!branchPrefix) return;
  const allTags = window.graphState?.all_tags || [];
  allTags.forEach((t) => {
    if (t === branchPrefix || t.startsWith(branchPrefix + ":")) {
      if (checked) window.selectedTreeTags.add(t);
      else window.selectedTreeTags.delete(t);
    }
  });
  syncTreeCheckboxes();
  updateTreeTriggerLabel();
  executeCombinedFilter();
}

async function toggleHideTreePrefix(e, prefix, shouldHide) {
  if (e) {
    e.stopPropagation();
    e.preventDefault();
  }
  if (!prefix) return;
  const res = await fetch("/api/curate/hide-tag", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefix, hidden: shouldHide }),
  });
  const data = await res.json();
  if (data.graph) {
    if (shouldHide) {
      [...window.selectedTreeTags].forEach((t) => {
        if (t === prefix || t.startsWith(prefix + ":")) window.selectedTreeTags.delete(t);
      });
    }
    applyGraphState(data.graph, false);
    if (window.activeSelectedNode) renderSidebarMetadata(window.activeSelectedNode);
    showToast(shouldHide ? `Unweighted "${prefix}" & all leaves` : `Weighted "${prefix}" & all leaves`);
  }
}

function syncTreeCheckboxes() {
  document.querySelectorAll(".tree-leaf-cb").forEach((cb) => {
    const active = window.selectedTreeTags.has(cb.dataset.tag);
    cb.checked = active;
    const row = cb.closest(".tree-leaf-row");
    if (row) {
      row.style.background = active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "";
      row.style.borderLeft = active ? "3px solid var(--accent)" : "";
      row.style.fontWeight = active ? "700" : "";
    }
  });
  document.querySelectorAll(".tree-branch-cb").forEach((cb) => {
    const prefix = cb.dataset.prefix;
    const allTags = window.graphState?.all_tags || [];
    const members = allTags.filter((t) => t === prefix || t.startsWith(prefix + ":"));
    const selectedCount = members.filter((t) => window.selectedTreeTags.has(t)).length;
    cb.checked = members.length > 0 && selectedCount === members.length;
    cb.indeterminate = selectedCount > 0 && selectedCount < members.length;
    const row = cb.closest(".tree-branch-row");
    if (row) {
      const anySel = selectedCount > 0;
      row.style.background = anySel ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "";
      row.style.borderLeft = anySel ? "3px solid var(--accent)" : "";
    }
  });
}

function updateTreeTriggerLabel() {
  const labelEl = document.getElementById("tree-trigger-text");
  if (!labelEl) return;
  const btn = labelEl.closest("button");

  const allBranches = (window.graphState?.all_tags || []).filter((t) => !t.startsWith("#Meta:"));
  const hiddenSet = new Set(window.graphState?.hidden_tags || []);
  const totalZ = allBranches.length;
  const weightedY = allBranches.filter((t) => !hiddenSet.has(t)).length;
  const selectedX = window.selectedTreeTags.size;

  const hoverSummary = `${selectedX} selected / ${weightedY} weighted / ${totalZ} branches`;

  if (selectedX === 0) {
    labelEl.textContent = `${weightedY}/${totalZ}`;
    if (btn) btn.title = hoverSummary;
  } else if (selectedX === 1) {
    const only = [...window.selectedTreeTags][0];
    const leaf = only.split(":").pop().replace(/_/g, " ");
    labelEl.textContent = leaf;
    if (btn) btn.title = `${leaf} — ${hoverSummary}`;
  } else {
    labelEl.textContent = `${selectedX}/${weightedY}/${totalZ}`;
    if (btn) btn.title = hoverSummary;
  }
}
function countPapersMatchingPrefix(prefix) {
  const metadata = window.graphState?.metadata || {};
  const actLayer = window._surfLayersState?.activeLayerId || "root";
  let visibleIds = null;
  if (actLayer !== "root" && window.visNodes) {
    visibleIds = new Set(
      window.visNodes.get().filter((n) => !n.hidden && !n.is_anchor).map((n) => String(n.id))
    );
  }
  let count = 0;
  Object.values(metadata).forEach((meta) => {
    if (visibleIds && !visibleIds.has(String(meta.id))) return;
    const tags = meta.tags || [];
    if (tags.some((t) => t === prefix || t.startsWith(prefix + ":"))) {
      count += 1;
    }
  });
  return count;
}

function buildOntologyTree(allTags) {
  const container = document.getElementById("ontology-tree-body");
  if (!container) return;

  const sortBtn = document.getElementById("btn-tree-sort");
  if (sortBtn) {
    sortBtn.textContent = window.ontologyTreeSortMode === "count" ? "Sort: Size" : "Sort: A-Z";
  }

  const hiddenSet = new Set(window.graphState?.hidden_tags || []);
  const root = {};
  (allTags || []).forEach((fullTag) => {
    const clean = fullTag.replace(/^#/, "");
    const parts = clean.split(":");
    let curr = root;
    let prefixAcc = "#";
    parts.forEach((part, idx) => {
      prefixAcc = idx === 0 ? `#${part}` : `${prefixAcc}:${part}`;
      if (!curr[part]) {
        curr[part] = {
          _prefix: prefixAcc,
          _children: {},
          _isLeaf: false,
          _paperCount: countPapersMatchingPrefix(prefixAcc),
        };
      }
      if (idx === parts.length - 1) {
        curr[part]._isLeaf = true;
      }
      curr = curr[part]._children;
    });
  });

  const AXIS_ORDER = { Type: 0, Domain: 1, Method: 2, Topic: 3, Subject: 4, Meta: 5 };

  function renderLevel(nodeMap, depth = 0) {
    const keys = Object.keys(nodeMap).sort((a, b) => {
      if (depth === 0) {
        const oa = AXIS_ORDER[a] ?? 99;
        const ob = AXIS_ORDER[b] ?? 99;
        if (oa !== ob) return oa - ob;
      }
      if (window.ontologyTreeSortMode === "count") {
        const diff = (nodeMap[b]._paperCount || 0) - (nodeMap[a]._paperCount || 0);
        if (diff !== 0) return diff;
      }
      return a.localeCompare(b);
    });

    if (keys.length === 0) return "";
    return keys.map((key) => {
      const item = nodeMap[key];
      const childKeys = Object.keys(item._children);
      const hasChildren = childKeys.length > 0;
      const prettyName = key.replace(/_/g, " ");
      const color = window.graphState?.palette?.[item._prefix] || "#64748b";
      const countBadge = `<span class="muted" style="font-size:10.5px;margin-left:4px;">(${item._paperCount})</span>`;

      const leafDesc = (allTags || []).filter((t) => t === item._prefix || t.startsWith(item._prefix + ":"));
      const isHidden = leafDesc.length > 0
        ? leafDesc.every((t) => hiddenSet.has(t))
        : hiddenSet.has(item._prefix);

      const basePill = "width:52px;min-width:52px;max-width:52px;padding:1px 0;text-align:center;font-size:10px;cursor:pointer;flex-shrink:0;box-sizing:border-box;";
      const pillStyle = isHidden
        ? basePill + "border:1px solid #86efac;background:#dcfce7;color:#15803d;font-weight:700;"
        : basePill + "border:1px solid var(--border-dim);background:var(--bg-input);color:var(--text-muted);font-weight:600;";

      const hideBtn = `<button type="button" style="${pillStyle}"
        title="${isHidden ? "Weight tag/branch in graph" : "Unweight tag/branch from graph"}"
        data-prefix="${escapeHtml(item._prefix)}"
        onclick="toggleHideTreePrefix(event, this.dataset.prefix, ${!isHidden})">${isHidden ? "Off" : "On"}</button>`;

      const savedMap = (() => {
        try { return JSON.parse(window.graphState?.settings?.axis_weights || "{}"); } catch (_) { return {}; }
      })();
      const isMetaItem = item._prefix === "#Meta" || item._prefix.startsWith("#Meta:");
      const curWeight = savedMap[item._prefix] !== undefined ? Number(savedMap[item._prefix]) : (isMetaItem ? 0.0 : 1.0);
      const weightSlider = window.showOntologyTreeWeights
        ? `<span onclick="event.stopPropagation()" style="width:76px;display:inline-flex;align-items:center;justify-content:flex-end;gap:3px;flex-shrink:0;" title="Customize graph weight for ${escapeHtml(item._prefix)}">
            <input type="range" min="0" max="3" step="0.1" value="${curWeight}"
                   style="width:44px;margin:0;cursor:pointer;"
                   oninput="this.nextElementSibling.textContent = Number(this.value).toFixed(1) + 'x'"
                   onchange="setTreePrefixWeight('${escapeHtml(item._prefix)}', Number(this.value))" />
            <span style="font-family:var(--font-mono);font-size:9.5px;color:var(--accent);margin-left:2px;margin-right:4px;white-space:nowrap;">${curWeight.toFixed(1)}x</span>
          </span>`
        : "";

      if (hasChildren) {
        return `
          <details class="tree-branch" ${depth === 0 ? "open" : ""}>
            <summary class="tree-branch-row" style="display:flex;align-items:center;gap:5px;${isHidden ? "opacity:0.5;" : ""}">
              <input type="checkbox" class="tree-branch-cb" data-prefix="${escapeHtml(item._prefix)}"
                     onclick="event.stopPropagation()"
                     onchange="toggleBranchSelection(this.dataset.prefix, this.checked)" />
              <span class="tree-branch-title" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${isHidden ? "text-decoration:line-through;" : ""}">${escapeHtml(prettyName)}${countBadge}</span>
              ${weightSlider}
              ${hideBtn}
            </summary>
            <div class="tree-children">${renderLevel(item._children, depth + 1)}</div>
          </details>
        `;
      }

      return `
        <div class="tree-leaf-row" style="display:flex;align-items:center;gap:5px;${isHidden ? "opacity:0.5;" : ""}">
          <input type="checkbox" class="tree-leaf-cb" data-tag="${escapeHtml(item._prefix)}"
                 onchange="toggleSingleTreeTag(this.dataset.tag)" />
          <span class="tree-dot" style="background:${color};"></span>
          <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;${isHidden ? "text-decoration:line-through;" : ""}"
                onclick="toggleSingleTreeTag('${escapeHtml(item._prefix)}')">${escapeHtml(prettyName)}${countBadge}</span>
          ${weightSlider}
          ${hideBtn}
        </div>
      `;
    }).join("");
  }

  const stickyBar = `
    <div style="position:sticky;top:0;z-index:4;background:var(--bg-panel);border-bottom:1px solid var(--border-dim);padding:5px 4px;margin-bottom:4px;display:flex;align-items:center;justify-content:space-between;gap:6px;">
      <button type="button" id="btn-tree-sort" onclick="toggleOntologyTreeSort(event)"
              style="background:transparent;border:1px solid transparent;color:var(--text-muted);font-size:10.5px;padding:1px 6px;border-radius:3px;cursor:pointer;"
              onmouseenter="this.style.color='var(--text-main)';this.style.borderColor='var(--border-dim)'"
              onmouseleave="this.style.color='var(--text-muted)';this.style.borderColor='transparent'">${window.ontologyTreeSortMode === "count" ? "Sort: Size" : "Sort: A-Z"}</button>
      <button type="button" id="btn-tree-weights" onclick="toggleOntologyTreeWeights(event)"
              style="background:${window.showOntologyTreeWeights ? "var(--bg-elevated)" : "transparent"};border:1px solid ${window.showOntologyTreeWeights ? "var(--border-dim)" : "transparent"};color:${window.showOntologyTreeWeights ? "var(--accent)" : "var(--text-muted)"};font-size:10.5px;padding:1px 7px;border-radius:3px;cursor:pointer;"
              onmouseenter="this.style.color='var(--text-main)';this.style.borderColor='var(--border-dim)'"
              onmouseleave="this.style.color='${window.showOntologyTreeWeights ? "var(--accent)" : "var(--text-muted)"}';this.style.borderColor='${window.showOntologyTreeWeights ? "var(--border-dim)" : "transparent"}'">Weights</button>
    </div>`;
  const treeHtml = renderLevel(root, 0) || `<p class="muted">No ontology tags yet. Run NLP or Enrich.</p>`;
  container.innerHTML = stickyBar + treeHtml;
  syncTreeCheckboxes();
  updateTreeTriggerLabel();
}

document.addEventListener("click", (e) => {
  const wrapper = document.getElementById("ontology-tree-wrapper");
  const pop = document.getElementById("ontology-tree-popover");
  if (wrapper && pop && !wrapper.contains(e.target)) {
    pop.classList.add("hidden");
  }
});




(function initSidebarSplitAndHeaderSync() {
  function syncTreeHeaderToTopBar() {
    const filterBar = document.getElementById("filter-bar");
    const treeHeader = document.getElementById("sidebar-tree-header");
    if (!filterBar || !treeHeader) return;
    const h = filterBar.offsetHeight;
    if (h > 20) {
      treeHeader.style.height = `${h}px`;
      treeHeader.style.minHeight = `${h}px`;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    syncTreeHeaderToTopBar();
    const filterBar = document.getElementById("filter-bar");
    if (filterBar && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(syncTreeHeaderToTopBar).observe(filterBar);
    }

    const dock = document.getElementById("sidebar-tree-dock");
    const handle = document.getElementById("sidebar-split-handle");
    const sidebar = document.getElementById("right-sidebar");
    if (!dock || !handle || !sidebar) return;

    const savedPct = parseFloat(localStorage.getItem("bibsort_tree_split_pct") || "");
    if (Number.isFinite(savedPct) && savedPct >= 12 && savedPct <= 85) {
      dock.style.flex = `0 0 ${savedPct}%`;
    }

    let dragging = false;
    handle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      dragging = true;
      document.body.style.cursor = "row-resize";
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const rect = sidebar.getBoundingClientRect();
      if (rect.height <= 0) return;
      const pct = Math.max(12, Math.min(85, ((e.clientY - rect.top) / rect.height) * 100));
      dock.style.flex = `0 0 ${pct.toFixed(1)}%`;
      try { localStorage.setItem("bibsort_tree_split_pct", pct.toFixed(1)); } catch (_) {}
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = "";
    });
  });
})();

window.toggleAxisWeightsDrawer = function () {
  window._axisWeightsDrawerOpen = !window._axisWeightsDrawerOpen;
  const el = document.getElementById("axis-weights-drawer");
  if (el) el.classList.toggle("hidden", !window._axisWeightsDrawerOpen);
};

window.saveAxisWeights = async function (overrideObj = null) {
  const weights = overrideObj || {
    Type: Number(document.getElementById("aw-slider-Type")?.value ?? 1.0),
    Domain: Number(document.getElementById("aw-slider-Domain")?.value ?? 1.0),
    Method: Number(document.getElementById("aw-slider-Method")?.value ?? 1.0),
    Topic: Number(document.getElementById("aw-slider-Topic")?.value ?? 1.0),
  };
  try {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: { axis_weights: JSON.stringify(weights), rebuild: false } }),
    });
    const data = await res.json();
    if (res.ok && data.graph) {
      applyGraphState(data.graph, false);
      if (typeof showToast === "function") showToast("Updated ontology axis weights.", 3000);
    }
  } catch (err) {
    if (typeof showToast === "function") showToast(`Axis weight error: ${err.message}`, 4500);
  }
};

window.resetAxisWeights = function () {
  saveAxisWeights({ Type: 1.0, Domain: 1.0, Method: 1.0, Topic: 1.0 });
};

window.setTreePrefixWeight = async function (prefix, val) {
  let savedMap = {};
  try {
    savedMap = JSON.parse(window.graphState?.settings?.axis_weights || "{}");
  } catch (_) {}
  savedMap[prefix] = Number(val);
  try {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: { axis_weights: JSON.stringify(savedMap), rebuild: false } }),
    });
    const data = await res.json();
    if (res.ok && data.graph) {
      applyGraphState(data.graph, false);
      if (typeof showToast === "function") showToast(`Weight for ${prefix.replace(/^#/, "")} set to ${Number(val).toFixed(1)}x`, 2500);
    }
  } catch (err) {
    if (typeof showToast === "function") showToast(`Weight error: ${err.message}`, 4000);
  }
};

window.toggleOntologyTreeWeights = function (e) {
  if (e) e.stopPropagation();
  window.showOntologyTreeWeights = !window.showOntologyTreeWeights;
  const btn = document.getElementById("btn-tree-weights");
  if (btn) btn.style.fontWeight = window.showOntologyTreeWeights ? "700" : "";
  if (typeof buildOntologyTree === "function") buildOntologyTree(window.graphState?.all_tags || []);
};














