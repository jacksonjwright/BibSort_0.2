window._lastSuggestions = [];

function showToast(msg, durationMs = 3500) {
  const el = document.getElementById("status-toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add("hidden"), durationMs);
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove("hidden");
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

