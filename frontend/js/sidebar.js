window.selectNodeFromSidebar = function (targetId) {
  if (!targetId) return;
  window.activeSelectedNode = targetId;
  window.activeInspectedTag = null;
  window.activeInspectedEdgeId = null;
  if (window.network && typeof window.network.selectNodes === "function") {
    window.network.selectNodes([targetId]);
  }
  if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(targetId);
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
};
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSidebarMetadata(nodeId) {
  const container = document.getElementById("sidebar-content");
  if (!container || !window.graphState) return;

  const data = window.graphState.metadata?.[nodeId];
  if (!data) {
    container.innerHTML = `<div class="empty-state">Select a node on the canvas to inspect records and edge stances.</div>`;
    return;
  }

  let doiHtml = `<span class="muted">No DOI recorded</span>`;
  if (data.doi) {
    const cleanDoi = String(data.doi)
      .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "")
      .replace(/[{}]/g, "")
      .trim();
    if (cleanDoi.startsWith("10.")) {
      const doiUrl = "https://doi." + "org/" + encodeURI(cleanDoi);
      doiHtml = `<a href="${escapeHtml(doiUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--text-bright);text-decoration:underline;font-weight:700;word-break:break-all;">${escapeHtml(cleanDoi)} &nearr;</a>`;
    } else {
      doiHtml = `<span>${escapeHtml(cleanDoi)}</span>`;
    }
  }

  const pdfHtml = data.pdf_filename
    ? `<span style="color:var(--text-bright);font-weight:700;">[PDF] ${escapeHtml(data.pdf_filename)}</span>`
    : `<label class="btn btn-sm btn-outline" style="cursor:pointer;">Attach &amp; Digest PDF <input type="file" accept=".pdf" hidden data-node="${escapeHtml(nodeId)}" onchange="attachPdfToExistingSource(this.dataset.node, this.files[0])" /></label>`;

  const genaiSummaryBlock = data.generated_summary
    ? `<div class="summary-box"><div class="meta-label" style="color:var(--text-bright);">GenAI Synthesis Summary</div>${escapeHtml(data.generated_summary)}</div>`
    : "";

  const abstractBlock = data.abstract
    ? `<div class="summary-box"><div class="meta-label">Original Abstract</div>${escapeHtml(data.abstract)}</div>`
    : "";

  const quotesBlock = data.quotes
    ? `<div class="summary-box"><div class="meta-label" style="color:var(--text-bright);">Key Empirical Quotes &amp; Findings</div><div style="white-space:pre-line;font-style:italic;">${escapeHtml(data.quotes)}</div></div>`
    : "";

  const palette = window.graphState.palette || {};
  const visibleTags = (data.tags || []).filter((t) => !t.startsWith("#Meta:"));
  const pillsHtml = visibleTags.map((t) => {
    const col = palette[t] || "#94a3b8";
    const bg = hexToRgba(col, 0.22);
    const displayTag = t.replace(/^#/, "").replace(/:/g, " > ").replace(/_/g, " ");
    return `
      <span class="tag-pill" style="background:${bg};border-color:${col};" title="${escapeHtml(t)}" data-tag="${escapeHtml(t)}" onclick="filterByTag(this.dataset.tag)">
        <span style="display:inline-block;width:7px;height:7px;background:${col};flex-shrink:0;"></span>
        <span>${escapeHtml(displayTag)}</span>
        <span class="remove-x" title="Remove tag" data-node="${escapeHtml(nodeId)}" data-tag="${escapeHtml(t)}" onclick="event.stopPropagation(); mutateSourceTag(this.dataset.node, this.dataset.tag, false)"> </span>
      </span>
    `;
  }).join("");

  const connectedEdges = (window.graphState.edges || []).filter(
    (e) => !e.is_anchor_edge && (e.from === nodeId || e.to === nodeId)
  );

  const sortedEdges = [...connectedEdges].sort((a, b) => {
    const rank = (e) => {
      if (e.is_directed_citation && e.from === nodeId) return 0;
      if (e.is_directed_citation && e.to === nodeId) return 1;
      return 2;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    return Number(b.weight || 0) - Number(a.weight || 0);
  });

  const edgeCardsHtml = sortedEdges.length === 0
    ? `<p class="muted">No connected papers above the current shared-tag or citation threshold.</p>`
    : sortedEdges.map((edge) => {
        const peerId = edge.from === nodeId ? edge.to : edge.from;
        const peerMeta = window.graphState.metadata?.[peerId];
        const peerTitle = peerMeta ? `${peerMeta.authors.split(";")[0].split(",")[0]} (${peerMeta.year || "N/A"}) — ${peerMeta.title}` : peerId;
        const resolved = resolveEdgeStance(edge);
        const isCiting = Boolean(edge.is_directed_citation) && edge.from === nodeId;
        const isCitedBy = Boolean(edge.is_directed_citation) && edge.to === nodeId;
        const dirBadge = isCiting ? "Cites ->" : (isCitedBy ? "<- Cited by" : "Shared Domain");
        const cardTint = isCiting
          ? "background:color-mix(in srgb, var(--bg-panel) 84%, var(--accent) 16%);border-left:3px solid var(--accent);"
          : (isCitedBy
              ? "background:color-mix(in srgb, var(--bg-panel) 85%, var(--text-bright) 15%);border-left:3px solid var(--text-bright);"
              : "");

        return `
          <div class="edge-stance-card" style="cursor:pointer;${cardTint}" title="Click to open connected paper"
               onclick="selectNodeFromSidebar('${escapeHtml(peerId)}')">
            <div class="edge-stance-header" style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;width:100%;font-weight:400;">
              <span style="flex:1 1 auto;min-width:0;white-space:normal;word-break:break-word;line-height:1.35;font-weight:400;text-decoration:none;color:var(--text-bright);">
                <span class="muted" style="font-size:10.5px;">[${dirBadge}]</span> ${escapeHtml(peerTitle)}
              </span>
              <select onclick="event.stopPropagation()" data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}" onchange="mutateEdgeStance(this.dataset.from, this.dataset.to, this.value)" style="flex:0 0 auto;width:auto;padding:2px 5px;font-size:11px;">
                <option value="none" ${edge.manual_stance === "none" ? "selected" : ""}>Auto (${resolved.stance})</option>
                <option value="favorable" ${edge.manual_stance === "favorable" ? "selected" : ""}>Favorable</option>
                <option value="mixed" ${edge.manual_stance === "mixed" ? "selected" : ""}>Mixed</option>
                <option value="critical" ${edge.manual_stance === "critical" ? "selected" : ""}>Critical</option>
                <option value="neutral" ${edge.manual_stance === "neutral" ? "selected" : ""}>Neutral</option>
              </select>
            </div>
            ${edge.stance_rationale ? `<div class="edge-rationale">${escapeHtml(edge.stance_rationale)}</div>` : ""}
          </div>
        `;
      }).join("");

  const impactLabel = `${data.citation_count || 0} global citations` + (data.local_citations ? `   ${data.local_citations} in library` : "");

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:10px;">
      <span style="background:var(--accent);color:var(--accent-contrast);font-weight:700;padding:2px 8px;font-size:11px;">
        RECORD #${data.row_index}
      </span>
      <button type="button" id="sidebar-claims-jump-badge" class="btn btn-sm btn-outline" style="padding:1px 7px;font-size:10.5px;" onclick="document.getElementById('sidebar-claims-provenance-host')?.scrollIntoView({behavior:'smooth'})">Claims (0)</button>
      <div style="display:flex;align-items:center;gap:6px;">
        <button class="btn btn-sm btn-outline" data-node="${escapeHtml(nodeId)}" onclick="synthesizeSingleSource(this.dataset.node)" title="Generate GenAI synthesis from PDF or open-access text">[+] Synthesize</button>
        ${pdfHtml}
      </div>
    </div>

    <h4 style="margin:0 0 12px 0;font-size:14.5px;line-height:1.4;color:var(--text-bright);">${escapeHtml(data.title)}</h4>

    <div class="meta-block">
      <div class="meta-label">Author(s)</div>
      <div style="color:var(--text-main);">${escapeHtml(data.authors)}</div>
    </div>

    <div class="meta-block">
      <div class="meta-label">Year, DOI &amp; Impact</div>
      <div style="color:var(--text-main);">${escapeHtml(data.year || "N/A")} &middot; ${doiHtml} &middot; <span class="muted">${impactLabel}</span></div>
    </div>

    ${genaiSummaryBlock}
    ${abstractBlock}
    ${quotesBlock}

    ${data.notes ? `<div class="summary-box"><div class="meta-label">Notes</div>${escapeHtml(data.notes)}</div>` : ""}

    <div style="margin-top:16px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="meta-label" style="margin:0;">Ontology &amp; Custom Tags</span>
        <button class="btn btn-sm btn-outline" data-node="${escapeHtml(nodeId)}" onclick="toggleSidebarTagPicker(this.dataset.node)">+ Add Tag  </button>
      </div>
      <div id="sidebar-tag-picker-drawer" class="sidebar-tag-picker hidden">
        <div class="sidebar-tag-picker-head">
          <input type="text" id="sidebar-tag-search" placeholder="Search or type #Axis:New_Tag..." style="flex:1;padding:4px 6px;font-size:11.5px;"
                 oninput="renderSidebarTagPickerTree('${escapeHtml(nodeId)}', this.value)"
                 onkeydown="if(event.key==='Enter'){ event.preventDefault(); submitNewCustomTagFromPicker('${escapeHtml(nodeId)}'); }" />
          <button class="btn btn-sm btn-primary" onclick="submitNewCustomTagFromPicker('${escapeHtml(nodeId)}')">+ New</button>
        </div>
        <div id="sidebar-tag-picker-body" class="sidebar-tag-picker-body"></div>
      </div>
      <div class="tag-grid">${pillsHtml || `<span class="muted">No tags assigned yet.</span>`}</div>
    </div>

    <div style="margin-top:18px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div style="margin-top:18px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label" style="margin-bottom:8px;">Catalogued Claims &amp; Workflow Provenance</div>
      <div id="sidebar-claims-provenance-host"></div>
    </div>

    <div style="margin-top:18px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label" style="margin-bottom:8px;">Connected Literature &amp; Epistemic Stance</div>
      ${edgeCardsHtml}
    </div>
  `;
  if (typeof window.loadAndRenderSourceProvenance === "function") {
    window.loadAndRenderSourceProvenance(nodeId);
  }
}














