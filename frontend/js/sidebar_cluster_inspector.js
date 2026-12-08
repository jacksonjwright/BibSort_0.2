window.activeInspectedTag = null;

function renderSidebarClusterView(tag) {
  const container = document.getElementById("sidebar-content");
  if (!container || !window.graphState) return;

  if (!tag) {
    window.activeInspectedTag = null;
    if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") {
      renderSidebarMetadata(window.activeSelectedNode);
    } else {
      container.innerHTML = `<div class="empty-state">Select a node or cluster label on the canvas to inspect records.</div>`;
    }
    return;
  }

  window.activeInspectedTag = tag;
  const palette = window.graphState.palette || {};
  const col = palette[tag] || "#94a3b8";
  const bg = typeof hexToRgba === "function" ? hexToRgba(col, 0.18) : "var(--bg-elevated)";
  const displayTag = tag.replace(/^#/, "").replace(/:/g, " > ").replace(/_/g, " ");

  const allMeta = Object.values(window.graphState.metadata || {});
  const members = allMeta
    .filter((m) => (m.tags || []).some((t) => t === tag || t.startsWith(tag + ":")))
    .sort((a, b) => (a.authors || "").localeCompare(b.authors || ""));

  const chipsHtml = members.length === 0
    ? `<p class="muted">No sources currently carry this ontology tag.</p>`
    : members.map((m) => {
        const firstAuthor = (m.authors || "Unknown").split(";")[0].split(",")[0].trim();
        const shortTitle = (m.title || "Untitled").slice(0, 48) + ((m.title || "").length > 48 ? "…" : "");
        const chipLabel = `${firstAuthor} (${m.year || "N/A"}) — ${shortTitle}`;
        return `
          <div class="tag-pill" style="width:100%;justify-content:space-between;background:${bg};border-color:${col};padding:5px 8px;"
               title="${escapeHtml(m.title)}" onclick="inspectNodeFromClusterChip('${escapeHtml(m.id)}')">
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(chipLabel)}</span>
            <span class="remove-x" title="Remove source from ${escapeHtml(displayTag)}"
                  onclick="event.stopPropagation(); mutateClusterMember('${escapeHtml(m.id)}', '${escapeHtml(tag)}', false)">×</span>
          </div>
        `;
      }).join("");

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:10px;">
      <span style="background:${col};color:#05070A;font-weight:700;padding:2px 8px;font-size:11px;">
        ONTOLOGY CLUSTER (${members.length})
      </span>
      <button class="btn btn-sm btn-outline" onclick="clearClusterInspector()">[X] Clear</button>
    </div>

    <h4 style="margin:0 0 12px 0;font-size:14.5px;line-height:1.4;color:var(--text-bright);">
      ${escapeHtml(displayTag)}
    </h4>

    <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--border-dim);">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="meta-label" style="margin:0;">Sources in Ontology (${members.length})</span>
        <button class="btn btn-sm btn-outline" onclick="toggleClusterAddSourceDrawer('${escapeHtml(tag)}')">+ Add Source ▾</button>
      </div>

      <div id="cluster-add-source-drawer" class="sidebar-tag-picker hidden">
        <div class="sidebar-tag-picker-head">
          <input type="text" id="cluster-source-search" placeholder="Search library by author, title, year..."
                 style="flex:1;padding:4px 6px;font-size:11.5px;"
                 oninput="renderClusterSourceSearchList('${escapeHtml(tag)}', this.value)" />
        </div>
        <div id="cluster-source-search-body" class="sidebar-tag-picker-body"></div>
      </div>

      <div class="tag-grid" style="flex-direction:column;gap:6px;margin-top:10px;">
        ${chipsHtml}
      </div>
    </div>
  `;
}

function toggleClusterAddSourceDrawer(tag) {
  const drawer = document.getElementById("cluster-add-source-drawer");
  if (!drawer) return;
  const opening = drawer.classList.contains("hidden");
  drawer.classList.toggle("hidden");
  if (opening) {
    renderClusterSourceSearchList(tag, "");
    const inp = document.getElementById("cluster-source-search");
    if (inp) inp.focus();
  }
}

function renderClusterSourceSearchList(tag, query = "") {
  const body = document.getElementById("cluster-source-search-body");
  if (!body || !window.graphState) return;

  const q = query.trim().toLowerCase();
  const allMeta = Object.values(window.graphState.metadata || {});
  const candidates = allMeta
    .filter((m) => !(m.tags || []).includes(tag))
    .filter((m) => {
      if (!q) return true;
      const hay = `${m.authors || ""} ${m.title || ""} ${m.year || ""}`.toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 35);

  if (candidates.length === 0) {
    body.innerHTML = `<p class="muted">No unassigned sources match your search.</p>`;
    return;
  }

  body.innerHTML = candidates.map((m) => {
    const firstAuthor = (m.authors || "Unknown").split(";")[0].split(",")[0].trim();
    const label = `${firstAuthor} (${m.year || "N/A"}) — ${m.title || "Untitled"}`;
    return `
      <div class="tree-leaf-row" style="justify-content:space-between;gap:6px;padding:4px 2px;border-bottom:1px dashed var(--border-dim);">
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;" title="${escapeHtml(label)}">
          ${escapeHtml(label)}
        </span>
        <button class="btn btn-sm btn-primary" style="padding:1px 6px;font-size:10px;"
                onclick="mutateClusterMember('${escapeHtml(m.id)}', '${escapeHtml(tag)}', true)">+ Add</button>
      </div>
    `;
  }).join("");
}

async function mutateClusterMember(sourceId, tag, isActive) {
  const res = await fetch("/api/curate/tag", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_id: sourceId, tag, is_active: isActive }),
  });
  const payload = await res.json();
  if (payload.graph) {
    const wasDrawerOpen = !document.getElementById("cluster-add-source-drawer")?.classList.contains("hidden");
    const prevQuery = document.getElementById("cluster-source-search")?.value || "";
    applyGraphState(payload.graph, false);
    renderSidebarClusterView(tag);
    if (wasDrawerOpen && isActive) {
      const drawer = document.getElementById("cluster-add-source-drawer");
      const inp = document.getElementById("cluster-source-search");
      if (drawer) drawer.classList.remove("hidden");
      if (inp) inp.value = prevQuery;
      renderClusterSourceSearchList(tag, prevQuery);
    }
  }
}

function inspectNodeFromClusterChip(nodeId) {
  window.activeSelectedNode = nodeId;
  if (window.network) window.network.selectNodes([nodeId]);
  if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(nodeId);
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
}

function clearClusterInspector() {
  window.activeInspectedTag = null;
  if (window.selectedTreeTags) window.selectedTreeTags.clear();
  if (typeof syncTreeCheckboxes === "function") syncTreeCheckboxes();
  if (typeof updateTreeTriggerLabel === "function") updateTreeTriggerLabel();
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
  renderSidebarClusterView(null);
}
