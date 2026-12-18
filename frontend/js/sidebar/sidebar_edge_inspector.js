          ${edge.stance_rationale ? `<div class="provenance-ai-badge">◈ AI STANCE RATIONALE</div><div>${escapeHtml(edge.stance_rationale)}</div>` : `<span class="muted">No explicit stance rationale recorded yet. Select an override above or run [GENAI] synthesis.</span>`}

function renderSidebarEdgeView(edgeId) {
  const container = document.getElementById("sidebar-content");
  if (!container || !window.graphState || !window.visEdges) return;

  const edge = window.visEdges.get(edgeId) || (window.graphState.edges || []).find((e) => e.id === edgeId);
  if (!edge || edge.is_anchor_edge) {
    window.activeInspectedEdgeId = null;
    return;
  }

  window.activeInspectedEdgeId = edgeId;
  window.activeSelectedNode = null;
  window.activeInspectedTag = null;

  const metadata = window.graphState.metadata || {};
  const palette = window.graphState.palette || {};
  const srcA = metadata[edge.from] || { id: edge.from, title: edge.from, authors: "Unknown", year: "N/A", tags: [] };
  const srcB = metadata[edge.to] || { id: edge.to, title: edge.to, authors: "Unknown", year: "N/A", tags: [] };

  function buildPaperChip(src, roleLabel) {
    const col = src.primary_color || "#94a3b8";
    const bg = typeof hexToRgba === "function" ? hexToRgba(col, 0.2) : "var(--bg-elevated)";
    const firstAuthor = (src.authors || "Unknown").split(";")[0].split(",")[0].trim();
    const headerLabel = `${roleLabel} · ${firstAuthor} (${src.year || "N/A"})`;
    return `
      <div class="tag-pill" style="width:100%;flex-direction:column;align-items:flex-start;gap:4px;background:${bg};border-color:${col};padding:8px 10px;margin-bottom:8px;"
           title="Click to inspect full source record"
           onclick="inspectNodeFromEdgeChip('${escapeHtml(src.id)}')">
        <span style="font-size:10px;font-weight:700;text-transform:uppercase;color:${col};">${escapeHtml(headerLabel)}</span>
        <span style="font-size:12.5px;font-weight:700;color:var(--text-bright);white-space:normal;line-height:1.35;">${escapeHtml(src.title || "Untitled")}</span>
      </div>
    `;
  }

  const isCitation = Boolean(edge.is_directed_citation) || edge.arrows === "to" || Boolean(edge.arrows?.to?.enabled);
  const firstA = (srcA.authors || "Source A").split(";")[0].split(",")[0].trim();
  const firstB = (srcB.authors || "Source B").split(";")[0].split(",")[0].trim();
  const relSummary = isCitation
    ? `${firstA} (${srcA.year || "N/A"}) cites ${firstB} (${srcB.year || "N/A"})`
    : `Shared Ontology Connection (Weight: ${Number(edge.weight || 1).toFixed(1)})`;

  // Compute shared ontology tags (from edge.shared_tags or intersection of srcA.tags & srcB.tags)
  const tagsA = new Set((srcA.tags || []).filter((t) => !t.startsWith("#Meta:")));
  const tagsB = (srcB.tags || []).filter((t) => !t.startsWith("#Meta:"));
  const sharedTags = (edge.shared_tags && edge.shared_tags.length > 0)
    ? edge.shared_tags.filter((t) => !t.startsWith("#Meta:"))
    : tagsB.filter((t) => tagsA.has(t));

  const sharedPillsHtml = sharedTags.length === 0
    ? `<span class="muted">No overlapping ontology tags (connected via direct citation).</span>`
    : sharedTags.map((t) => {
        const col = palette[t] || "#94a3b8";
        const bg = typeof hexToRgba === "function" ? hexToRgba(col, 0.22) : "var(--bg-input)";
        const displayTag = t.replace(/^#/, "").replace(/:/g, " > ").replace(/_/g, " ");
        return `
          <span class="tag-pill" style="background:${bg};border-color:${col};" onclick="filterByTag('${escapeHtml(t)}')">
            <span style="display:inline-block;width:7px;height:7px;background:${col};flex-shrink:0;"></span>
            <span>${escapeHtml(displayTag)}</span>
          </span>
        `;
      }).join("");

  const resolved = typeof resolveEdgeStance === "function" ? resolveEdgeStance(edge) : { stance: "neutral" };
  const dirBadge = isCitation ? "Cites ->" : "Shared Domain";
  const peerLine = `${firstA} (${srcA.year || "N/A"}) — ${srcA.title}  ↔  ${firstB} (${srcB.year || "N/A"}) — ${srcB.title}`;

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:10px;">
      <span style="background:var(--accent);color:var(--accent-contrast);font-weight:700;padding:2px 8px;font-size:11px;">
        CONNECTION INSPECTOR
      </span>
      <button class="btn btn-sm btn-outline" onclick="clearEdgeInspector()">[X] Clear</button>
    </div>

    ${buildPaperChip(srcA, isCitation ? "SOURCE A (CITING)" : "SOURCE A")}
    ${buildPaperChip(srcB, isCitation ? "SOURCE B (CITED)" : "SOURCE B")}

    <div class="meta-block" style="margin-top:12px;">
      <div class="meta-label">Structural Relationship</div>
      <div style="color:var(--text-bright);font-weight:700;">${escapeHtml(relSummary)}</div>
    </div>

    <div style="margin-top:14px;padding-top:10px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label">Shared Ontologies (${sharedTags.length})</div>
      <div class="tag-grid">${sharedPillsHtml}</div>
    </div>

    <div style="margin-top:16px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label" style="margin-bottom:8px;">Epistemic Stance &amp; Rationale</div>
      <div class="edge-stance-card">
        <div class="edge-stance-header">
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-bright);" title="${escapeHtml(peerLine)}">
            <span class="muted">[${dirBadge}]</span> ${escapeHtml(firstB)} (${escapeHtml(srcB.year || "N/A")}) — ${escapeHtml(srcB.title)}
          </span>
          <select data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}"
                  onchange="mutateEdgeStanceAndRefreshEdgeView(this.dataset.from, this.dataset.to, this.value, '${escapeHtml(edgeId)}')"
                  style="padding:2px 6px;font-size:11px;">
            <option value="none" ${edge.manual_stance === "none" ? "selected" : ""}>Auto (${resolved.stance})</option>
            <option value="favorable" ${edge.manual_stance === "favorable" ? "selected" : ""}>Favorable</option>
            <option value="mixed" ${edge.manual_stance === "mixed" ? "selected" : ""}>Mixed</option>
            <option value="critical" ${edge.manual_stance === "critical" ? "selected" : ""}>Critical</option>
            <option value="neutral" ${edge.manual_stance === "neutral" ? "selected" : ""}>Neutral</option>
          </select>
        </div>
        <div class="edge-rationale ${edge.stance_rationale ? "provenance-ai" : ""}" style="margin-top:6px;font-style:normal;color:var(--text-main);">
          ${edge.stance_rationale ? `<div class="provenance-ai-badge">◈ AI STANCE RATIONALE</div><div>${escapeHtml(edge.stance_rationale)}</div>` : `<span class="muted">No explicit stance rationale recorded yet. Select an override above or run [GENAI] synthesis.</span>`}
        </div>
      </div>
    </div>

    <div style="margin-top:16px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label" style="margin-bottom:8px;">Catalogued Claims Comparison (Source A vs. Source B)</div>
      <div id="edge-claims-comparison-host"></div>
    </div>
  `;
  if (typeof window.loadAndRenderEdgeClaimsComparison === "function") {
    window.loadAndRenderEdgeClaimsComparison(srcA.id, srcB.id);
  }
}

async function mutateEdgeStanceAndRefreshEdgeView(sourceFrom, sourceTo, manualStance, edgeId) {
  if (typeof mutateEdgeStance === "function") {
    await mutateEdgeStance(sourceFrom, sourceTo, manualStance);
  }
  renderSidebarEdgeView(edgeId);
}

function inspectNodeFromEdgeChip(nodeId) {
  window.activeInspectedEdgeId = null;
  window.activeSelectedNode = nodeId;
  if (window.network) window.network.selectNodes([nodeId]);
  if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(nodeId);
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
}

function clearEdgeInspector() {
  window.activeInspectedEdgeId = null;
  if (window.network) window.network.unselectAll();
  if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
}







        <div class="edge-rationale ${edge.stance_rationale ? "provenance-ai" : ""}" style="margin-top:6px;font-style:normal;color:var(--text-main);">

