async function refreshHistoryButtons() {
  try {
    const res = await fetch("/api/history/status");
    const st = await res.json();
    const uBtn = document.getElementById("btn-undo");
    const rBtn = document.getElementById("btn-redo");
    if (uBtn) uBtn.disabled = !st.can_undo;
    if (rBtn) rBtn.disabled = !st.can_redo;
  } catch (_) {}
}

function restoreOpenInspectorAfterHistory() {
  if (window.activeInspectedTag && typeof renderSidebarClusterView === "function") {
    renderSidebarClusterView(window.activeInspectedTag);
  } else if (window.activeInspectedEdgeId && typeof renderSidebarEdgeView === "function") {
    renderSidebarEdgeView(window.activeInspectedEdgeId);
  } else if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") {
    renderSidebarMetadata(window.activeSelectedNode);
  }
}

async function performUndo() {
  if (window._historyActionBusy) return;
  window._historyActionBusy = true;
  const bU = document.getElementById("btn-undo"), bR = document.getElementById("btn-redo");
  if (bU) bU.disabled = true;
  if (bR) bR.disabled = true;
  try {
    const res = await fetch("/api/history/undo", { method: "POST" });
    const payload = await res.json();
    if (!res.ok) { showToast(payload.detail || "Nothing to undo"); return; }
    if (payload.graph) {
      applyGraphState(payload.graph, false);
      if (typeof window.syncSurfLayersFromGraphPayload === "function") window.syncSurfLayersFromGraphPayload(payload.graph);
      if (typeof window.switchSurfLayer === "function") await window.switchSurfLayer(window._surfLayersState?.activeLayerId || "root");
      if (window._surfCandidateModalState?.sourceId && typeof window.renderSurfLayerMembershipBar === "function") window.renderSurfLayerMembershipBar(window._surfCandidateModalState.sourceId);
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      if (typeof buildOntologyTree === "function" && window.graphState?.all_tags) buildOntologyTree(window.graphState.all_tags);
      restoreOpenInspectorAfterHistory();
      showToast("Undid last action");
    }
  } finally {
    await refreshHistoryButtons();
    setTimeout(() => { window._historyActionBusy = false; }, 220);
  }
}

async function performRedo() {
  if (window._historyActionBusy) return;
  window._historyActionBusy = true;
  const bU = document.getElementById("btn-undo"), bR = document.getElementById("btn-redo");
  if (bU) bU.disabled = true;
  if (bR) bR.disabled = true;
  try {
    const res = await fetch("/api/history/redo", { method: "POST" });
    const payload = await res.json();
    if (!res.ok) { showToast(payload.detail || "Nothing to redo"); return; }
    if (payload.graph) {
      applyGraphState(payload.graph, false);
      if (typeof window.syncSurfLayersFromGraphPayload === "function") window.syncSurfLayersFromGraphPayload(payload.graph);
      if (typeof window.switchSurfLayer === "function") await window.switchSurfLayer(window._surfLayersState?.activeLayerId || "root");
      if (window._surfCandidateModalState?.sourceId && typeof window.renderSurfLayerMembershipBar === "function") window.renderSurfLayerMembershipBar(window._surfCandidateModalState.sourceId);
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      if (typeof buildOntologyTree === "function" && window.graphState?.all_tags) buildOntologyTree(window.graphState.all_tags);
      restoreOpenInspectorAfterHistory();
      showToast("Redid action");
    }
  } finally {
    await refreshHistoryButtons();
    setTimeout(() => { window._historyActionBusy = false; }, 220);
  }
}

window.addEventListener("keydown", (e) => {
  const tag = (e.target?.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) performRedo();
    else performUndo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    performRedo();
  }
});
window.toggleActionHistoryDropdown = async function (evt) {
  if (evt) evt.stopPropagation();
  const pop = document.getElementById("action-history-popover");
  if (!pop) return;
  if (!pop.classList.contains("hidden")) {
    pop.classList.add("hidden");
    return;
  }
  pop.innerHTML = `<div class="muted" style="padding:8px;text-align:center;">Loading history...</div>`;
  pop.classList.remove("hidden");
  try {
    const res = await fetch("/api/history/list");
    const data = await res.json();
    const undoItems = (data.undo || []).slice().reverse();
    const redoItems = (data.redo || []).slice().reverse();
    if (!undoItems.length && !redoItems.length) {
      pop.innerHTML = `<div class="muted" style="padding:8px;text-align:center;">No recorded actions yet</div>`;
      return;
    }
    const rows = [];
    if (redoItems.length) {
      rows.push(`<div class="muted" style="font-size:9.5px;text-transform:uppercase;letter-spacing:0.05em;padding:3px 6px;">Redo Future</div>`);
      redoItems.forEach((it) => {
        rows.push(`<button type="button" class="btn btn-sm btn-outline" style="width:100%;display:flex;justify-content:space-between;align-items:center;padding:4px 7px;margin-bottom:3px;text-align:left;opacity:0.75;" onclick="jumpActionHistory('redo', ${it.index})"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">↪ ${escapeHtml(it.label)}</span><span class="muted" style="font-size:9.5px;margin-left:6px;">${escapeHtml(it.ts)}</span></button>`);
      });
    }
    rows.push(`<div style="font-size:10px;font-weight:700;color:var(--accent-primary, #38bdf8);padding:4px 6px;border-top:1px solid var(--border-dim);border-bottom:1px solid var(--border-dim);margin:3px 0;">● Current State</div>`);
    if (undoItems.length) {
      rows.push(`<div class="muted" style="font-size:9.5px;text-transform:uppercase;letter-spacing:0.05em;padding:3px 6px;">Revert To Before</div>`);
      undoItems.forEach((it) => {
        rows.push(`<button type="button" class="btn btn-sm btn-outline" style="width:100%;display:flex;justify-content:space-between;align-items:center;padding:4px 7px;margin-bottom:3px;text-align:left;" onclick="jumpActionHistory('undo', ${it.index})"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">↩ ${escapeHtml(it.label)}</span><span class="muted" style="font-size:9.5px;margin-left:6px;">${escapeHtml(it.ts)}</span></button>`);
      });
    }
    pop.innerHTML = rows.join("");
  } catch (err) {
    pop.innerHTML = `<div class="muted" style="padding:8px;">Could not load history</div>`;
  }
};

window.jumpActionHistory = async function (direction, index) {
  const pop = document.getElementById("action-history-popover");
  if (pop) pop.classList.add("hidden");
  if (window._historyActionBusy) return;
  window._historyActionBusy = true;
  try {
    const res = await fetch("/api/history/jump", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction, index }),
    });
    const payload = await res.json();
    if (!res.ok) return showToast(payload.detail || "Could not jump history");
    if (payload.graph) {
      applyGraphState(payload.graph, false);
      if (typeof window.syncSurfLayersFromGraphPayload === "function") window.syncSurfLayersFromGraphPayload(payload.graph);
      if (typeof window.switchSurfLayer === "function") await window.switchSurfLayer(window._surfLayersState?.activeLayerId || "root");
      if (window._surfCandidateModalState?.sourceId && typeof window.renderSurfLayerMembershipBar === "function") window.renderSurfLayerMembershipBar(window._surfCandidateModalState.sourceId);
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      if (typeof buildOntologyTree === "function" && window.graphState?.all_tags) buildOntologyTree(window.graphState.all_tags);
      if (typeof restoreOpenInspectorAfterHistory === "function") restoreOpenInspectorAfterHistory();
      showToast(direction === "redo" ? "Fast-forwarded history" : "Reverted to selected state");
    }
  } finally {
    if (typeof refreshHistoryButtons === "function") await refreshHistoryButtons();
    setTimeout(() => { window._historyActionBusy = false; }, 220);
  }
};

document.addEventListener("click", (e) => {
  const pop = document.getElementById("action-history-popover");
  const grp = document.getElementById("history-right-group");
  if (pop && !pop.classList.contains("hidden") && grp && !grp.contains(e.target)) {
    pop.classList.add("hidden");
  }
});




