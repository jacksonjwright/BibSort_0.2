window.enrichSingleSourceFromInspector = async function (sourceId, btn) {
  if (!sourceId) return;
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) { btn.disabled = true; btn.style.color = "var(--accent)"; btn.style.opacity = "0.65"; }
  try {
    const res = await fetch("/api/curate/enrich-source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: sourceId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Enrichment failed");
    if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
    if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(sourceId);
    const r = data.result || {};
    const msg = r.retracted
      ? "WARNING: OpenAlex flagged this paper as RETRACTED!"
      : ("Enriched metadata, linked " + (r.linked_citations || 0) + " citation(s)" + (r.pdf_fetched ? " + attached OA PDF" : " (no free OA PDF found)") + ".");
    if (typeof showToast === "function") showToast(msg, 0, { persistent: true, sourceId: sourceId, tone: r.retracted ? "danger" : "success" });
  } catch (err) {
    if (typeof showToast === "function") showToast(err.message, 4500);
  } finally {
    if (btn) { btn.disabled = false; btn.style.opacity = "1"; btn.style.color = ""; if (origHtml) btn.innerHTML = origHtml; }
  }
};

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
    renderAllCitationsDirectory(container);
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

const atts = Array.isArray(data.attachments) && data.attachments.length > 0
    ? data.attachments
    : (data.pdf_filename ? [{ stored_name: data.pdf_filename, display_name: data.pdf_filename }] : []);
const pdfHtml = `
    <div style="position:relative;display:inline-flex;align-items:center;" onclick="event.stopPropagation()">
      <button type="button" class="btn btn-sm btn-outline" style="height:22px;padding:0 6px;display:inline-flex;align-items:center;justify-content:center;margin:0;flex-shrink:0;${atts.length > 0 ? "color:var(--accent);" : ""}" title="${atts.length > 0 ? `Attached documents (${atts.length}) — click to open or manage` : "Attach or view PDFs"}" onclick="toggleSidebarFilesMenu(event)"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="${atts.length > 0 ? "var(--accent)" : "currentColor"}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 1.5H4a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5L9.5 1.5z"/><polyline points="9.5 1.5 9.5 5.5 13.5 5.5"/></svg></button>
      <div id="sidebar-files-popover" class="hidden" style="position:absolute;right:0;top:calc(100% + 4px);width:290px;background:var(--bg-panel);border:1.5px solid var(--border-hard);box-shadow:0 12px 32px rgba(0,0,0,0.28);padding:8px;z-index:90;font-size:11px;">
        <div style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:5px;">Attached Documents (${atts.length})</div>
        ${atts.length === 0
          ? `<div class="muted" style="margin-bottom:6px;">No files attached yet.</div>`
          : atts.map((a) => {
              const isPdf = String(a.stored_name || "").toLowerCase().endsWith(".pdf");
              const openInViewer = isPdf
                ? `href="#" onclick="event.preventDefault();document.getElementById('sidebar-files-popover')?.classList.add('hidden');openBuiltInPdfViewer('${escapeHtml(a.stored_name)}', '${escapeHtml(nodeId)}')" title="Open in built-in PDF Reader"`
                : `href="/api/projects/active/files/${encodeURIComponent(a.stored_name)}" target="_blank" rel="noopener" title="Open attachment"`;
              const newTabHref = isPdf
                ? `/api/projects/active/files/${encodeURIComponent(a.stored_name)}`
                : `/api/projects/active/files/${encodeURIComponent(a.stored_name)}`;
              return `<div style="display:flex;align-items:center;justify-content:space-between;gap:5px;padding:4px 0;border-top:1px dotted var(--border-dim);">
                <a ${openInViewer} style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--accent);text-decoration:underline;cursor:pointer;">${escapeHtml(a.display_name || a.stored_name)}</a>
                <a href="${newTabHref}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-outline" style="padding:0 5px;font-size:10px;line-height:1.4;flex-shrink:0;text-decoration:none;" title="Open in new browser tab">↗</a>
                <button type="button" class="btn btn-sm btn-outline" style="padding:0 5px;font-size:10px;border-color:#ef4444;color:#ef4444;flex-shrink:0;" data-node="${escapeHtml(nodeId)}" data-stored="${escapeHtml(a.stored_name)}" onclick="removeSourceAttachment(this.dataset.node, this.dataset.stored)" title="Remove attachment">&times;</button>
              </div>`;
            }).join("")}
        <label class="btn btn-sm btn-primary full-width" style="display:block;text-align:center;margin-top:7px;cursor:pointer;">
          + Upload File (PDF / Supp.)
          <input type="file" hidden data-node="${escapeHtml(nodeId)}" onchange="uploadSourceAttachment(this.dataset.node, this.files[0])" />
        </label>
      </div>
    </div>`;

  const genaiSummaryBlock = "";

  const abstractBlock = data.abstract
    ? `<div class="summary-box" id="inspector-abstract-text"><div class="meta-label">Original Abstract</div>${escapeHtml(data.abstract)}</div>`
    : "";


  const palette = window.graphState.palette || {};
  const visibleTags = (data.tags || []).filter((t) => t === "#Meta:Empirical_Evidence" || t === "#Meta:Open_Access" || !t.startsWith("#Meta:"));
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
          ? "background:color-mix(in srgb, var(--bg-panel) 82%, var(--accent) 18%) !important;border-left:3.5px solid var(--accent) !important;"
          : (isCitedBy
              ? "background:color-mix(in srgb, var(--bg-panel) 84%, var(--text-bright) 16%) !important;border-left:3.5px solid var(--text-bright) !important;"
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
      <span style="color:var(--text-muted);font-size:11px;font-weight:500;letter-spacing:0;text-transform:none;min-width:68px;display:inline-block;white-space:nowrap;flex-shrink:0;cursor:default;">Record #${data.row_index}
      </span>
      <div style="display:flex;align-items:center;gap:4px;flex-wrap:nowrap;">
        <button type="button" class="btn btn-sm btn-outline" style="height:22px;padding:0 6px;font-size:10.5px;font-weight:500;line-height:1;display:inline-flex;align-items:center;justify-content:center;" onclick="toggleMetadataEditor()" title="Edit citation metadata"><svg width="16" height="10" viewBox="0 0 18 10" fill="currentColor"><rect x="0.5" y="1.5" width="2.6" height="7" rx="1.2"/><rect x="4.1" y="1.5" width="8.4" height="7" rx="0.5"/><polygon points="13.5,1.5 17.5,5 13.5,8.5"/></svg></button>
        ${(() => {
          const apiOnline = window._bibsortScholarlyApiState?.enabled !== false;
          const dimStyle = apiOnline ? "" : "opacity:0.42;";
          const enrTip = apiOnline ? "Enrich DOI, abstract, citations & fetch OA PDF" : "Scholarly APIs offline — click to open API Connector";
          const surfTip = apiOnline ? "Surf bibliography into a new layer" : "Scholarly APIs offline — click to open API Connector";
          return `<button type="button" id="inspector-enrich-source-btn" class="btn btn-sm btn-outline" style="height:22px;padding:0 6px;font-size:10.5px;line-height:1;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;${dimStyle}" data-node="${escapeHtml(nodeId)}" onclick="if(window._bibsortScholarlyApiState?.enabled===false){event.stopPropagation();if(typeof toggleScholarlyApiPopover==='function')toggleScholarlyApiPopover(true);return;}enrichSingleSourceFromInspector(this.dataset.node, this)" title="${enrTip}"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.2"/><ellipse cx="8" cy="8" rx="2.8" ry="6.2"/><line x1="1.8" y1="8" x2="14.2" y2="8"/></svg></button>` +
                 `<button type="button" id="inspector-surf-source-btn" class="btn btn-sm btn-outline" style="height:22px;padding:0 6px;font-size:10.5px;font-weight:500;line-height:1;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;${dimStyle}" data-node="${escapeHtml(nodeId)}" onclick="if(window._bibsortScholarlyApiState?.enabled===false){event.stopPropagation();if(typeof toggleScholarlyApiPopover==='function')toggleScholarlyApiPopover(true);return;}surfBibliographyForNode(this.dataset.node)" title="${surfTip}"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="8 1.5 14.5 5 8 8.5 1.5 5 8 1.5"/><polyline points="1.5 8.2 8 11.7 14.5 8.2"/><polyline points="1.5 11.4 8 14.9 14.5 11.4"/></svg></button>`;
        })()}
        ${pdfHtml}
        <button type="button" id="inspector-delete-record-btn" class="btn btn-sm" style="padding:3px 6px;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(220,38,38,0.68);color:#f87171;background:rgba(220,38,38,0.14);border-radius:3px;cursor:pointer;flex-shrink:0;" onmouseenter="this.style.background='rgba(220,38,38,0.26)';this.style.borderColor='#ef4444'" onmouseleave="this.style.background='rgba(220,38,38,0.14)';this.style.borderColor='rgba(220,38,38,0.68)'" data-node="${escapeHtml(nodeId)}" data-title="${escapeHtml(data.title)}" onclick="deleteSourceRecord(this.dataset.node, this.dataset.title)" title="Delete this citation from project"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 4.5 13.5 4.5"/><path d="M6 4.5V2.8a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.7"/><path d="M4 4.5l.7 8.7a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8l.7-8.7"/><line x1="6.7" y1="7.2" x2="6.7" y2="11.2"/><line x1="9.3" y1="7.2" x2="9.3" y2="11.2"/></svg></button>
      </div>
    </div>

        ${(data.tags || []).includes("#Meta:Retracted") ? `<div style="margin-bottom:10px;padding:7px 9px;background:rgba(220,38,38,0.16);border:1.5px solid #ef4444;border-radius:4px;color:#fca5a5;font-size:11.5px;font-weight:700;">⚠ RETRACTED PAPER — Flagged by OpenAlex retraction scan.</div>` : ""}
        <div id="sidebar-meta-editor" class="hidden" style="margin-bottom:12px;padding:9px;background:var(--bg-elevated);border:1.5px solid var(--accent);">
      <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:var(--accent);margin-bottom:6px;">Edit Citation Metadata</div>
      <label class="field-label" style="font-size:10px;">Title</label>
      <input type="text" id="edit-src-title" value="${escapeHtml(data.title || "")}" style="margin-bottom:6px;" />
      <div style="display:grid;grid-template-columns:1.5fr 0.5fr;gap:6px;margin-bottom:6px;">
        <div><label class="field-label" style="font-size:10px;">Authors</label><input type="text" id="edit-src-authors" value="${escapeHtml(data.authors || "")}" /></div>
        <div><label class="field-label" style="font-size:10px;">Year</label><input type="text" id="edit-src-year" value="${escapeHtml(data.year || "")}" /></div>
      </div>
      <label class="field-label" style="font-size:10px;">DOI</label>
      <input type="text" id="edit-src-doi" value="${escapeHtml(data.doi || "")}" placeholder="10.1038/..." style="margin-bottom:6px;" />
      <label class="field-label" style="font-size:10px;">Abstract</label>
      <textarea id="edit-src-abstract" rows="4" style="width:100%;font-size:11px;margin-bottom:7px;">${escapeHtml(data.abstract || "")}</textarea>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn btn-sm btn-primary" data-node="${escapeHtml(nodeId)}" onclick="saveEditedSourceMetadata(this.dataset.node)">Save Changes</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="toggleMetadataEditor(false)">Cancel</button>
      </div>
    </div>

    <h4 style="margin:0 0 12px 0;font-size:14.5px;line-height:1.4;color:var(--text-bright);">${escapeHtml(data.title)}</h4>

    <div class="meta-block">
      <div class="meta-label">Author(s)</div>
      <div style="color:var(--text-main);line-height:1.45;">${renderClickableAuthorsHtml(data.authors)}</div>
    </div>

    <div class="meta-block">
      <div class="meta-label">Year, DOI &amp; Impact</div>
      <div style="color:var(--text-main);">${escapeHtml(data.year || "N/A")} &middot; ${doiHtml} &middot; <span class="muted">${impactLabel}</span></div>
    </div>

    
    <div id="inspector-abstract-host">${abstractBlock}</div>
    <div id="sidebar-notes-host" style="margin-top:14px;padding-top:10px;border-top:1px dashed var(--border-dim);"></div>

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

    <div id="inspector-evidence-table-host"></div>

    <div style="margin-top:18px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label" style="margin-bottom:8px;">Catalogued Claims &amp; Workflow Provenance</div>
      <div id="sidebar-claims-provenance-host"></div>
    </div>

    <div style="margin-top:18px;padding-top:12px;border-top:1px dashed var(--border-dim);">
      <div class="meta-label" style="margin-bottom:8px;">Connected Literature &amp; Epistemic Stance</div>
      ${edgeCardsHtml}
    </div>
  `;
  if (typeof window.renderInspectorEvidenceSection === "function") {
    window.renderInspectorEvidenceSection(nodeId, data);
  }
  if (typeof window.loadAndRenderSourceProvenance === "function") {
    window.loadAndRenderSourceProvenance(nodeId);
  }
}


















window.toggleMetadataEditor = function (forceState = null) {
  if (forceState === null && window.guardSingleClick && !window.guardSingleClick("meta-editor")) return;
  const box = document.getElementById("sidebar-meta-editor");
  if (!box) return;
  if (forceState === true) box.classList.remove("hidden");
  else if (forceState === false) box.classList.add("hidden");
  else box.classList.toggle("hidden");
};

window.saveEditedSourceMetadata = async function (sourceId) {
  if (!sourceId) return;
  const payload = {
    source_id: sourceId,
    title: document.getElementById("edit-src-title")?.value || "",
    authors: document.getElementById("edit-src-authors")?.value || "",
    year: document.getElementById("edit-src-year")?.value || "",
    doi: document.getElementById("edit-src-doi")?.value || "",
    abstract: document.getElementById("edit-src-abstract")?.value || "",
  };
  try {
    const res = await fetch("/api/curate/update-source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Save failed");
    if (data.graph) applyGraphState(data.graph, false);
    renderSidebarMetadata(sourceId);
    if (typeof showToast === "function") showToast("Saved citation metadata changes (Undo available via Ctrl+Z).", 4000);
  } catch (err) {
    if (typeof showToast === "function") showToast(`Metadata save error: ${err.message}`, 5000);
  }
};

window.toggleSidebarFilesMenu = function (e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("sidebar-files-popover");
  if (pop) pop.classList.toggle("hidden");
};

document.addEventListener("click", () => {
  const pop = document.getElementById("sidebar-files-popover");
  if (pop && !pop.classList.contains("hidden")) pop.classList.add("hidden");
});

window.uploadSourceAttachment = async function (sourceId, file) {
  if (!sourceId || !file) return;
  const fd = new FormData();
  fd.append("file", file);
  if (typeof showToast === "function") showToast(`Attaching ${file.name}...`, 15000);
  try {
    const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/attachments/upload`, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Upload failed");
    if (data.graph) applyGraphState(data.graph, false);
    renderSidebarMetadata(sourceId);
    if (typeof showToast === "function") showToast(`Attached: ${file.name}`, 3500);
  } catch (err) {
    if (typeof showToast === "function") showToast(`Attachment error: ${err.message}`, 5000);
  }
};

window.removeSourceAttachment = async function (sourceId, storedName) {
  if (!sourceId || !storedName) return;
  try {
    const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/attachments/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stored_name: storedName }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Remove failed");
    if (data.graph) applyGraphState(data.graph, false);
    renderSidebarMetadata(sourceId);
    if (typeof showToast === "function") showToast("Removed attachment.", 3000);
  } catch (err) {
    if (typeof showToast === "function") showToast(`Remove error: ${err.message}`, 5000);
  }
};

function renderClickableAuthorsHtml(rawAuthors) {
  const str = String(rawAuthors || "Unknown").trim();
  if (!str || str === "Unknown") return escapeHtml(str || "Unknown");
  let list;
  if (str.includes(";")) {
    list = str.split(";").map((s) => s.trim()).filter(Boolean);
  } else if (str.includes("&")) {
    list = str.split("&").map((s) => s.trim()).filter(Boolean);
  } else if (str.includes(",")) {
    const parts = str.split(",").map((s) => s.trim()).filter(Boolean);
    // If every comma-separated part has a space (e.g. "Carina Oehrn, Philip Starr"), split into individual authors
    list = parts.length > 1 && parts.every((p) => p.includes(" ")) ? parts : [str];
  } else {
    list = [str];
  }
  return list.map((author) => {
    const clean = author.replace(/\s+et\s+al\.?$/i, "").trim();
    return `<span class="author-filter-link" data-author="${escapeHtml(clean)}" onclick="filterLibraryByAuthor(this.dataset.author)" title="Filter library by ${escapeHtml(clean)}" style="cursor:pointer;text-decoration:underline dotted;text-underline-offset:2px;" onmouseenter="this.style.color='var(--accent)'" onmouseleave="this.style.color=''">${escapeHtml(author)}</span>`;
  }).join("; ");
}

window.filterLibraryByAuthor = function (authorName) {
  const input = document.getElementById("search-input");
  const field = document.getElementById("search-field");
  if (!input) return;
  input.value = String(authorName || "").trim();
  if (field && Array.from(field.options).some((o) => o.value === "authors")) {
    field.value = "authors";
  }
  if (typeof executeCombinedFilter === "function") executeCombinedFilter();
  if (typeof showToast === "function") showToast(`Filtered by author: ${input.value}`, 2500);
};

window._allCitationsQuery = window._allCitationsQuery || "";
window._allCitationsSort = window._allCitationsSort || "author";

window.focusCitationFromDirectory = function (targetId) {
  if (!targetId) return;
  if (typeof window.selectNodeFromSidebar === "function") window.selectNodeFromSidebar(targetId);
  if (window.network && typeof window.network.focus === "function") {
    window.network.focus(targetId, { scale: Math.max(1.05, window.network.getScale()), animation: { duration: 280, easingFunction: "easeInOutQuad" } });
  }
};
function renderAllCitationsDirectory(container) {
  let bar = document.getElementById("all-citations-sticky-bar");
  let listHost = document.getElementById("all-citations-list-host");

  if (!bar || !listHost || !container.contains(bar) || !container.contains(listHost)) {
    const timeHud = document.getElementById("timeline-hud");
    container.innerHTML = `
      <div id="all-citations-sticky-bar" style="position:sticky;top:0;z-index:5;background:var(--bg-panel);border-bottom:1px solid var(--border-dim);padding:7px 10px;display:flex;flex-direction:column;gap:6px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap;">
          <span id="all-citations-count-lbl" style="color:var(--text-muted);font-size:11px;font-weight:500;text-transform:none;letter-spacing:0;white-space:nowrap;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;">All Citations (0)</span>
          
          <select id="all-citations-sort-sel" onchange="window._allCitationsSort=this.value;renderSidebarMetadata(null);" style="font-size:10.5px;padding:1px 5px;height:22px;flex-shrink:0;">
            <option value="author">Author A–Z</option>
            <option value="year_desc">Year ↓</option>
            <option value="year_asc">Year ↑</option>
          </select>
        </div>
        <input id="all-citations-filter-inp" type="text" placeholder="Filter citations..." oninput="window._allCitationsQuery=this.value;renderSidebarMetadata(null);" style="width:100%;box-sizing:border-box;font-size:11px;padding:3px 7px;height:24px;" />
      </div>
      <div id="all-citations-list-host"></div>
    `;
    bar = document.getElementById("all-citations-sticky-bar");
    listHost = document.getElementById("all-citations-list-host");
    const slot = document.getElementById("all-citations-timeline-slot");
    if (slot && timeHud) slot.appendChild(timeHud);
  }

  const countEl = document.getElementById("all-citations-count-lbl");
  const sortSel = document.getElementById("all-citations-sort-sel");
  const filterInp = document.getElementById("all-citations-filter-inp");
  if (sortSel) sortSel.value = window._allCitationsSort || "author";
  if (filterInp && filterInp.value !== (window._allCitationsQuery || "")) filterInp.value = window._allCitationsQuery || "";

  const metaMap = window.graphState?.metadata || {};
  const palette = window.graphState?.palette || {};
  const visList = window.visNodes ? window.visNodes.get().filter((n) => !n.hidden && !n.is_anchor) : [];
  const visMap = new Map(visList.map((n) => [String(n.id), n]));

  let items = Object.entries(metaMap)
    .filter(([id]) => visMap.size === 0 || visMap.has(String(id)))
    .map(([id, m]) => {
      const rawAuth = String(m.authors || "").trim();
      const firstAuth = rawAuth ? rawAuth.split(";")[0].split(",")[0].trim() : "Unknown";
      const hasMulti = rawAuth.includes(";") || (rawAuth.match(/,/g) || []).length > 1;
      const citeAuthor = hasMulti ? `${firstAuth} et al.` : firstAuth;
      const yrNum = parseInt(String(m.year || "").slice(0, 4), 10) || 0;
      const primaryTag = (m.tags || []).find((t) => !String(t).startsWith("#Meta:") && palette[t]);
      const vn = visMap.get(String(id));
      const bgCol = String(vn?.color?.background || "");
      const alphaMatch = bgCol.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/i);
      const isDimmed = (vn && Number(vn.opacity ?? 1) < 0.5) || (alphaMatch && parseFloat(alphaMatch[1]) < 0.25);
      return {
        id,
        cite: `${citeAuthor}${m.year ? ` (${m.year})` : ""}`,
        sortAuthor: firstAuth.toLowerCase(),
        year: yrNum,
        title: m.title || id,
        venue: m.venue || m.journal || "",
        dotColor: primaryTag ? palette[primaryTag] : "var(--accent)",
        isDimmed,
      };
    });

  const q = String(window._allCitationsQuery || "").trim().toLowerCase();
  if (q) {
    items = items.filter((it) => it.cite.toLowerCase().includes(q) || it.title.toLowerCase().includes(q) || it.venue.toLowerCase().includes(q));
  }

  const sortMode = window._allCitationsSort || "author";
  items.sort((a, b) => {
    if (sortMode === "year_desc") return (b.year - a.year) || a.sortAuthor.localeCompare(b.sortAuthor);
    if (sortMode === "year_asc") return ((a.year || 9999) - (b.year || 9999)) || a.sortAuthor.localeCompare(b.sortAuthor);
    return a.sortAuthor.localeCompare(b.sortAuthor) || (b.year - a.year);
  });

  if (countEl) countEl.textContent = `All Citations (${items.length})`;

  listHost.innerHTML = items.length === 0
    ? `<div class="empty-state" style="padding:18px 10px;">No matching citations in view.</div>`
    : items.map((it) => `
        <div onclick="focusCitationFromDirectory('${escapeHtml(it.id)}')"
             style="padding:7px 10px;border-bottom:1px solid var(--border-dim);cursor:pointer;opacity:${it.isDimmed ? "0.34" : "1"};transition:background 0.12s ease, opacity 0.16s ease;"
             onmouseenter="this.style.background='var(--bg-elevated)'"
             onmouseleave="this.style.background='transparent'">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
            <span style="width:7px;height:7px;border-radius:50%;background:${it.dotColor};flex-shrink:0;"></span>
            <span style="font-weight:700;font-size:11.5px;color:var(--text-bright);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.cite)}</span>
            ${it.venue ? `<span class="muted" style="margin-left:auto;font-size:10px;max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.venue)}</span>` : ""}
          </div>
          <div style="font-size:11px;color:var(--text-main);line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(it.title)}</div>
        </div>
      `).join("");
}

































