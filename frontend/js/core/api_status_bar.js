(function () {
  const STORE_KEY = "bibsort_provider_keys_v1";
  function loadKeyMap() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || "{}"); } catch (_) { return {}; }
  }
  function saveKeyMap(map) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(map)); } catch (_) {}
  }

  window._bibsortApiState = { connected: false, provider: "gemini", model: "gemini-3.5-flash-lite", baseUrl: "https://" + "googleapis.com", key: "" };

  window._bibsortScholarlyApiState = { enabled: true, autoFetchPdf: true, mailto: "" };

  function updateScholarlyApiUi() {
    const btn = document.getElementById("left-rail-btn-scholarly-api");
    const st = window._bibsortScholarlyApiState;
    if (btn) {
      btn.style.color = st.enabled ? "var(--accent)" : "var(--text-muted)";
      btn.title = st.enabled
        ? "Scholarly APIs: Online (OpenAlex · Crossref · S2)"
        : "Scholarly APIs: Offline / Air-Gapped";
    }
    const togBtn = document.getElementById("scholarly-api-toggle-btn");
    if (togBtn) {
      togBtn.textContent = st.enabled ? "Disconnect APIs (Go Offline)" : "Connect Scholarly APIs";
      togBtn.style.borderColor = st.enabled ? "#ef4444" : "var(--accent)";
      togBtn.style.color = st.enabled ? "#ef4444" : "var(--accent)";
    }
    const enrBtn = document.getElementById("inspector-enrich-source-btn");
    if (enrBtn) { enrBtn.style.opacity = st.enabled ? "1" : "0.42"; enrBtn.title = st.enabled ? "Enrich DOI, abstract, citations & fetch OA PDF" : "Scholarly APIs offline — click to open API Connector"; }
    const surfBtn = document.getElementById("inspector-surf-source-btn");
    if (surfBtn) { surfBtn.style.opacity = st.enabled ? "1" : "0.42"; surfBtn.title = st.enabled ? "Surf bibliography into a new layer" : "Scholarly APIs offline — click to open API Connector"; }
    const statusLbl = document.getElementById("scholarly-api-status-lbl");
    if (statusLbl) {
      statusLbl.innerHTML = st.enabled
        ? '<span style="color:var(--accent);">●</span> <b>Online</b> — Enrichment, Retractions &amp; OA PDFs active'
        : '<span class="muted">○ Offline — Using local library &amp; PDFs only</span>';
    }
  }

  window.toggleScholarlyApiPopover = function (forceOpen = null) {
    const pop = document.getElementById("scholarly-api-popover");
    if (!pop) return;
    if (forceOpen === true) pop.classList.remove("hidden");
    else if (forceOpen === false) pop.classList.add("hidden");
    else pop.classList.toggle("hidden");
  };

  window.saveScholarlyApiSettings = async function (toggleEnabled = null) {
    const st = window._bibsortScholarlyApiState;
    const nextEnabled = toggleEnabled !== null ? Boolean(toggleEnabled) : st.enabled;
    const autoPdf = Boolean(document.getElementById("scholarly-api-auto-pdf")?.checked ?? st.autoFetchPdf);
    const mailto = (document.getElementById("scholarly-api-mailto")?.value ?? st.mailto ?? "").trim();

    window._bibsortScholarlyApiState = { enabled: nextEnabled, autoFetchPdf: autoPdf, mailto };
    updateScholarlyApiUi();

    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        settings: {
          scholarly_api_enabled: nextEnabled,
          auto_fetch_oa_pdfs: autoPdf,
          contact_email: mailto || "bibsort-user@example.com",
          rebuild: false,
        },
      }),
    }).catch(() => {});

    if (typeof showToast === "function") {
      showToast(nextEnabled ? "Scholarly APIs connected (OpenAlex, Crossref, S2)." : "Scholarly APIs paused (Air-Gapped mode).", 3500);
    }
  };

  function updatePillUi() {
    const railAi = document.getElementById("left-rail-btn-ai");
    const ontStatus = document.getElementById("ont-ai-sync-label");
    const discBtn = document.getElementById("topbar-api-disconnect-btn");
    const st = window._bibsortApiState;
    if (railAi) {
      railAi.style.color = st.connected ? "var(--accent)" : "var(--text-muted)";
      railAi.style.background = "transparent";
      railAi.title = st.connected ? ("AI Connected: " + st.model + " (Click to configure)") : "AI Offline (Click to add key)";
    }
    if (ontStatus) {
      ontStatus.innerHTML = st.connected
        ? '<span style="color:var(--accent);">●</span> Connected: <b>' + escapeHtml(st.model) + '</b>'
        : '<span class="muted">○ Offline (No AI provider active)</span>';
    }
    if (discBtn) discBtn.style.display = st.connected ? "block" : "none";
    const synthBtn = document.getElementById("btn-disc-synthesize");
    if (synthBtn) {
      synthBtn.style.opacity = st.connected ? "1" : "0.42";
      synthBtn.title = st.connected ? ("Synthesize with " + st.model) : "AI Offline — click to connect an AI model";
    }
  }

  window.toggleTopbarApiPopover = function (forceOpen = null) {
    const pop = document.getElementById("topbar-api-popover");
    if (!pop) return;
    if (forceOpen === true) pop.classList.remove("hidden");
    else if (forceOpen === false) pop.classList.add("hidden");
    else pop.classList.toggle("hidden");
  };

  window.onTopbarProviderChange = function () {
    const prov = document.getElementById("topbar-api-provider")?.value || "gemini";
    const customBox = document.getElementById("topbar-custom-agent-fields");
    const keyInp = document.getElementById("topbar-api-key");
    const map = loadKeyMap();
    if (customBox) customBox.classList.toggle("hidden", prov !== "custom");
    if (keyInp) {
      keyInp.placeholder = prov === "ollama" ? "No key needed for Ollama" : "Paste API key...";
      keyInp.value = map[prov] || "";
    }
  };

  window.syncApiKeyEverywhere = async function ({ apiKey, provider, model, baseUrl, persist = true } = {}) {
    const prov = provider || document.getElementById("topbar-api-provider")?.value || "gemini";
    const map = loadKeyMap();
    const k = (apiKey !== undefined ? apiKey : (document.getElementById("topbar-api-key")?.value ?? map[prov] ?? "")).trim();
    if (k) { map[prov] = k; saveKeyMap(map); }

    let url = baseUrl || (prov === "openai" ? "https://api." + "openai.com" : (prov === "ollama" ? "http://localhost:11434" : (prov === "custom" ? (document.getElementById("topbar-custom-url")?.value || "").trim() : "https://" + "googleapis.com")));
    let mdl = model || (prov === "openai" ? "gpt-4o-mini" : (prov === "ollama" ? "llama3.2" : (prov === "custom" ? (document.getElementById("topbar-custom-model")?.value || "").trim() : "gemini-3.5-flash-lite")));

    const ontKey = document.getElementById("ont-llm-key");
    const ontUrl = document.getElementById("ont-llm-url");
    const ontPreset = document.getElementById("ont-llm-preset");
    const ontModel = document.getElementById("ont-llm-model");
    if (ontKey) ontKey.value = k;
    if (ontUrl) ontUrl.value = url;
    if (ontPreset) ontPreset.value = (prov === "custom" ? "openai" : prov);
    if (ontModel) {
      if (![...ontModel.options].some((o) => o.value === mdl)) {
        const opt = document.createElement("option"); opt.value = mdl; opt.textContent = mdl; ontModel.appendChild(opt);
      }
      ontModel.value = mdl;
    }

    const isConnected = Boolean(k || prov === "ollama" || (prov === "custom" && url));
    window._bibsortApiState = { connected: isConnected, provider: prov, model: mdl, baseUrl: url, key: k };
    updatePillUi();
    if (typeof renderPipelineCircuit === "function") renderPipelineCircuit();

    if (persist) {
      await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { nlp_provider: isConnected ? "llm_bridge" : "local_lite", llm_api_key: k, llm_base_url: url, llm_model: mdl, llm_keys_by_provider: map, rebuild: false } }),
      }).catch(() => {});
    }
  };

  window.disconnectAiProvider = async function () {
    window._bibsortApiState = Object.assign({}, window._bibsortApiState, { connected: false });
    const ontKey = document.getElementById("ont-llm-key");
    if (ontKey) ontKey.value = "";
    updatePillUi();
    if (typeof renderPipelineCircuit === "function") renderPipelineCircuit();
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: { nlp_provider: "local_lite", rebuild: false } }),
    }).catch(() => {});
    window.toggleTopbarApiPopover(false);
    if (typeof showToast === "function") showToast("AI paused (key saved per provider).", 3000);
  };

  function initTopbarApiIndicator() {
    const rightGroup = document.getElementById("history-right-group");
    if (!rightGroup || document.getElementById("topbar-api-pill")) return;
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:relative;display:inline-flex;align-items:center;margin-right:8px;";
    wrap.innerHTML = '' +
      '<div id="topbar-api-popover" class="hidden" onclick="event.stopPropagation()" style="position:fixed;top:114px;left:46px;z-index:1350;width:285px;background:var(--bg-panel);border:1px solid var(--border-hard);border-radius:4px;box-shadow:0 8px 24px rgba(0,0,0,0.45);padding:10px;font-size:11px;">' +
        '<div style="font-weight:700;margin-bottom:6px;">GenAI Provider &amp; Agents</div>' +
        '<select id="topbar-api-provider" onchange="onTopbarProviderChange()" style="width:100%;margin-bottom:6px;font-size:11px;">' +
          '<option value="gemini">Google Gemini (Flash-Lite)</option>' +
          '<option value="openai">OpenAI (GPT-4o-mini)</option>' +
          '<option value="ollama">Local Ollama (Offline)</option>' +
          '<option value="custom">+ Add Custom Agent / Endpoint</option>' +
        '</select>' +
        '<div id="topbar-custom-agent-fields" class="hidden" style="margin-bottom:6px;padding:6px;background:var(--bg-elevated);border:1px solid var(--border-dim);border-radius:3px;">' +
          '<input type="text" id="topbar-custom-url" name="bibsort_custom_base_url" autocomplete="off" placeholder="Base URL (e.g. http://localhost:1234)" style="width:100%;box-sizing:border-box;margin-bottom:5px;font-size:10.5px;" />' +
          '<input type="text" id="topbar-custom-model" name="bibsort_custom_model_id" autocomplete="off" placeholder="Model ID (e.g. llama-3-8b)" style="width:100%;box-sizing:border-box;font-size:10.5px;" />' +
        '</div>' +
        '<input type="password" id="topbar-api-key" placeholder="Paste API key..." style="width:100%;box-sizing:border-box;margin-bottom:6px;font-size:11px;" />' +
        '<label class="check-row" title="Batches draft checks into 1 request and retries transient 429/503 overload errors with exponential backoff" style="margin:0 0 8px 0;font-size:10.5px;display:flex;align-items:center;gap:6px;cursor:pointer;">' +
          '<input type="checkbox" id="topbar-rate-limit-guard" checked onchange="localStorage.setItem(\'bibsort_rate_limit_guard\', this.checked ? \'1\' : \'0\')" style="width:13px;height:13px;margin:0;" />' +
          '<span>Rate-Limit Guard (Batch + Auto-Retry)</span>' +
        '</label>' +
        '<div style="display:flex;gap:6px;">' +
          '<button type="button" id="topbar-api-save-btn" class="btn btn-primary btn-sm" style="flex:1;">Save &amp; Connect</button>' +
          '<button type="button" id="topbar-api-disconnect-btn" class="btn btn-outline btn-sm" onclick="disconnectAiProvider()" style="display:none;border-color:#ef4444;color:#ef4444;">Disconnect</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);

    
    const apiPop = document.createElement("div");
    apiPop.id = "scholarly-api-popover";
    apiPop.className = "hidden";
    apiPop.onclick = (e) => e.stopPropagation();
    apiPop.style.cssText = "position:fixed;top:148px;left:46px;z-index:1350;width:285px;background:var(--bg-panel);border:1px solid var(--border-hard);border-radius:4px;box-shadow:0 8px 24px rgba(0,0,0,0.45);padding:10px;font-size:11px;";
    apiPop.innerHTML =
      '<div style="font-weight:700;margin-bottom:4px;">Scholarly Data &amp; OA PDF Connector</div>' +
      '<div id="scholarly-api-status-lbl" style="font-size:10.5px;margin-bottom:8px;"></div>' +
      '<label class="check-row" style="margin:0 0 8px 0;font-size:11px;"><input type="checkbox" id="scholarly-api-auto-pdf" checked onchange="saveScholarlyApiSettings()" /> <span>Auto-download free Open-Access PDFs on Enrich</span></label>' +
      '<label class="field-label" style="font-size:10px;">Polite Pool Email (OpenAlex / Crossref)</label>' +
      '<input type="email" id="scholarly-api-mailto" placeholder="researcher@university.edu" style="width:100%;box-sizing:border-box;margin-bottom:8px;font-size:11px;" onchange="saveScholarlyApiSettings()" />' +
      '<div style="display:flex;gap:6px;">' +
        '<button type="button" id="scholarly-api-toggle-btn" class="btn btn-outline btn-sm" style="flex:1;" onclick="saveScholarlyApiSettings(!window._bibsortScholarlyApiState.enabled)"></button>' +
      '</div>';
    document.body.appendChild(apiPop);
    updateScholarlyApiUi();
    document.addEventListener("click", () => { window.toggleTopbarApiPopover(false); window.toggleScholarlyApiPopover(false); });
    document.getElementById("topbar-api-save-btn").onclick = async () => {
      await window.syncApiKeyEverywhere({ persist: true });
      window.toggleTopbarApiPopover(false);
      if (typeof showToast === "function") showToast(window._bibsortApiState.connected ? "AI provider connected!" : "Switched to Offline Mode.", 3000);
    };
    setTimeout(() => {
      const map = loadKeyMap();
      const k = document.getElementById("ont-llm-key")?.value || map["gemini"] || "";
      const rlChk = document.getElementById("topbar-rate-limit-guard");
      if (rlChk) rlChk.checked = localStorage.getItem("bibsort_rate_limit_guard") !== "0";
      if (k) {
        const topInp = document.getElementById("topbar-api-key");
        if (topInp) topInp.value = k;
        window.syncApiKeyEverywhere({ apiKey: k, persist: false });
      }
    }, 600);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initTopbarApiIndicator);
  else initTopbarApiIndicator();
})();











  window.addEventListener("load", () => {
    if (typeof window.applyGraphState === "function" && !window.applyGraphState._projectAiSyncWrapped) {
      const origApply = window.applyGraphState;
      window.applyGraphState = function (...args) {
        const res = origApply.apply(this, args);
        if (window._bibsortApiState?.connected && window._bibsortApiState?.apiKey && typeof window.syncApiKeyEverywhere === "function") {
          window.syncApiKeyEverywhere({ persist: true });
        }
        return res;
      };
      window.applyGraphState._projectAiSyncWrapped = true;
    }
  });
