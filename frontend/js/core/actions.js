window._uiClickDebounceMap = new Map();
window.guardSingleClick = function (key, windowMs = 260) {
  const now = performance.now();
  const last = window._uiClickDebounceMap.get(key) || 0;
  if (now - last < windowMs) return false;
  window._uiClickDebounceMap.set(key, now);
  return true;
};

// Global capture-phase duplicate-event guard: blocks accidental double-fire clicks/changes
// on the exact same UI element within 260ms across buttons, labels, dropdowns, and cards.
(function installGlobalClickDeduplicator() {
  if (window._globalClickDedupInstalled) return;
  window._globalClickDedupInstalled = true;
  let lastX = -999;
  let lastY = -999;
  let lastTs = 0;

  document.addEventListener("click", (e) => {
    const raw = e.target;
    if (!raw || !raw.closest) return;
    // Never interfere with native <select> dropdowns, range sliders, or text inputs
    if (raw.closest("select") || (raw.tagName === "INPUT" && (raw.type === "range" || raw.type === "text" || raw.type === "search" || raw.type === "number"))) {
      return;
    }
    const target = raw.closest("button, a, label, summary, .floating-cluster-label, .edge-stance-card, [onclick]");
    if (!target) return;
    const now = performance.now();
    const sameSpot = Math.abs((e.clientX || 0) - lastX) <= 6 && Math.abs((e.clientY || 0) - lastY) <= 6;
    if (sameSpot && (now - lastTs) < 250) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    lastX = e.clientX || 0;
    lastY = e.clientY || 0;
    lastTs = now;
  }, true);
})();
window._lastSuggestions = [];

function showToast(m, d, o) { if (window._hudToast) window._hudToast(m, d, o); }
function showLoadingToast(m) { if (window._hudLoading) window._hudLoading(m); }
window._uiClickDebounceMap = new Map();
window.guardSingleClick = function (key, windowMs = 260) {
  const now = performance.now();
  const last = window._uiClickDebounceMap.get(key) || 0;
  if (now - last < windowMs) return false;
  window._uiClickDebounceMap.set(key, now);
  return true;
};

// Global capture-phase duplicate-event guard: blocks accidental double-fire clicks/changes
// on the exact same UI element within 260ms across buttons, labels, dropdowns, and cards.
(function installGlobalClickDeduplicator() {
  if (window._globalClickDedupInstalled) return;
  window._globalClickDedupInstalled = true;
  let lastX = -999;
  let lastY = -999;
  let lastTs = 0;

  document.addEventListener("click", (e) => {
    const raw = e.target;
    if (!raw || !raw.closest) return;
    // Never interfere with native <select> dropdowns, range sliders, or text inputs
    if (raw.closest("select") || (raw.tagName === "INPUT" && (raw.type === "range" || raw.type === "text" || raw.type === "search" || raw.type === "number"))) {
      return;
    }
    const target = raw.closest("button, a, label, summary, .floating-cluster-label, .edge-stance-card, [onclick]");
    if (!target) return;
    const now = performance.now();
    const sameSpot = Math.abs((e.clientX || 0) - lastX) <= 6 && Math.abs((e.clientY || 0) - lastY) <= 6;
    if (sameSpot && (now - lastTs) < 250) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    lastX = e.clientX || 0;
    lastY = e.clientY || 0;
    lastTs = now;
  }, true);
})();
window._lastSuggestions = [];



window._topModalZ = 1200;

function bringModalToFront(backdropEl) {
  if (!backdropEl) return;
  window._topModalZ = (window._topModalZ || 1200) + 1;
  backdropEl.style.zIndex = String(window._topModalZ);
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove("hidden");
  bringModalToFront(el);
  const card = el.querySelector(".modal-card");
  if (card && !card.dataset.positioned) {
    requestAnimationFrame(() => {
      const rect = card.getBoundingClientRect();
      const left = Math.max(16, Math.round((window.innerWidth - rect.width) * 0.5));
      const top = Math.max(54, Math.round((window.innerHeight - rect.height) * 0.42));
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
      card.dataset.positioned = "1";
    });
  }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add("hidden");
}

async function uploadNewPdfSource(file) {
  if (!file) return;
  showToast("Ingesting & digesting PDF with GenAI...", 12000);
  const fd = new FormData();
  fd.append("file", file);

  try {
    const res = await fetch("/api/ingest/pdf", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "PDF ingestion failed");

    if (data.graph) {
      applyGraphState(data.graph, false);
      if (data.source_id) {
        window.activeSelectedNode = data.source_id;
        renderSidebarMetadata(data.source_id);
      }
      showToast("New PDF digested & tagged.");
    }
  } catch (err) {
    showToast(`PDF error: ${err.message}`, 6000);
  }
}

async function runOnlineEnrichment() {
  showToast("Querying Crossref & Semantic Scholar...", 15000);
  try {
    const res = await fetch("/api/pipeline/enrich-online", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Online enrichment failed");

    if (data.graph) {
      applyGraphState(data.graph, false);
      const rep = data.report || {};
      window._lastSuggestions = data.suggestions || [];

      showToast(
        `Enriched ${rep.records_enriched || 0} papers, linked ${rep.directed_citations_linked || 0} citations, found ${window._lastSuggestions.length} suggestions.`,
        5000
      );

      const list = document.getElementById("suggestions-list");
      const addAllBtn = document.getElementById("btn-add-all-suggestions");
      if (window._lastSuggestions.length > 0) {
        if (addAllBtn) {
          addAllBtn.disabled = false;
          addAllBtn.textContent = `+ Add All (${window._lastSuggestions.length})`;
          addAllBtn.classList.remove("hidden");
        }
        list.innerHTML = window._lastSuggestions.map((s, idx) => `
          <div class="suggestion-item">
            <div style="flex:1;min-width:0;">
              <div style="font-weight:700;font-size:13px;">${escapeHtml(s.title)}</div>
              <div class="muted">${escapeHtml(s.authors)} (${escapeHtml(s.year || "N/A")})</div>
            </div>
            <button class="btn btn-primary btn-sm" id="sug-btn-${idx}" onclick="acceptSuggestedPaper(${idx})">+ Add</button>
          </div>
        `).join("");
      } else {
        if (addAllBtn) addAllBtn.classList.add("hidden");
        list.innerHTML = `<p class="muted">No external suggestions returned.</p>`;
      }
      openModal("suggestions-modal");
    }
  } catch (err) {
    showToast(`Enrich error: ${err.message}`, 6000);
  }
}

async function acceptSuggestedPaper(idx) {
  const paperObj = window._lastSuggestions[idx];
  if (!paperObj) return;
  const btn = document.getElementById(`sug-btn-${idx}`);
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Tagging...";
  }
  const res = await fetch("/api/sources/add-suggested", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(paperObj),
  });
  const data = await res.json();
  if (data.graph) {
    applyGraphState(data.graph, false);
    if (btn) btn.textContent = "Added âœ“";
    showToast(`Added & tagged "${paperObj.title}"`);
  }
}

async function acceptAllSuggestedPapers() {
  if (!window._lastSuggestions || window._lastSuggestions.length === 0) return;
  const addAllBtn = document.getElementById("btn-add-all-suggestions");
  if (addAllBtn) {
    addAllBtn.disabled = true;
    addAllBtn.textContent = "Adding & Tagging All...";
  }
  showToast(`Adding & GenAI-tagging ${window._lastSuggestions.length} papers...`, 20000);

  try {
    const res = await fetch("/api/sources/add-all-suggested", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: window._lastSuggestions }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Bulk add failed");

    if (data.graph) {
      applyGraphState(data.graph, false);
      if (addAllBtn) addAllBtn.textContent = `Added All (${data.added_count}) âœ“`;
      document.querySelectorAll("[id^='sug-btn-']").forEach((b) => {
        b.disabled = true;
        b.textContent = "Added âœ“";
      });
      showToast(`Added & tagged all ${data.added_count} papers.`);
    }
  } catch (err) {
    showToast(`Bulk add error: ${err.message}`, 6000);
  }
}

async function runBatchNLP() {
  showToast("Running GenAI 4-axis ontology induction & synthesis...", 25000);
  try {
    const res = await fetch("/api/pipeline/run-nlp", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "NLP batch failed");

    if (data.graph) {
      applyGraphState(data.graph, false);
      if (window.activeSelectedNode) renderSidebarMetadata(window.activeSelectedNode);
      showToast(`GenAI synthesis complete across ${data.processed} sources.`);
    }
  } catch (err) {
    showToast(`Synthesis error: ${err.message}`, 6000);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  openProjectModal();
});



window.openSuggestionsModal = function (items) {
  const listEl = document.getElementById("suggestions-list");
  if (!listEl) return;
  const arr = items || window._discoveredSuggestions || [];
  listEl.innerHTML = arr.length === 0
    ? `<div class="muted">No missing papers discovered in this sync pass.</div>`
    : arr.map((it, idx) => `<div class="edge-stance-card" style="padding:8px;margin-bottom:8px;">
        <div style="font-weight:700;color:var(--text-bright);font-size:12px;">${escapeHtml(it.title || "Untitled")}</div>
        <div class="muted" style="font-size:11px;">${escapeHtml(it.authors || "Unknown")} (${escapeHtml(it.year || "n.d.")}) · ${it.citation_count || 0} citations</div>
        <div style="margin-top:5px;"><button type="button" class="btn btn-sm btn-primary" onclick="acceptSingleSuggestedPaper(${idx})">+ Add to Library</button></div>
      </div>`).join("");
  if (typeof openModal === "function") openModal("suggestions-modal");
};
window.acceptSingleSuggestedPaper = async function (idx) {
  const item = (window._discoveredSuggestions || [])[idx];
  if (!item) return;
  const res = await fetch("/api/sources/add-suggested", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
  });
  const data = await res.json();
  if (res.ok && data.graph) {
    window._discoveredSuggestions.splice(idx, 1);
    applyGraphState(data.graph, false);
    openSuggestionsModal(window._discoveredSuggestions);
    showToast(`Added: ${item.title}`);
  }
};


window.deleteSourceRecord = async function (sourceId, label = "") {
  if (!sourceId) return false;
  const display = label || sourceId;
  if (!confirm(`Delete citation "${display}" from this project? (You can Undo with Ctrl+Z)`)) return false;
  try {
    const res = await fetch("/api/curate/delete-source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: sourceId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Delete failed");
    if (window.activeSelectedNode === sourceId) {
      window.activeSelectedNode = null;
      if (window.network) window.network.unselectAll();
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
    }
    if (data.graph) applyGraphState(data.graph, false);
    if (window.activeInspectedTag && typeof renderSidebarClusterView === "function") {
      renderSidebarClusterView(window.activeInspectedTag);
    }
    if (typeof showToast === "function") showToast(`Deleted citation: ${display}`, 4500);
    return true;
  } catch (err) {
    if (typeof showToast === "function") showToast(`Delete error: ${err.message}`, 5000);
    return false;
  }
};
(function initDraggableProjectModal() {
  function getViewportCenterOffset() {
    const sb = document.getElementById("right-sidebar");
    const fb = document.getElementById("filter-bar");
    const vw = window.innerWidth;
    const sbRect = sb ? sb.getBoundingClientRect() : null;
    const fbRect = fb ? fb.getBoundingClientRect() : null;
    const occludedRight = (sbRect && sbRect.width > 10 && sbRect.left < vw) ? Math.max(0, vw - sbRect.left) : 0;
    const occludedLeft = 44;
    const occludedTop = (fbRect && fbRect.height > 10 && fbRect.bottom > 0) ? Math.max(0, fbRect.bottom) : 44;
    return {
      x: Math.round((occludedLeft - occludedRight) / 2),
      y: Math.round(occludedTop / 2),
    };
  }

  document.addEventListener("DOMContentLoaded", () => {
    const modalIds = ["project-modal", "export-modal"];
    const stateMap = new Map();

    modalIds.forEach((mId) => {
      const modal = document.getElementById(mId);
      const card = modal?.querySelector(".modal-card");
      const hdr = card?.querySelector(".modal-header");
      if (!modal || !card || !hdr) return;

      hdr.style.cursor = "move";
      hdr.style.userSelect = "none";
      const st = { dragging: false, startX: 0, startY: 0, curX: 0, curY: 0, card };
      stateMap.set(mId, st);

      const applyCenter = () => {
        const off = getViewportCenterOffset();
        st.curX = off.x;
        st.curY = off.y;
        card.style.transform = `translate(${st.curX}px, ${st.curY}px)`;
      };
      if (!modal.classList.contains("hidden")) applyCenter();

      hdr.addEventListener("mousedown", (e) => {
        if (e.target.closest("button, input, select")) return;
        st.dragging = true;
        st.startX = e.clientX - st.curX;
        st.startY = e.clientY - st.curY;
        document.body.style.userSelect = "none";
      });
      window.addEventListener("mousemove", (e) => {
        if (!st.dragging) return;
        st.curX = e.clientX - st.startX;
        st.curY = e.clientY - st.startY;
        card.style.transform = `translate(${st.curX}px, ${st.curY}px)`;
      });
      window.addEventListener("mouseup", () => {
        if (st.dragging) {
          st.dragging = false;
          document.body.style.userSelect = "";
        }
      });
    });

    const origOpenModal = window.openModal;
    if (typeof origOpenModal === "function") {
      window.openModal = function (id) {
        const res = origOpenModal.apply(this, arguments);
        const st = stateMap.get(id);
        if (st) {
          const off = getViewportCenterOffset();
          st.curX = off.x;
          st.curY = off.y;
          st.card.style.transform = `translate(${st.curX}px, ${st.curY}px)`;
        }
        return res;
      };
    }
  });
})();

