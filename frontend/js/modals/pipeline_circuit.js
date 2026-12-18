(function () {
  window._circuitState = { offline_tax: true, online_sync: false, genai_llm: false, llm_audit: false, claim_prov: true };
  window._lastPipelineReceipt = "";
  window._healingSuggestions = [];
  window._discoveredSuggestions = [];

  function hasConfiguredGenAI() {
    const prov = document.getElementById("ont-llm-provider")?.value || "gemini";
    const keyVal = (document.getElementById("ont-llm-key")?.value || "").trim();
    return prov === "ollama" || keyVal.length > 0;
  }

  window.openOntologyModal = function () {
    const cfg = window._savedNlpSettings || {};
    const provEl = document.getElementById("ont-llm-provider");
    const modEl = document.getElementById("ont-llm-model");
    const urlEl = document.getElementById("ont-llm-url");
    const keyEl = document.getElementById("ont-llm-key");
    if (provEl && cfg.llm_provider) provEl.value = cfg.llm_provider;
    if (typeof syncOntProviderFields === "function") syncOntProviderFields();
    if (modEl && cfg.llm_model) modEl.value = cfg.llm_model;
    if (urlEl && cfg.llm_base_url) urlEl.value = cfg.llm_base_url;
    if (keyEl && cfg.llm_api_key) keyEl.value = cfg.llm_api_key;
    renderPipelineCircuit();
    if (typeof openModal === "function") openModal("ontology-modal");
  };
  window.applyPipelinePreset = function (preset) {
    const modeEl = document.getElementById("ont-exec-mode");
    const presEl = document.getElementById("ont-preserve-custom");
    if (modeEl) modeEl.value = preset === "clean_rebuild" ? "rebuild" : "modify";
    if (presEl) presEl.checked = true;
    const map = {
      offline_build: { online_sync: false, offline_tax: true, genai_llm: false, llm_audit: false, claim_prov: true },
      online_sync: { online_sync: true, offline_tax: true, genai_llm: false, llm_audit: false, claim_prov: false },
      genai_deep: { online_sync: false, offline_tax: true, genai_llm: true, llm_audit: hasConfiguredGenAI(), claim_prov: true },
      clean_rebuild: { online_sync: false, offline_tax: true, genai_llm: false, llm_audit: false, claim_prov: false },
    };
    if (map[preset]) window._circuitState = { ...map[preset] };
    renderPipelineCircuit();
  };

  window.toggleCircuitModule = function (key) {
    const st = window._circuitState;
    if (key === "llm_audit" && !st.llm_audit && (!st.genai_llm || !hasConfiguredGenAI())) {
      showToast("Enable GenAI LLM Bridge (and configure an API key or Ollama) before running LLM Audit.", 4500);
      return;
    }
    st[key] = !st[key];
    if (key === "genai_llm" && !st.genai_llm) st.llm_audit = false;
    renderPipelineCircuit();
  };

  window.renderPipelineCircuit = function () {
    const host = document.getElementById("ontology-circuit-host");
    if (!host) return;
    const st = window._circuitState;
    const readyLLM = hasConfiguredGenAI();
    if (!st.genai_llm || !readyLLM) st.llm_audit = false;

    const card = (key, title, desc, badgeOverride = null, disabled = false) => {
      const on = Boolean(st[key]);
      const badge = badgeOverride || (on ? "ON" : "OFF");
      const bCol = badgeOverride === "NO KEY" ? "#b45309" : (on ? "var(--accent)" : "var(--text-muted)");
      return `<div onclick="toggleCircuitModule('${key}')" style="padding:5px 7px;margin-top:4px;background:${on ? "var(--bg-elevated)" : "var(--bg-input)"};border:1.5px solid ${on ? "var(--accent)" : "var(--border-dim)"};opacity:${disabled ? 0.45 : (on ? 1 : 0.72)};cursor:${disabled ? "not-allowed" : "pointer"};display:flex;align-items:center;justify-content:space-between;gap:6px;">
        <div style="min-width:0;"><div style="font-size:10px;font-weight:700;color:var(--text-bright);">${title}</div><div style="font-size:9px;color:var(--text-muted);line-height:1.25;">${desc}</div></div>
        <span style="font-size:8.5px;font-weight:700;color:${bCol};border:1px solid ${bCol};padding:1px 5px;flex-shrink:0;">${badge}</span></div>`;
    };

    const allTags = window.graphState?.all_tags || [];
    const receipt = window._lastPipelineReceipt || `Active Tree: ${allTags.filter((t) => t.startsWith("#Topic:")).length} #Topic · ${allTags.filter((t) => t.startsWith("#Method:")).length} #Method · ${allTags.filter((t) => t.startsWith("#Domain:")).length} #Domain · ${allTags.filter((t) => t.startsWith("#Type:")).length} #Type`;

    host.innerHTML = `<div style="display:grid;gap:6px;margin-bottom:8px;">
      <div style="padding:6px 8px;background:var(--bg-main);border:1px solid var(--border-hard);"><div style="display:flex;justify-content:space-between;"><span style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:var(--accent);">Stage 1 · Hydrate &amp; Heal</span><span class="muted" style="font-size:9px;">Out: Citations · Missing Works · DOI Fixes</span></div>${card("online_sync", "Online API Sync", "Crossref, OpenAlex & S2 hydration + DOI mismatch check")}</div>
      <div style="padding:6px 8px;background:var(--bg-main);border:1px solid var(--border-hard);"><div style="display:flex;justify-content:space-between;"><span style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:var(--accent);">Stage 2 · 4-Axis Classify</span><span class="muted" style="font-size:9px;">Out: #Domain · #Topic · #Method · #Type</span></div>${card("offline_tax", "Offline Taxonomies (Fast)", "Local OpenAlex, MeSH, ACM CCS, APA & OBI/STATO")}${card("genai_llm", "GenAI LLM Bridge", "Deep semantic induction & edge stance classification", st.genai_llm && !readyLLM ? "NO KEY" : null)}${card("llm_audit", "LLM Consistency Audit", "Prunes redundant tags & merges duplicates (needs GenAI)", null, !st.genai_llm || !readyLLM)}</div>
      <div style="padding:6px 8px;background:var(--bg-main);border:1px solid var(--border-hard);"><div style="display:flex;justify-content:space-between;"><span style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:var(--accent);">Stage 3 · Evidence Extract</span><span class="muted" style="font-size:9px;">Out: Claims · Sample Chips · .claims.json</span></div>${card("claim_prov", "Claim & Cohort Catalogue", "Extracts quantitative claims & sample sizes from PDF > Quotes > Abstract")}</div>
    </div><div id="pipeline-receipt-box" style="margin-bottom:8px;padding:6px 8px;background:var(--bg-input);border:1px dashed var(--border-strong);font-size:10px;font-family:var(--font-mono);color:var(--text-bright);line-height:1.35;">${receipt}</div>`;

    const heals = window._healingSuggestions || [];
    if (heals.length > 0) {
      host.innerHTML += `<div style="margin-bottom:8px;padding:7px 8px;background:var(--bg-elevated);border:1.5px solid #b45309;">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#b45309;margin-bottom:4px;">Suggested Metadata Healing Edits (${heals.length})</div>
        ${heals.map((item, idx) => `<div style="border-top:1px dashed var(--border-dim);padding-top:6px;margin-top:6px;font-size:10.5px;">
          <div style="font-weight:700;color:var(--text-bright);">${escapeHtml(item.local_title)}</div>
          <div class="muted">Imported DOI <a href="https://doi.org/${encodeURI(item.imported_doi)}" target="_blank" rel="noopener" style="color:#b45309;text-decoration:underline;cursor:pointer;"><code>${escapeHtml(item.imported_doi)}</code> ↗</a> points to: <i>${escapeHtml(item.doi_resolves_to)}</i></div>
          ${item.suggested_doi
            ? `<div style="color:var(--accent);margin-top:3px;">Suggested DOI: <a href="https://doi.org/${encodeURI(item.suggested_doi)}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;cursor:pointer;"><code>${escapeHtml(item.suggested_doi)}</code> ↗</a> (${escapeHtml(item.suggested_title || "")})</div>`
            : ((item.closest_matches || []).length > 0
                ? `<div style="margin-top:4px;padding:4px 6px;background:var(--bg-main);border:1px solid var(--border-dim);"><div style="font-size:9.5px;font-weight:700;color:var(--text-muted);margin-bottom:3px;">Closest Matches:</div>${item.closest_matches.map((cm, cIdx) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:2px 0;border-top:1px dotted var(--border-dim);font-size:10px;"><div style="min-width:0;"><a href="https://doi.org/${encodeURI(cm.doi)}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;"><code>${escapeHtml(cm.doi)}</code> ↗</a> · <span style="color:var(--text-bright);">${escapeHtml(cm.title)}</span> <span class="muted">(${escapeHtml(cm.year || "n.d.")})</span></div><button type="button" class="btn btn-sm btn-outline" style="padding:0 6px;font-size:9.5px;flex-shrink:0;" onclick="applyClosestMatch(${idx}, ${cIdx})">Use This</button></div>`).join("")}</div>`
                : `<div class="muted" style="margin-top:3px;">No close title matches found online.</div>`)}
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
            ${item.suggested_doi ? `<button type="button" class="btn btn-sm btn-primary" style="padding:1px 7px;font-size:10px;" onclick="applyHealingSuggestion(${idx})">Apply Fix</button>` : ""}
            <button type="button" class="btn btn-sm btn-outline" style="padding:1px 7px;font-size:10px;" onclick="editHealingSourceInSidebar(${idx})">Edit Record</button>
            <button type="button" class="btn btn-sm btn-outline" style="padding:1px 7px;font-size:10px;border-color:#ef4444;color:#ef4444;" onclick="deleteBadHealingSource(${idx})">Delete Citation</button>
            <button type="button" class="btn btn-sm btn-outline" style="padding:1px 7px;font-size:10px;" onclick="dismissHealingSuggestion(${idx})">Dismiss</button>
          </div>
        </div>`).join("")}
      </div>`;
    }
    const suggs = window._discoveredSuggestions || [];
    if (suggs.length > 0) {
      host.innerHTML += `<div style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;padding:6px 8px;background:var(--bg-elevated);border:1px solid var(--accent);"><span style="font-size:11px;font-weight:600;color:var(--text-bright);">Discovered ${suggs.length} frequently cited missing papers</span><button type="button" class="btn btn-sm btn-primary" style="padding:2px 8px;font-size:10.5px;" onclick="if(typeof openSuggestionsModal==='function') openSuggestionsModal(window._discoveredSuggestions);">Review &amp; Add</button></div>`;
    }
  };

  window.applyClosestMatch = async function (idx, cIdx) {
    const item = (window._healingSuggestions || [])[idx];
    const cm = item && (item.closest_matches || [])[cIdx];
    if (!item || !cm) return;
    item.suggested_doi = cm.doi;
    item.suggested_title = cm.title;
    item.suggested_authors = cm.authors;
    item.suggested_year = cm.year;
    await window.applyHealingSuggestion(idx);
  };
  window.applyHealingSuggestion = async function (idx) {
    const item = (window._healingSuggestions || [])[idx];
    if (!item) return;
    const typedDoi = (document.getElementById(`heal-doi-input-${idx}`)?.value || item.suggested_doi || "").trim();
    if (!typedDoi) { showToast("Enter or paste a valid DOI/URL first.", 3500); return; }
    const res = await fetch("/api/curate/heal-doi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source_id: item.source_id,
        new_doi: typedDoi,
        new_title: item.suggested_title,
        new_authors: item.suggested_authors,
        new_year: item.suggested_year,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      window._healingSuggestions.splice(idx, 1);
      if (data.graph) applyGraphState(data.graph, false);
      if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") renderSidebarMetadata(window.activeSelectedNode);
      renderPipelineCircuit();
      showToast(`Applied DOI fix & hydrated metadata: ${typedDoi}`);
    }
  };

  window.editHealingSourceInSidebar = function (idx) {
    const item = (window._healingSuggestions || [])[idx];
    if (!item) return;
    if (typeof closeModal === "function") closeModal("ontology-modal");
    window.activeSelectedNode = item.source_id;
    window.activeInspectedEdgeId = null;
    window.activeInspectedTag = null;
    if (window.network) window.network.selectNodes([item.source_id]);
    if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(item.source_id);
    setTimeout(() => { if (typeof toggleMetadataEditor === "function") toggleMetadataEditor(true); }, 60);
  };
  window.clearBadDoiSuggestion = async function (idx) {
    const item = (window._healingSuggestions || [])[idx];
    if (!item) return;
    const res = await fetch("/api/curate/heal-doi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: item.source_id, clear_doi: true }),
    });
    const data = await res.json();
    if (res.ok) {
      window._healingSuggestions.splice(idx, 1);
      if (data.graph) applyGraphState(data.graph, false);
      if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") renderSidebarMetadata(window.activeSelectedNode);
      renderPipelineCircuit();
      showToast("Cleared mismatched DOI from citation.");
    }
  };

  window.deleteBadHealingSource = async function (idx) {
    const item = (window._healingSuggestions || [])[idx];
    if (!item) return;
    const ok = await deleteSourceRecord(item.source_id, item.local_title);
    if (ok) {
      window._healingSuggestions.splice(idx, 1);
      renderPipelineCircuit();
    }
  };

  window.dismissHealingSuggestion = function (idx) {
    if (window._healingSuggestions) window._healingSuggestions.splice(idx, 1);
    renderPipelineCircuit();
  };

  window.executeUnifiedPipeline = async function () {
    const runBtn = document.getElementById("btn-run-ontology-pipeline");
    const execMode = document.getElementById("ont-exec-mode")?.value || "modify";
    const preserveCustom = Boolean(document.getElementById("ont-preserve-custom")?.checked ?? true);
    const st = window._circuitState;
    if (runBtn) { runBtn.disabled = true; runBtn.textContent = "Running..."; }
    showToast(execMode === "rebuild" ? "Rebuilding auto-tags & running pipeline..." : "Running enrichment pipeline...", 25000);
    try {
      const res = await fetch("/api/pipeline/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          execution_mode: execMode,
          preserve_custom: preserveCustom,
          offline_tax: Boolean(st.offline_tax),
          online_sync: Boolean(st.online_sync),
          genai_llm: Boolean(st.genai_llm),
          llm_audit: Boolean(st.llm_audit),
          claim_prov: Boolean(st.claim_prov),
          min_cluster_size: Number(document.getElementById("ont-min-cluster-size")?.value || 0),
          llm_base_url: document.getElementById("ont-llm-url")?.value || "",
          llm_model: document.getElementById("ont-llm-model")?.value || "",
          llm_api_key: document.getElementById("ont-llm-key")?.value || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Pipeline execution failed");
      window._lastPipelineReceipt = data.receipt || "Pipeline complete.";
      window._healingSuggestions = data.healing_suggestions || [];
      window._discoveredSuggestions = data.suggestions || [];
      if (data.graph) applyGraphState(data.graph, false);
      if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") renderSidebarMetadata(window.activeSelectedNode);
      renderPipelineCircuit();
      showToast(window._lastPipelineReceipt, 6000);
    } catch (err) {
      window._lastPipelineReceipt = `[ERROR] ${err.message}`;
      renderPipelineCircuit();
      showToast(`Pipeline error: ${err.message}`, 6000);
    } finally {
      if (runBtn) { runBtn.disabled = false; runBtn.textContent = "Run"; }
    }
  };

  window.togglePurgePopover = function (e) {
    if (e) e.stopPropagation();
    const pop = document.getElementById("ont-purge-popover");
    if (pop) pop.classList.toggle("hidden");
  };

  document.addEventListener("click", () => {
    const pop = document.getElementById("ont-purge-popover");
    if (pop && !pop.classList.contains("hidden")) pop.classList.add("hidden");
  });

  window.executePipelinePurge = async function () {
    const wipeAuto = Boolean(document.getElementById("purge-chk-auto")?.checked);
    const wipeCustom = Boolean(document.getElementById("purge-chk-custom")?.checked);
    const wipeCits = Boolean(document.getElementById("purge-chk-citations")?.checked);
    const wipeGenai = Boolean(document.getElementById("purge-chk-genai")?.checked);
    const wipeClaims = Boolean(document.getElementById("purge-chk-claims")?.checked);
    if (!wipeAuto && !wipeCustom && !wipeCits && !wipeGenai && !wipeClaims) {
      showToast("Check at least one layer to clear.", 3500);
      return;
    }
    try {
      const res = await fetch("/api/pipeline/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wipe_auto_tags: wipeAuto,
          wipe_custom_tags: wipeCustom,
          wipe_citations: wipeCits,
          wipe_genai: wipeGenai,
          wipe_claims: wipeClaims,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Purge failed");
      const pop = document.getElementById("ont-purge-popover");
      if (pop) pop.classList.add("hidden");
      window._lastPipelineReceipt = `[PURGED] ${data.receipt}`;
      if (data.graph) applyGraphState(data.graph, false);
      if (window.activeSelectedNode && typeof renderSidebarMetadata === "function") renderSidebarMetadata(window.activeSelectedNode);
      renderPipelineCircuit();
      showToast(window._lastPipelineReceipt, 5500);
    } catch (err) {
      showToast(`Purge error: ${err.message}`, 6000);
    }
  };
})();

















