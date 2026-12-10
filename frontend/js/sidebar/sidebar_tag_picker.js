function toggleSidebarTagPicker(nodeId) {
  const drawer = document.getElementById("sidebar-tag-picker-drawer");
  if (!drawer) return;
  const opening = drawer.classList.contains("hidden");
  drawer.classList.toggle("hidden");
  if (opening) {
    renderSidebarTagPickerTree(nodeId, "");
    const inp = document.getElementById("sidebar-tag-search");
    if (inp) inp.focus();
  }
}

function renderSidebarTagPickerTree(nodeId, filterText = "") {
  const body = document.getElementById("sidebar-tag-picker-body");
  if (!body || !window.graphState) return;

  const data = window.graphState.metadata?.[nodeId];
  const assignedSet = new Set(data?.tags || []);
  const allTags = (window.graphState.all_tags || []).filter((t) => !t.startsWith("#Meta:"));
  const q = filterText.trim().toLowerCase();

  const matchingTags = q
    ? allTags.filter((t) => t.toLowerCase().includes(q))
    : allTags;

  const root = {};
  matchingTags.forEach((fullTag) => {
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
          _paperCount: typeof countPapersMatchingPrefix === "function" ? countPapersMatchingPrefix(prefixAcc) : 0,
        };
      }
      curr = curr[part]._children;
    });
  });

  const AXIS_ORDER = { Type: 0, Domain: 1, Method: 2, Subject: 3 };

  function renderNodeMap(nodeMap, depth = 0) {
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

    return keys.map((key) => {
      const item = nodeMap[key];
      const hasChildren = Object.keys(item._children).length > 0;
      const prettyName = key.replace(/_/g, " ");
      const color = window.graphState?.palette?.[item._prefix] || "#64748b";
      const isChecked = assignedSet.has(item._prefix);
      const countBadge = `<span class="muted" style="font-size:10px;margin-left:4px;">(${item._paperCount})</span>`;

      if (hasChildren) {
        return `
          <details class="tree-branch" open>
            <summary class="tree-branch-row" style="font-size:11.5px;">
              <span class="tree-branch-title">${escapeHtml(prettyName)}${countBadge}</span>
            </summary>
            <div class="tree-children">${renderNodeMap(item._children, depth + 1)}</div>
          </details>
        `;
      }

      return `
        <label class="tree-leaf-row" style="cursor:pointer;font-size:11.5px;">
          <input type="checkbox" ${isChecked ? "checked" : ""}
                 data-node="${escapeHtml(nodeId)}" data-tag="${escapeHtml(item._prefix)}"
                 onchange="mutateSourceTag(this.dataset.node, this.dataset.tag, this.checked, true)" />
          <span class="tree-dot" style="background:${color};"></span>
          <span style="flex:1;">${escapeHtml(prettyName)}${countBadge}</span>
        </label>
      `;
    }).join("");
  }

  const formattedCandidate = filterText.trim().startsWith("#")
    ? filterText.trim().replace(/\s+/g, "_")
    : `#Subject:${filterText.trim().replace(/\s+/g, "_")}`;

  const createPromptHtml = q
    ? `<div style="padding:4px 0 6px 0;margin-bottom:6px;border-bottom:1px dashed var(--border-dim);">
         <button class="btn btn-sm btn-outline" style="width:100%;justify-content:flex-start;"
                 onclick="submitNewCustomTagFromPicker('${escapeHtml(nodeId)}')">
           + Create &amp; assign "${escapeHtml(formattedCandidate)}"
         </button>
       </div>`
    : "";

  body.innerHTML = createPromptHtml + (renderNodeMap(root, 0) || `<p class="muted">No matching tags. Click "+ New" to create one.</p>`);
}

async function submitNewCustomTagFromPicker(nodeId) {
  const inp = document.getElementById("sidebar-tag-search");
  let raw = (inp?.value || "").trim();
  if (!raw) {
    raw = (prompt("Enter a new tag (e.g., #Subject:Active_Inference or #Method:Longitudinal):") || "").trim();
  }
  if (!raw) return;
  const formatted = raw.startsWith("#") ? raw.replace(/\s+/g, "_") : `#Subject:${raw.replace(/\s+/g, "_")}`;
  await mutateSourceTag(nodeId, formatted, true, true);
}

function filterByTag(tag) {
  if (typeof setSingleTreeTag === "function") {
    setSingleTreeTag(tag);
  }
}

async function mutateSourceTag(nodeId, tag, isActive, keepPickerOpen = false) {
  const res = await fetch("/api/curate/tag", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_id: nodeId, tag, is_active: isActive }),
  });
  const payload = await res.json();
  if (payload.graph) {
    applyGraphState(payload.graph, false);
    renderSidebarMetadata(nodeId);
    if (keepPickerOpen) {
      const drawer = document.getElementById("sidebar-tag-picker-drawer");
      if (drawer) {
        drawer.classList.remove("hidden");
        renderSidebarTagPickerTree(nodeId, "");
      }
    }
  }
}

async function mutateEdgeStance(sourceFrom, sourceTo, manualStance) {
  const res = await fetch("/api/curate/stance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_from: sourceFrom,
      source_to: sourceTo,
      manual_stance: manualStance,
    }),
  });
  const payload = await res.json();
  if (payload.graph) {
    applyGraphState(payload.graph, false);
    if (window.activeSelectedNode) {
      renderSidebarMetadata(window.activeSelectedNode);
    }
  }
}

async function synthesizeSingleSource(sourceId) {
  showToast("Generating GenAI synthesis & empirical quotes...", 15000);
  try {
    const res = await fetch("/api/sources/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: sourceId }),
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.detail || "Synthesis failed");
    if (payload.graph) {
      applyGraphState(payload.graph, false);
      renderSidebarMetadata(sourceId);
      showToast("GenAI synthesis complete.");
    }
  } catch (err) {
    showToast(`Synthesis error: ${err.message}`, 6000);
  }
}

async function attachPdfToExistingSource(sourceId, file) {
  if (!file) return;
  showToast("Extracting & digesting PDF...");
  const fd = new FormData();
  fd.append("source_id", sourceId);
  fd.append("file", file);

  const res = await fetch("/api/ingest/pdf", { method: "POST", body: fd });
  const payload = await res.json();
  if (payload.graph) {
    applyGraphState(payload.graph, false);
    renderSidebarMetadata(sourceId);
    showToast("PDF digested and tagged.");
  }
}
