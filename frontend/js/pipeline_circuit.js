(function () {
  const MODULES = [
    { key: "preserve_custom", title: "CUSTOM TAGS", sub: "Preserve Manual Tags", yPct: 9 },
    { key: "offline_tax", title: "OFFLINE TAXONOMY", sub: "OpenAlex Subfields + MeSH", yPct: 25.4 },
    { key: "online_sync", title: "ONLINE API SYNC", sub: "Crossref / OA / S2 APIs", yPct: 41.8 },
    { key: "genai_llm", title: "GENAI LLM BRIDGE", sub: "Gemini / OpenAI / Ollama", yPct: 58.2 },
    { key: "llm_audit", title: "LLM AUDIT PASS", sub: "Prune & Merge (Needs GenAI)", yPct: 74.6 },
    { key: "claim_prov", title: "CLAIM CATALOGUE", sub: "Extract Claims & Workflow DAG", yPct: 91 },
  ];
  window._circuitState = { preserve_custom: true, offline_tax: true, online_sync: false, genai_llm: false, llm_audit: false, claim_prov: false };

  window.openOntologyModal = function () {
    const s = window.graphState?.settings || {};
    const key = (s.llm_api_key || "").trim();
    const url = s.llm_base_url || "https://googleapis.com";
    let preset = url.includes("openai.com") ? "openai" : (url.includes("localhost") ? "ollama" : "gemini");
    if (document.getElementById("ont-llm-preset")) document.getElementById("ont-llm-preset").value = preset;
    if (document.getElementById("ont-llm-url")) document.getElementById("ont-llm-url").value = url;
    if (document.getElementById("ont-llm-key")) document.getElementById("ont-llm-key").value = key;
    if (document.getElementById("ont-min-cluster-size")) document.getElementById("ont-min-cluster-size").value = s.min_cluster_size ?? 0;
    populateOntologyModels(preset, s.llm_model || "");
    renderPipelineCircuit();
    openModal("ontology-modal");
  };

  window.populateOntologyModels = function (presetKey, selectedModel = "") {
    const sel = document.getElementById("ont-llm-model");
    if (!sel || typeof LLM_PRESETS === "undefined") return;
    const preset = LLM_PRESETS[presetKey] || LLM_PRESETS.gemini;
    sel.innerHTML = preset.models.map((m) => `<option value="${m.value}">${m.label}</option>`).join("");
    if (selectedModel && preset.models.some((m) => m.value === selectedModel)) sel.value = selectedModel;
  };

  window.onOntologyPresetChange = function () {
    const presetKey = document.getElementById("ont-llm-preset")?.value || "gemini";
    const preset = (typeof LLM_PRESETS !== "undefined" && LLM_PRESETS[presetKey]) || { baseUrl: "https://googleapis.com", placeholderKey: "Paste API key..." };
    document.getElementById("ont-llm-url").value = preset.baseUrl;
    populateOntologyModels(presetKey);
    const keyRow = document.getElementById("ont-key-row");
    const keyInput = document.getElementById("ont-llm-key");
    keyInput.placeholder = preset.placeholderKey;
    if (presetKey === "ollama") { keyInput.value = "ollama"; if (keyRow) keyRow.classList.add("hidden"); }
    else { if (keyRow) keyRow.classList.remove("hidden"); if (keyInput.value === "ollama") keyInput.value = ""; }
    renderPipelineCircuit();
  };

  window.toggleCircuitModule = function (key) {
    window._circuitState[key] = !window._circuitState[key];
    if (key === "genai_llm" && !window._circuitState.genai_llm) window._circuitState.llm_audit = false;
    if (key === "llm_audit" && window._circuitState.llm_audit) window._circuitState.genai_llm = true;
    renderPipelineCircuit();
  };

  window.renderPipelineCircuit = function () {
    const host = document.getElementById("ontology-circuit-host");
    if (!host) return;
    const st = window._circuitState;
    const keyVal = (document.getElementById("ont-llm-key")?.value || "").trim();
    const preset = document.getElementById("ont-llm-preset")?.value || "gemini";
    const hasKey = preset === "ollama" || keyVal.length > 0;
    const anyOn = st.preserve_custom || st.offline_tax || st.online_sync || st.genai_llm || st.llm_audit || st.claim_prov;
    const execMode = document.getElementById("ont-exec-mode")?.value || "rebuild";

    const traces = MODULES.map((m) => {
      const on = Boolean(st[m.key]);
      const d = `M 44 ${m.yPct} L 53 ${m.yPct} L 58 50 L 63 50`;
      return `<path d="${d}" vector-effect="non-scaling-stroke" fill="none" stroke="${on ? "var(--accent)" : "var(--border-strong)"}" stroke-width="${on ? 2 : 1.1}" stroke-dasharray="${on ? "none" : "3 3"}" opacity="${on ? 1 : 0.3}" />`
        + (on ? `<circle r="1.4" fill="var(--accent)"><animateMotion dur="1.7s" repeatCount="3" path="${d}" /></circle>` : "");
    }).join("");

    const outTrace = `<path d="M 81 50 L 85 50" vector-effect="non-scaling-stroke" fill="none" stroke="${anyOn ? "var(--accent)" : "var(--border-strong)"}" stroke-width="2.2" opacity="${anyOn ? 1 : 0.3}" />`
      + (anyOn ? `<circle r="1.4" fill="var(--accent)"><animateMotion dur="1.1s" repeatCount="3" path="M 81 50 L 85 50" /></circle>` : "");

    const chips = MODULES.map((m) => {
      const on = Boolean(st[m.key]);
      const warn = m.key === "genai_llm" && on && !hasKey;
      const bCol = warn ? "#eab308" : (on ? "var(--accent)" : "var(--text-muted)");
      return `<div onclick="toggleCircuitModule('${m.key}')" style="position:absolute;left:2%;top:calc(${m.yPct}% - 13px);width:42%;height:26px;padding:3px 6px;background:${on ? "var(--bg-elevated)" : "var(--bg-input)"};border:1.5px solid ${on ? "var(--accent)" : "var(--border-dim)"};opacity:${on ? 1 : 0.5};cursor:pointer;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;">
        <div style="min-width:0;padding-right:4px;"><div style="font-size:9px;font-weight:700;color:var(--text-bright);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.title}</div><div style="font-size:8px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.sub}</div></div>
        <span style="font-size:8px;font-weight:700;color:${bCol};border:1px solid ${bCol};padding:1px 3px;flex-shrink:0;">${warn ? "NO KEY" : (on ? "ON" : "OFF")}</span></div>`;
    }).join("");

    const busLabel = !anyOn && execMode === "rebuild" ? "CLEAR AUTO" : (execMode === "rebuild" ? "WIPE & BUILD" : "ENRICH TREE");
    const busSub = !anyOn && execMode === "rebuild" ? "Purge Auto-Tags" : "4-Axis Roll-Up";
    const allTags = window.graphState?.all_tags || [];
    const receipt = window._lastPipelineReceipt || `Current tree: ${allTags.filter((t) => t.startsWith("#Topic:")).length} #Topic | ${allTags.filter((t) => t.startsWith("#Method:")).length} #Method | ${allTags.filter((t) => t.startsWith("#Domain:")).length} #Domain | ${allTags.filter((t) => t.startsWith("#Type:")).length} #Type`;

    host.innerHTML = `<div style="position:relative;width:100%;height:264px;background:var(--bg-main);border:1.5px solid var(--border-hard);overflow:hidden;">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;">${traces}${outTrace}</svg>${chips}
      <div style="position:absolute;left:63%;top:31%;width:18%;height:38%;background:var(--bg-panel);border:1.5px solid ${anyOn ? "var(--accent)" : "#ef4444"};padding:4px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;text-align:center;">
        <div style="font-size:8px;font-weight:700;color:var(--text-bright);line-height:1.15;">${busLabel}</div><div style="font-size:7.5px;color:var(--text-muted);margin-top:2px;line-height:1.15;">${busSub}</div></div>
      <div style="position:absolute;left:85%;top:24%;width:13.5%;height:52%;background:var(--bg-elevated);border:1.5px solid var(--border-hard);padding:4px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-around;font-size:8.5px;font-family:var(--font-mono);color:var(--text-bright);">
        <div>#Type</div><div>#Domain</div><div>#Method</div><div style="color:var(--accent);font-weight:700;">#Topic</div></div></div>
      <div id="pipeline-receipt-box" style="margin-top:6px;margin-bottom:8px;padding:6px 8px;background:var(--bg-input);border:1px dashed var(--border-strong);font-size:10px;font-family:var(--font-mono);color:var(--text-bright);line-height:1.35;">${receipt}</div>`;
  };

  window.executeUnifiedPipeline = async function () {
    const runBtn = document.getElementById("btn-run-ontology-pipeline");
    const execMode = document.getElementById("ont-exec-mode")?.value || "rebuild";
    const st = window._circuitState;
    if (runBtn) { runBtn.disabled = true; runBtn.textContent = "Running..."; }
    showToast(execMode === "rebuild" ? "Wiping auto-tags & running ontology pipeline..." : "Enriching existing ontology tree...", 25000);
    try {
      const res = await fetch("/api/pipeline/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          execution_mode: execMode, preserve_custom: Boolean(st.preserve_custom), offline_tax: Boolean(st.offline_tax), online_sync: Boolean(st.online_sync),
          genai_llm: Boolean(st.genai_llm), llm_audit: Boolean(st.llm_audit), claim_prov: Boolean(st.claim_prov),
          min_cluster_size: Number(document.getElementById("ont-min-cluster-size")?.value || 0),
          llm_base_url: document.getElementById("ont-llm-url")?.value || "",
          llm_model: document.getElementById("ont-llm-model")?.value || "",
          llm_api_key: document.getElementById("ont-llm-key")?.value || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Pipeline execution failed");
      window._lastPipelineReceipt = data.receipt || "Pipeline complete.";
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
  window.togglePurgePopover = function (ev) {
    if (ev) ev.stopPropagation();
    const pop = document.getElementById("ont-purge-popover");
    if (pop) pop.classList.toggle("hidden");
  };

  window.togglePurgePopover = function (ev) {
    if (ev) ev.stopPropagation();
    const pop = document.getElementById("ont-purge-popover");
    if (pop) pop.classList.toggle("hidden");
  };

  window.executePipelinePurge = async function () {
    const wipeAuto = Boolean(document.getElementById("purge-chk-auto")?.checked);
    const wipeCustom = Boolean(document.getElementById("purge-chk-custom")?.checked);
    const wipeCits = Boolean(document.getElementById("purge-chk-citations")?.checked);
    const wipeGenai = Boolean(document.getElementById("purge-chk-genai")?.checked);
    const wipeClaims = Boolean(document.getElementById("purge-chk-claims")?.checked);

    const picked = [];
    if (wipeAuto) picked.push("Auto-Generated Tags");
    if (wipeCustom) picked.push("Custom/Manual Tags");
    if (wipeCits) picked.push("Online Citations & Counts");
    if (wipeGenai) picked.push("GenAI Summaries & Auto-Stances");
    if (wipeClaims) picked.push("Claims & Workflows (Strata)");

    if (picked.length === 0) {
      showToast("Check at least one layer to clear.", 3000);
      return;
    }
    if (!confirm(`Clear checked layers:\n• ${picked.join("\n• ")}\n\nUnchecked layers will be preserved.`)) return;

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








