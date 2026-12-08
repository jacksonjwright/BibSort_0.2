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
  const res = await fetch("/api/history/undo", { method: "POST" });
  const payload = await res.json();
  if (!res.ok) {
    showToast(payload.detail || "Nothing to undo");
    return;
  }
  if (payload.graph) {
    applyGraphState(payload.graph, false);
    restoreOpenInspectorAfterHistory();
    showToast("Undid last action");
  }
  refreshHistoryButtons();
}

async function performRedo() {
  const res = await fetch("/api/history/redo", { method: "POST" });
  const payload = await res.json();
  if (!res.ok) {
    showToast(payload.detail || "Nothing to redo");
    return;
  }
  if (payload.graph) {
    applyGraphState(payload.graph, false);
    restoreOpenInspectorAfterHistory();
    showToast("Redid action");
  }
  refreshHistoryButtons();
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
