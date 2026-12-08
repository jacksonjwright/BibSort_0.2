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

function clearOntologyTreeSelection(e) {
  if (e) e.stopPropagation();
  window.selectedTreeTags.clear();
  syncTreeCheckboxes();
  updateTreeTriggerLabel();
  executeCombinedFilter();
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
    showToast(shouldHide ? `Hidden "${prefix}" & all leaves` : `Restored "${prefix}" & all leaves`);
  }
}

function syncTreeCheckboxes() {
  document.querySelectorAll(".tree-leaf-cb").forEach((cb) => {
    cb.checked = window.selectedTreeTags.has(cb.dataset.tag);
  });
  document.querySelectorAll(".tree-branch-cb").forEach((cb) => {
    const prefix = cb.dataset.prefix;
    const allTags = window.graphState?.all_tags || [];
    const members = allTags.filter((t) => t === prefix || t.startsWith(prefix + ":"));
    const selectedCount = members.filter((t) => window.selectedTreeTags.has(t)).length;
    cb.checked = members.length > 0 && selectedCount === members.length;
    cb.indeterminate = selectedCount > 0 && selectedCount < members.length;
  });
}

function updateTreeTriggerLabel() {
  const labelEl = document.getElementById("tree-trigger-text");
  if (!labelEl) return;
  const count = window.selectedTreeTags.size;
  if (count === 0) {
    labelEl.textContent = "Ontology Tree (All)";
  } else if (count === 1) {
    const only = [...window.selectedTreeTags][0];
    labelEl.textContent = only.split(":").pop().replace(/_/g, " ");
  } else {
    labelEl.textContent = `${count} Branches Selected`;
  }
}
function countPapersMatchingPrefix(prefix) {
  const metadata = window.graphState?.metadata || {};
  let count = 0;
  Object.values(metadata).forEach((meta) => {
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

  const AXIS_ORDER = { Type: 0, Domain: 1, Method: 2, Subject: 3 };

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

      const pillStyle = isHidden
        ? "margin-left:auto;padding:1px 6px;border:1px solid #86efac;background:#dcfce7;color:#15803d;font-size:10px;font-weight:700;cursor:pointer;"
        : "margin-left:auto;padding:1px 6px;border:1px solid var(--border-dim);background:var(--bg-input);color:var(--text-muted);font-size:10px;font-weight:600;cursor:pointer;";

      const hideBtn = `<button type="button" style="${pillStyle}"
        title="${isHidden ? "Restore tag/branch to graph weights" : "Hide tag/branch from graph weights"}"
        data-prefix="${escapeHtml(item._prefix)}"
        onclick="toggleHideTreePrefix(event, this.dataset.prefix, ${!isHidden})">${isHidden ? "Restore" : "Hide"}</button>`;

      if (hasChildren) {
        return `
          <details class="tree-branch" ${depth === 0 ? "open" : ""}>
            <summary class="tree-branch-row" style="display:flex;align-items:center;gap:6px;${isHidden ? "opacity:0.5;" : ""}">
              <input type="checkbox" class="tree-branch-cb" data-prefix="${escapeHtml(item._prefix)}"
                     onclick="event.stopPropagation()"
                     onchange="toggleBranchSelection(this.dataset.prefix, this.checked)" />
              <span class="tree-branch-title" style="flex:1;${isHidden ? "text-decoration:line-through;" : ""}">${escapeHtml(prettyName)}${countBadge}</span>
              ${hideBtn}
            </summary>
            <div class="tree-children">${renderLevel(item._children, depth + 1)}</div>
          </details>
        `;
      }

      return `
        <div class="tree-leaf-row" style="display:flex;align-items:center;gap:6px;${isHidden ? "opacity:0.5;" : ""}">
          <input type="checkbox" class="tree-leaf-cb" data-tag="${escapeHtml(item._prefix)}"
                 onchange="toggleSingleTreeTag(this.dataset.tag)" />
          <span class="tree-dot" style="background:${color};"></span>
          <span style="flex:1;cursor:pointer;${isHidden ? "text-decoration:line-through;" : ""}"
                onclick="toggleSingleTreeTag('${escapeHtml(item._prefix)}')">${escapeHtml(prettyName)}${countBadge}</span>
          ${hideBtn}
        </div>
      `;
    }).join("");
  }

  container.innerHTML = renderLevel(root, 0) || `<p class="muted">No ontology tags yet. Run NLP or Enrich.</p>`;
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
