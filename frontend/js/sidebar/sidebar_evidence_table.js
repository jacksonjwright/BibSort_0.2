(function () {
  const COLS = [
    { key: "study_design", label: "Trial / Design", width: "120px" },
    { key: "sample_population", label: "Sample (N)", width: "105px" },
    { key: "intervention", label: "Intervention", width: "105px" },
    { key: "comparator", label: "Comparison", width: "95px" },
    { key: "follow_up", label: "Follow-up", width: "80px" },
    { key: "primary_outcome", label: "Primary Outcome", width: "130px" },
    { key: "key_metric", label: "Key Effect", width: "150px" },
    { key: "supporting_quote", label: "Verdict Quote", width: "180px" },
  ];

  window._inspEvidenceRows = [];

  window.renderInspectorEvidenceSection = async function (nodeId, data) {
    const host = document.getElementById("inspector-evidence-table-host");
    if (!host) return;
    const hasGate = (data.tags || []).includes("#Meta:Empirical_Evidence");

    if (!hasGate) {
      host.innerHTML =
        '<div style="margin-top:14px;padding-top:10px;border-top:1px dashed var(--border-dim);display:flex;justify-content:space-between;align-items:center;">' +
          '<span class="muted" style="font-size:10.5px;">Empirical evidence table locked</span>' +
          '<button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 7px;" onclick="toggleEmpiricalEvidenceGate(\'' + escapeHtml(nodeId) + '\', true)">+ Enable Evidence Table</button>' +
        '</div>';
      return;
    }

    host.innerHTML = '<div class="muted" style="font-size:11px;margin-top:12px;">Loading structured evidence table...</div>';
    try {
      const res = await fetch("/api/sources/" + encodeURIComponent(nodeId) + "/claims");
      const json = await res.json();
      if (Array.isArray(json.evidence_rows) && json.evidence_rows.length) {
        window._inspEvidenceRows = json.evidence_rows;
      } else {
        const _k = (document.getElementById("topbar-api-key")?.value || document.getElementById("ont-llm-key")?.value || window._bibsortApiState?.apiKey || "").trim(); const _u = (document.getElementById("topbar-api-url")?.value || document.getElementById("ont-llm-url")?.value || window._bibsortApiState?.baseUrl || "").trim(); const _m = (document.getElementById("topbar-api-model")?.value || document.getElementById("ont-llm-model")?.value || window._bibsortApiState?.model || "").trim(); const mRes = await fetch("/api/discover/evidence-table", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_ids: [nodeId], llm_api_key: _k, llm_base_url: _u, llm_model: _m }) });
        const mJson = await mRes.json();
        const extracted = (mJson.rows || [])[0]?.evidence;
        window._inspEvidenceRows = extracted && Object.values(extracted).some(Boolean) ? [extracted] : [{ study_design: "", sample_population: "", intervention: "", comparator: "", follow_up: "", primary_outcome: "", key_metric: "", supporting_quote: "" }];
      }
    } catch (_) {
      window._inspEvidenceRows = [{ study_design: "", sample_population: "", intervention: "", comparator: "", follow_up: "", primary_outcome: "", key_metric: "", supporting_quote: "" }];
    }
    paintInspectorEvidenceTable(nodeId);
  };

  function paintInspectorEvidenceTable(nodeId) {
    const host = document.getElementById("inspector-evidence-table-host");
    if (!host) return;
    const headHtml = COLS.map((c) => '<th style="text-align:left;padding:4px 5px;border-bottom:1px solid var(--border-hard);font-size:9.5px;color:var(--text-muted);white-space:nowrap;">' + c.label + '</th>').join("") + '<th style="width:22px;border-bottom:1px solid var(--border-hard);"></th>';

    const bodyHtml = window._inspEvidenceRows.map((row, rIdx) => {
      const tds = COLS.map((c) => {
        const val = row[c.key] || "";
        return '<td style="padding:2px 3px;border-bottom:1px solid var(--border-dim);vertical-align:top;">' +
          '<input type="text" data-ridx="' + rIdx + '" data-ev-key="' + c.key + '" value="' + escapeHtml(val) + '" style="width:' + c.width + ';font-size:10.5px;padding:2px 4px;" />' +
        '</td>';
      }).join("");
      return '<tr>' + tds + '<td style="padding:2px;border-bottom:1px solid var(--border-dim);text-align:center;"><button type="button" class="btn btn-sm btn-outline" style="padding:0 4px;font-size:10px;color:#f87171;" title="Delete row" onclick="removeInspectorEvidenceRow(\'' + escapeHtml(nodeId) + '\', ' + rIdx + ')">&times;</button></td></tr>';
    }).join("");

    host.innerHTML =
      '<div style="margin-top:16px;padding-top:12px;border-top:1px dashed var(--border-dim);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:4px;margin-bottom:6px;flex-wrap:wrap;">' +
          '<span class="meta-label" style="margin:0;">Structured Evidence Table (' + window._inspEvidenceRows.length + ' rows)</span>' +
          '<div style="display:flex;gap:4px;">' +
            '<button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 6px;" onclick="addInspectorEvidenceRow(\'' + escapeHtml(nodeId) + '\')">+ Row</button>' +
            '<button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 6px;" onclick="autoExtractSourceEvidence(\'' + escapeHtml(nodeId) + '\', this)">Auto-Extract</button>' +
            '<button type="button" class="btn btn-sm btn-primary" style="font-size:10px;padding:1px 7px;" onclick="saveSourceEvidenceTable(\'' + escapeHtml(nodeId) + '\', this)">Save</button>' +
          '</div>' +
        '</div>' +
        '<div style="overflow-x:auto;border:1px solid var(--border-dim);border-radius:4px;background:var(--bg-elevated);">' +
          '<table style="border-collapse:collapse;"><thead><tr>' + headHtml + '</tr></thead><tbody>' + bodyHtml + '</tbody></table>' +
        '</div>' +
      '</div>';
  }

  function syncDomToEvidenceRows() {
    const host = document.getElementById("inspector-evidence-table-host");
    if (!host) return;
    host.querySelectorAll("[data-ev-key]").forEach((el) => {
      const rIdx = parseInt(el.getAttribute("data-ridx"), 10);
      const key = el.getAttribute("data-ev-key");
      if (window._inspEvidenceRows[rIdx]) window._inspEvidenceRows[rIdx][key] = (el.value || "").trim();
    });
  }

  window.addInspectorEvidenceRow = function (nodeId) {
    syncDomToEvidenceRows();
    window._inspEvidenceRows.push({ study_design: "", sample_population: "", intervention: "", comparator: "", follow_up: "", primary_outcome: "", key_metric: "", supporting_quote: "" });
    paintInspectorEvidenceTable(nodeId);
  };

  window.removeInspectorEvidenceRow = function (nodeId, rIdx) {
    syncDomToEvidenceRows();
    window._inspEvidenceRows.splice(rIdx, 1);
    if (!window._inspEvidenceRows.length) window._inspEvidenceRows.push({ study_design: "", sample_population: "", intervention: "", comparator: "", follow_up: "", primary_outcome: "", key_metric: "", supporting_quote: "" });
    paintInspectorEvidenceTable(nodeId);
  };

  window.toggleEmpiricalEvidenceGate = async function (sourceId, enabled) {
    const res = await fetch("/api/sources/evidence/toggle-gate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: sourceId, enabled: Boolean(enabled) }) });
    const data = await res.json();
    if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
    if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(sourceId);
  };

  window.autoExtractSourceEvidence = async function (sourceId, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Extracting..."; }
    try {
      const res = await fetch("/api/sources/evidence/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: sourceId, enabled: true }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Extraction failed");
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(sourceId);
      if (typeof showToast === "function") showToast("Extracted study rows!", 0, { persistent: true, sourceId: sourceId, tone: "success" });
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message, 4000);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Auto-Extract"; }
    }
  };

  window.saveSourceEvidenceTable = async function (sourceId, btn) {
    syncDomToEvidenceRows();
    if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }
    try {
      const res = await fetch("/api/sources/evidence/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: sourceId, evidence_rows: window._inspEvidenceRows }) });
      if (!res.ok) throw new Error("Failed to save table");
      if (typeof showToast === "function") showToast("Saved Structured Evidence Table!", 2500);
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message, 4000);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Save"; }
    }
  };
})();




