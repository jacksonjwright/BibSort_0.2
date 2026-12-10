(function () {
  window.loadAndRenderSourceProvenance = async function (sourceId) {
    const host = document.getElementById("sidebar-claims-provenance-host");
    if (!host || !sourceId) return;
    host.innerHTML = `<div class="muted" style="font-size:11px;">Loading claims &amp; workflow provenance...</div>`;

    try {
      const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/claims`);
      const data = await res.json();
      const cList = data.claims || []; const wList = data.workflow || []; const jb = document.getElementById("sidebar-claims-jump-badge"); if (jb) jb.textContent = `Claims (${cList.length})${wList.length ? ` · ${wList.length} DAG` : ""}`; renderProvenanceTree(host, sourceId, cList, wList, data.strata_repo || "", data.cohort_samples || []);
    } catch (err) {
      host.innerHTML = `<div class="muted" style="color:#ef4444;font-size:11px;">Provenance load error: ${escapeHtml(err.message)}</div>`;
    }
  };

  function renderProvenanceTree(host, sourceId, claims, workflow, strataRepo, cohortSamples = []) {
    const cohortHtml = cohortSamples.length > 0 ? `<div style="margin-bottom:8px;display:flex;gap:5px;flex-wrap:wrap;align-items:center;"><span class="muted" style="font-size:10px;font-weight:700;text-transform:uppercase;">Sample:</span>${cohortSamples.map((s) => `<span class="tag-pill" style="font-size:10px;padding:1px 6px;">${escapeHtml(s.group)} <b>(n=${escapeHtml(s.n)})</b></span>`).join("")}</div>` : "";
    const dagHtml = workflow.length > 0
      ? `<div style="margin-bottom:10px;padding:7px 9px;background:var(--bg-input);border:1px solid var(--border-dim);">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:5px;">Computational Workflow DAG (${workflow.length} steps)</div>
          ${workflow.map((w) => `
            <div style="border-left:2px solid var(--accent);padding-left:8px;margin:5px 0;font-size:11px;">
              <div style="font-weight:700;color:var(--text-bright);font-family:var(--mono-font);">${escapeHtml(w.step)} <span class="muted" style="font-weight:400;">(${escapeHtml(w.kind || "rule")})</span></div>
              ${(w.inputs && w.inputs.length) ? `<div class="muted" style="font-size:10px;">in: ${escapeHtml(w.inputs.join(", "))}</div>` : ""}
              ${(w.outputs && w.outputs.length) ? `<div style="font-size:10px;color:var(--accent);">out: ${escapeHtml(w.outputs.join(", "))}</div>` : ""}
            </div>
          `).join("")}
        </div>`
      : "";

    const claimsHtml = claims.length > 0
      ? claims.map((c) => {
          const rawSt = (c.verification_status || "catalogued").toLowerCase(); const st = rawSt === "verified" ? "empirical" : (rawSt === "unverified" ? "catalogued" : rawSt);
          const badgeBg = st === "empirical" ? "#0284c7" : (st === "mismatch" ? "#dc2626" : "#475569");
          const metricChip = c.metric_value
            ? `<span class="tag-pill" style="font-size:10px;padding:1px 6px;border-left:3px solid ${badgeBg};">${escapeHtml(c.metric_label || "metric")}: <b>${escapeHtml(c.metric_value)}</b></span>`
            : "";
          const stepChip = c.workflow_step
            ? `<span class="muted" style="font-size:10px;font-family:var(--mono-font);">[${escapeHtml(c.workflow_step)}]</span>`
            : "";
          const quoteLine = c.evidence_quote
            ? `<div style="margin-top:5px;padding-left:7px;border-left:2px solid var(--border-hard);font-size:10.5px;color:var(--text-muted);font-style:italic;">"${escapeHtml(c.evidence_quote)}"</div>`
            : "";
          return `
            <div class="edge-stance-card" style="margin-bottom:7px;padding:7px 9px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
                <span style="background:${badgeBg};color:#fff;font-size:9.5px;font-weight:700;padding:1px 6px;text-transform:uppercase;">${escapeHtml(st)}</span>
                <div style="display:flex;align-items:center;gap:6px;">${metricChip}${stepChip}</div>
              </div>
              <div style="font-size:11.5px;line-height:1.4;color:var(--text-bright);">${escapeHtml(c.claim_text)}</div>
              ${quoteLine}
            </div>
          `;
        }).join("")
      : `<div class="muted" style="font-size:11px;">No claims extracted yet. Click <b>Extract Claims</b> or import a <code>.claims.json</code> manifest.</div>`;

    const repoLine = strataRepo
      ? `<div style="font-size:10.5px;margin-bottom:6px;" class="muted">Workflow Repo: <a href="${escapeHtml(strataRepo)}" target="_blank" rel="noopener">${escapeHtml(strataRepo)}</a></div>`
      : "";

    host.innerHTML = `
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px;">
        <button type="button" class="btn btn-sm btn-primary" onclick="extractClaimsForSource('${escapeHtml(sourceId)}')">Extract Claims</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="triggerWorkflowFileUpload('${escapeHtml(sourceId)}')" title="Attach Makefile or Snakefile">+ Workflow</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="triggerStrataManifestUpload('${escapeHtml(sourceId)}')" title="Import workflow/claims manifest (.json)">Import Manifest</button>
        <button type="button" class="btn btn-sm btn-outline" onclick="exportStrataManifestForSource('${escapeHtml(sourceId)}')" title="Download claims & workflow manifest (.json)">Export Manifest</button>
      </div>
      ${repoLine}${cohortHtml}
      ${dagHtml}
      ${claimsHtml}
    `;
  }

  window.extractClaimsForSource = async function (sourceId) {
    showToast("Extracting & cross-verifying claims...", 10000);
    const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/claims/extract`, { method: "POST" });
    const data = await res.json();
    showToast(`Extracted ${data.count || 0} verifiable claims.`);
    loadAndRenderSourceProvenance(sourceId);
  };

  window.triggerWorkflowFileUpload = function (sourceId) {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const content = await f.text();
      const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/strata/workflow`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: f.name, content }),
      });
      const data = await res.json();
      showToast(`Parsed ${(data.steps || []).length} workflow steps from ${f.name}.`);
      loadAndRenderSourceProvenance(sourceId);
    };
    inp.click();
  };

  window.triggerStrataManifestUpload = function (sourceId) {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const manifest = JSON.parse(await f.text());
        const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/strata/import`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ manifest }),
        });
        const data = await res.json();
        showToast(`Imported ${data.imported_claims || 0} claims & ${data.workflow_steps || 0} workflow steps.`);
        loadAndRenderSourceProvenance(sourceId);
      } catch (err) {
        showToast(`Invalid manifest JSON: ${err.message}`, 5000);
      }
    };
    inp.click();
  };

  window.exportStrataManifestForSource = async function (sourceId) {
    const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/strata/export`);
    const manifest = await res.json();
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(manifest.paper?.cite_key || sourceId).replace(/[^a-zA-Z0-9_-]/g, "_")}.claims.json`;
    a.click();
    showToast("Exported claims & workflow manifest.");
  };
window.loadAndRenderEdgeClaimsComparison = async function (idA, idB) {
    const host = document.getElementById("edge-claims-comparison-host");
    if (!host || !idA || !idB) return;
    host.innerHTML = `<div class="muted" style="font-size:11px;">Loading claims for Source A &amp; Source B...</div>`;
    try {
      const [resA, resB] = await Promise.all([
        fetch(`/api/sources/${encodeURIComponent(idA)}/claims`).then((r) => r.json()),
        fetch(`/api/sources/${encodeURIComponent(idB)}/claims`).then((r) => r.json()),
      ]);
      const claimsA = resA.claims || [];
      const claimsB = resB.claims || [];

      const renderCol = (label, list, sid) => {
        if (list.length === 0) {
          return `<div class="edge-stance-card" style="padding:7px 9px;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-muted);">${label} (0)</span>
              <button type="button" class="btn btn-sm btn-outline" style="padding:1px 6px;font-size:10px;" onclick="extractClaimsForSource('${escapeHtml(sid)}').then(() => loadAndRenderEdgeClaimsComparison('${escapeHtml(idA)}','${escapeHtml(idB)}'))">Extract</button>
            </div>
            <div class="muted" style="font-size:10.5px;">No claims catalogued yet.</div>
          </div>`;
        }
        return `<div class="edge-stance-card" style="padding:7px 9px;margin-bottom:8px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:var(--accent);margin-bottom:5px;">${label} (${list.length} claims)</div>
          ${list.slice(0, 4).map((c) => `
            <div style="border-left:2px solid var(--border-hard);padding-left:7px;margin:5px 0;font-size:11px;line-height:1.35;">
              ${c.metric_value ? `<span class="tag-pill" style="font-size:9.5px;padding:0 5px;margin-right:4px;">${escapeHtml(c.metric_label || "metric")}: <b>${escapeHtml(c.metric_value)}</b></span>` : ""}
              <span style="color:var(--text-bright);">${escapeHtml(c.claim_text)}</span>
            </div>
          `).join("")}
        </div>`;
      };

      host.innerHTML = renderCol("Source A Claims", claimsA, idA) + renderCol("Source B Claims", claimsB, idB);
    } catch (err) {
      host.innerHTML = `<div class="muted" style="color:#ef4444;font-size:11px;">Error loading edge claims: ${escapeHtml(err.message)}</div>`;
    }
  };
window.loadAndRenderEdgeClaimsComparison = async function (idA, idB) {
    const host = document.getElementById("edge-claims-comparison-host");
    if (!host || !idA || !idB) return;
    host.innerHTML = `<div class="muted" style="font-size:11px;">Loading claims for Source A &amp; Source B...</div>`;
    try {
      const [resA, resB] = await Promise.all([
        fetch(`/api/sources/${encodeURIComponent(idA)}/claims`).then((r) => r.json()),
        fetch(`/api/sources/${encodeURIComponent(idB)}/claims`).then((r) => r.json()),
      ]);
      const claimsA = resA.claims || [];
      const claimsB = resB.claims || [];

      const renderCol = (label, list, sid) => {
        if (list.length === 0) {
          return `<div class="edge-stance-card" style="padding:7px 9px;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-size:10px;font-weight:700;text-transform:uppercase;color:var(--text-muted);">${label} (0)</span>
              <button type="button" class="btn btn-sm btn-outline" style="padding:1px 6px;font-size:10px;" onclick="extractClaimsForSource('${escapeHtml(sid)}').then(() => loadAndRenderEdgeClaimsComparison('${escapeHtml(idA)}','${escapeHtml(idB)}'))">Extract</button>
            </div>
            <div class="muted" style="font-size:10.5px;">No claims catalogued yet.</div>
          </div>`;
        }
        return `<div class="edge-stance-card" style="padding:7px 9px;margin-bottom:8px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:var(--accent);margin-bottom:5px;">${label} (${list.length} claims)</div>
          ${list.slice(0, 4).map((c) => `
            <div style="border-left:2px solid var(--border-hard);padding-left:7px;margin:5px 0;font-size:11px;line-height:1.35;">
              ${c.metric_value ? `<span class="tag-pill" style="font-size:9.5px;padding:0 5px;margin-right:4px;">${escapeHtml(c.metric_label || "metric")}: <b>${escapeHtml(c.metric_value)}</b></span>` : ""}
              <span style="color:var(--text-bright);">${escapeHtml(c.claim_text)}</span>
            </div>
          `).join("")}
        </div>`;
      };

      host.innerHTML = renderCol("Source A Claims", claimsA, idA) + renderCol("Source B Claims", claimsB, idB);
    } catch (err) {
      host.innerHTML = `<div class="muted" style="color:#ef4444;font-size:11px;">Error loading edge claims: ${escapeHtml(err.message)}</div>`;
    }
  };
})();


