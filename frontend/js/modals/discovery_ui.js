(function () {
  window._discoverResults = [];
  window._discSearchPage = 1;
  window._screenDecisions = {};
  window.addScreenRuleBlock = function (op = "INCLUDE", val = "") {
    const host = document.getElementById("disc-screen-blocks-host");
    if (!host) return;
    const row = document.createElement("div");
    row.className = "disc-rule-row";
    row.style.cssText = "display:flex;gap:5px;align-items:center;";
    row.innerHTML =
      '<select class="disc-rule-op" style="width:118px;font-size:10.5px;padding:2px 4px;font-weight:700;">' +
        '<option value="INCLUDE"' + (op === "INCLUDE" ? " selected" : "") + '>INCLUDE</option>' +
        '<option value="EXCLUDE"' + (op === "EXCLUDE" ? " selected" : "") + '>EXCLUDE</option>' +
        '<option value="STUDY DESIGN"' + (op === "STUDY DESIGN" ? " selected" : "") + '>STUDY DESIGN</option>' +
        '<option value="POPULATION"' + (op === "POPULATION" ? " selected" : "") + '>POPULATION</option>' +
      '</select>' +
      '<input type="text" class="disc-rule-val" autocomplete="off" value="' + escapeHtml(val) + '" placeholder="e.g., randomized trial, human, rodent..." style="flex:1 1 auto;font-size:11px;padding:2px 6px;" onkeydown="if(event.key===\'Enter\')runDiscoveryScreening()" />' +
      '<button type="button" class="btn btn-sm btn-outline" style="padding:1px 6px;font-size:11px;color:var(--text-muted);" title="Remove block" onclick="this.parentElement.remove()">&times;</button>';
    host.appendChild(row);
    row.querySelector(".disc-rule-val")?.focus();
  };

  window.serializeScreenRules = function () {
    const rows = [...document.querySelectorAll("#disc-screen-blocks-host .disc-rule-row")];
    const parts = [];
    rows.forEach((r) => {
      const op = r.querySelector(".disc-rule-op")?.value || "INCLUDE";
      const val = (r.querySelector(".disc-rule-val")?.value || "").trim();
      if (!val) return;
      if (op === "EXCLUDE") parts.push("Exclude " + val);
      else if (op === "STUDY DESIGN") parts.push("Must be study design: " + val);
      else if (op === "POPULATION") parts.push("Must involve population: " + val);
      else parts.push("Must include: " + val);
    });
    return parts.join("; ");
  };

  document.addEventListener("DOMContentLoaded", () => {
    const host = document.getElementById("disc-screen-blocks-host");
    if (host && !host.children.length) window.addScreenRuleBlock("INCLUDE", "");
  });

  window.runDiscoveryScreening = async function () {
    const crit = window.serializeScreenRules();
    if (!crit || !window._discoverResults.length) return;
    const btn = document.getElementById("btn-disc-screen");
    const metaEl = document.getElementById("disc-search-meta");
    if (btn) { btn.disabled = true; btn.textContent = "Screening..."; }
    metaEl.textContent = "Screening " + window._discoverResults.length + " candidates against criteria...";

    try {
      const res = await fetch("/api/discover/screen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ criteria: crit, papers: window._discoverResults }),
      });
      const data = await res.json();
      window._screenDecisions = data.decisions || {};
      let keptCount = 0, exclCount = 0;
      window._discoverResults.forEach((p, idx) => {
        const kid = String(p.doi || p.openalex_id || idx);
        const dec = window._screenDecisions[kid];
        if (dec?.verdict === "keep") keptCount++;
        else if (dec?.verdict === "exclude") exclCount++;
      });
      metaEl.textContent = "Screened " + window._discoverResults.length + " papers (" + data.engine_mode + "): " + keptCount + " Keep, " + exclCount + " Exclude.";
      const addKeptBtn = document.getElementById("btn-disc-add-kept");
      if (addKeptBtn) {
        addKeptBtn.classList.toggle("hidden", keptCount === 0);
        addKeptBtn.textContent = "+ Add All Kept (" + keptCount + ")";
      }
      window.renderDiscoverySearchPage(window._discSearchPage);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Screen"; }
    }
  };

  window.addAllKeptDiscoveryHits = async function () {
    const kept = window._discoverResults.filter((p, idx) => {
      const kid = String(p.doi || p.openalex_id || idx);
      return !p.in_library_id && window._screenDecisions[kid]?.verdict === "keep";
    });
    if (!kept.length) return;
    const btn = document.getElementById("btn-disc-add-kept");
    if (btn) { btn.disabled = true; btn.textContent = "Adding " + kept.length + "..."; }
    try {
      const res = await fetch("/api/discover/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ papers: kept }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Open a project first");
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      if (btn) btn.classList.add("hidden");
      if (typeof showToast === "function") showToast("Added " + (data.added_count || kept.length) + " kept papers to library!", 3500);
      window.runDiscoverySearch();
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = "+ Add All Kept"; }
      if (typeof showToast === "function") showToast(err.message, 4500);
    }
  };
  window._discAskPage = 1;
  window._lastAskData = null;

  window.renderDiscoverySearchPage = function (page = 1) {
    const pageSize = 10;
    const total = window._discoverResults.length;
    const maxPage = Math.max(1, Math.ceil(total / pageSize));
    window._discSearchPage = Math.min(Math.max(1, page), maxPage);
    const start = (window._discSearchPage - 1) * pageSize;
    const slice = window._discoverResults.slice(start, start + pageSize);
    const listEl = document.getElementById("disc-search-results");
    const linkCss = "color:var(--accent);text-decoration:none;border-bottom:1px solid var(--border-dim);font-family:var(--font-mono,monospace);font-size:10.5px;";

    let html = slice.map((p, i) => {
      const idx = start + i;
      const retBadge = p.is_retracted ? '<span style="background:#dc2626;color:#fff;padding:1px 5px;border-radius:3px;font-size:9.5px;font-weight:700;margin-left:5px;">RETRACTED</span>' : "";
      const verifyUrl = p.doi ? ("https://" + "doi.org/" + encodeURIComponent(p.doi)) : (p.openalex_id ? ("https://" + "openalex.org/" + encodeURIComponent(p.openalex_id)) : "");
      const verifyLabel = p.doi ? p.doi : (p.openalex_id ? ("OpenAlex:" + p.openalex_id) : "");
      const verifyLink = verifyUrl ? '<a href="' + verifyUrl + '" target="_blank" rel="noopener noreferrer" style="' + linkCss + '">' + escapeHtml(verifyLabel) + ' ↗</a>' : "";
      const pdfLink = p.oa_url ? '<a href="' + escapeHtml(p.oa_url) + '" target="_blank" rel="noopener noreferrer" style="' + linkCss + 'margin-left:8px;">[PDF ↗]</a>' : "";
      const venueStr = p.venue ? (" · <span>" + escapeHtml(p.venue) + "</span>") : "";
      const actionBtn = p.in_library_id
        ? '<button type="button" class="btn btn-sm btn-outline" style="padding:2px 7px;font-size:10.5px;" onclick="inspectLibraryPaper(\'' + escapeHtml(p.in_library_id) + '\')">Inspect ↗</button>'
        : '<button class="btn btn-primary btn-sm" style="padding:2px 8px;font-size:11px;" onclick="addSingleDiscoveryHit(' + idx + ', this)">+ Add</button>';
const kid = String(p.doi || p.openalex_id || idx);
      const dec = window._screenDecisions[kid];
      const vBadge = dec
        ? (dec.verdict === "keep"
            ? '<span style="background:#16a34a;color:#fff;padding:1px 6px;border-radius:3px;font-size:9.5px;font-weight:700;margin-left:6px;">KEEP</span>'
            : (dec.verdict === "exclude"
                ? '<span style="background:#dc2626;color:#fff;padding:1px 6px;border-radius:3px;font-size:9.5px;font-weight:700;margin-left:6px;">EXCLUDE</span>'
                : '<span class="muted" style="border:1px solid var(--border-hard);padding:0px 5px;border-radius:3px;font-size:9.5px;font-weight:700;margin-left:6px;">UNCERTAIN</span>'))
        : "";
      const vQuoteHtml = (dec && dec.verdict_quote)
        ? '<div class="provenance-quote" style="margin-top:5px;padding:4px 7px;font-size:10.5px;"><span class="provenance-quote-badge" style="margin-right:5px;">❝ VERDICT QUOTE</span>“' + escapeHtml(dec.verdict_quote) + '”</div>'
        : "";
      return '<div class="project-item" style="align-items:flex-start;gap:8px;padding:8px 6px;' + (dec?.verdict === "exclude" ? "opacity:0.65;" : "") + '">' +
        '<div style="flex:1 1 auto;min-width:0;">' +
          '<div style="font-weight:700;font-size:12.5px;line-height:1.3;">' + escapeHtml(p.title) + retBadge + vBadge + '</div>' +
          '<div class="muted" style="font-size:11px;margin-top:2px;">' + escapeHtml(p.authors) + ' (' + escapeHtml(p.year || "n.d.") + ')' + venueStr + ' · Cited by ' + p.citation_count + '</div>' +
          '<div style="margin-top:3px;display:flex;align-items:center;flex-wrap:wrap;gap:4px;">' + verifyLink + pdfLink + '<span class="muted" style="font-size:10px;margin-left:auto;">' + escapeHtml(p.work_type || "") + '</span></div>' +
          (p.abstract ? '<div class="muted" style="font-size:11px;margin-top:4px;line-height:1.35;">' + escapeHtml(p.abstract.slice(0, 220)) + '...</div>' : "") +
          vQuoteHtml +
        '</div>' +
        '<div style="flex-shrink:0;">' + actionBtn + '</div>' +
      '</div>';
    }).join("") || '<p class="muted">No matching papers found.</p>';

    if (maxPage > 1) {
      html += '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 4px;margin-top:4px;border-top:1px solid var(--border-dim);font-size:11px;">' +
        '<button type="button" class="btn btn-sm btn-outline" ' + (window._discSearchPage <= 1 ? "disabled" : "") + ' onclick="renderDiscoverySearchPage(' + (window._discSearchPage - 1) + ')">← Prev</button>' +
        '<span class="muted">Page ' + window._discSearchPage + ' of ' + maxPage + '</span>' +
        '<button type="button" class="btn btn-sm btn-outline" ' + (window._discSearchPage >= maxPage ? "disabled" : "") + ' onclick="renderDiscoverySearchPage(' + (window._discSearchPage + 1) + ')">Next →</button>' +
      '</div>';
    }
    listEl.innerHTML = html;
  };
  window._lastAskSentences = [];
  window._synthesisMatrixRows = [];

  window.openSynthesisEvidenceMatrix = async function () {
    const ansEl = document.getElementById("disc-ask-answer");
    if (!ansEl) return;
    const ids = [], extPapers = [], seenExt = new Set();
    window._lastAskSentences.forEach((s) => (s.citations || []).forEach((c) => {
      if (c.in_library && c.source_id && !ids.includes(c.source_id)) {
        ids.push(c.source_id);
      } else if (!c.in_library && c.title) {
        const key = String(c.doi || c.title).toLowerCase().trim();
        if (!seenExt.has(key)) {
          seenExt.add(key);
          extPapers.push({ source_id: c.source_id || key, title: c.title, authors: c.authors || "Unknown", year: c.year || "", doi: c.doi || "", abstract: c.full_passage || c.supporting_passage || "" });
        }
      }
    }));
    if (!ids.length && !extPapers.length) return;
    let host = document.getElementById("disc-evidence-matrix-host");
    if (!host) { host = document.createElement("div"); host.id = "disc-evidence-matrix-host"; ansEl.prepend(host); }
    host.innerHTML = '<div class="muted" style="font-size:11px;padding:8px;">Extracting structured study matrix...</div>';
    const _k = (document.getElementById("topbar-api-key")?.value || document.getElementById("ont-llm-key")?.value || window._bibsortApiState?.apiKey || "").trim(); const _u = (document.getElementById("topbar-api-url")?.value || document.getElementById("ont-llm-url")?.value || window._bibsortApiState?.baseUrl || "").trim(); const _m = (document.getElementById("topbar-api-model")?.value || document.getElementById("ont-llm-model")?.value || window._bibsortApiState?.model || "").trim(); const res = await fetch("/api/discover/evidence-table", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_ids: ids, external_papers: extPapers, llm_api_key: _k, llm_base_url: _u, llm_model: _m }) });
    const data = await res.json();
    window._synthesisMatrixRows = data.rows || [];
    if (!window._synthesisMatrixRows.length) { host.innerHTML = '<div class="muted" style="font-size:11px;padding:6px;">No empirical studies matched.</div>'; return; }
    const cols = [{ key: "author_year", label: "Author / Year" }, { key: "study_design", label: "Trial / Design" }, { key: "sample_population", label: "Sample Size" }, { key: "intervention", label: "Intervention" }, { key: "comparator", label: "Comparison" }, { key: "follow_up", label: "Follow-up" }, { key: "key_metric", label: "Key Effect" }];
    const headCells = cols.map((c) => '<th style="text-align:left;padding:5px 7px;border-bottom:1px solid var(--border-hard);font-size:10px;color:var(--text-muted);white-space:nowrap;">' + c.label + '</th>').join("");
    const bodyRows = window._synthesisMatrixRows.map((r, rIdx) => {
      const ev = r.evidence || {}, ver = ev._verified || {};
      return '<tr>' + cols.map((c) => {
        const val = c.key === "author_year" ? (r.author_year + (r.is_external ? " [OA]" : "")) : (ev[c.key] || "—");
        const isV = Boolean(ver[c.key]);
        return '<td onclick="inspectMatrixCell(' + rIdx + ', \'' + c.key + '\', this)" style="padding:5px 7px;border-bottom:1px solid var(--border-dim);font-size:11px;cursor:pointer;vertical-align:top;' + (isV ? "color:var(--accent);font-weight:700;" : "") + '">' + escapeHtml(String(val).slice(0, 75)) + '</td>';
      }).join("") + '</tr>';
    }).join("");
    host.innerHTML = '<div style="margin-bottom:10px;padding:8px;background:var(--bg-elevated);border:1px solid var(--border-hard);border-radius:4px;"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;"><span style="font-size:11px;font-weight:700;">' + window._synthesisMatrixRows.length + ' Empirical Studies Extracted</span><div style="display:flex;gap:5px;"><button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 7px;" onclick="exportSynthesisMatrixCsv()">Export CSV</button><button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 6px;" onclick="document.getElementById(\'disc-evidence-matrix-host\').remove()">&times;</button></div></div><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;"><thead><tr>' + headCells + '</tr></thead><tbody>' + bodyRows + '</tbody></table></div><div id="disc-matrix-cell-inspector" class="provenance-quote" style="margin-top:6px;font-size:11px;display:none;"></div></div>';
  };

  function findColumnSupportingQuote(r, colKey, cellVal) {
    const ev = r.evidence || {};
    if (ev.field_quotes && ev.field_quotes[colKey]) return ev.field_quotes[colKey];
    const meta = window.graphState?.metadata?.[r.source_id] || {};
    const sentences = [meta.abstract || "", meta.quotes || "", r.title || ""].join(" ").split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 20);
    if (sentences.length && cellVal && cellVal !== "—") {
      const nums = (String(cellVal).match(/\d[\d,.]*/g) || []).filter((n) => n.length >= 2);
      const tokens = String(cellVal).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !["with", "from", "that", "this", "study", "patients", "group"].includes(w));
      let best = null, bestScore = 0;
      for (const s of sentences) {
        const low = s.toLowerCase();
        let score = 0;
        nums.forEach((n) => { if (s.includes(n)) score += 4; });
        tokens.forEach((t) => { if (low.includes(t)) score += 1; });
        if (score > bestScore) { bestScore = score; best = s; }
      }
      if (best && bestScore >= 2) return best;
    }
    return ev.supporting_quote || r.title || "";
  }

  window.inspectMatrixCell = function (rIdx, colKey, tdEl) {
    const r = window._synthesisMatrixRows[rIdx], box = document.getElementById("disc-matrix-cell-inspector");
    if (!r || !box) return;
    window._activeMatrixCellTd = tdEl || null;
    document.querySelectorAll("#disc-evidence-matrix-host td").forEach((el) => { el.style.outline = "none"; el.style.background = "transparent"; });
    if (tdEl) { tdEl.style.outline = "1.5px solid var(--accent)"; tdEl.style.background = "color-mix(in srgb, var(--accent) 12%, transparent)"; }
    const ev = r.evidence || {}, isVer = Boolean((ev._verified || {})[colKey]);
    const val = colKey === "author_year" ? r.author_year : (ev[colKey] || "—");
    const quote = findColumnSupportingQuote(r, colKey, val);
    const btnStyle = isVer ? 'style="font-size:10px;padding:1px 8px;background:var(--status-green,#16a34a);border-color:var(--status-green,#16a34a);color:#fff;font-weight:700;"' : 'class="btn btn-sm btn-primary" style="font-size:10px;padding:1px 7px;"';
    box.style.display = "block";
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-style:normal;"><span><b>' + escapeHtml(val) + '</b> <span class="muted">· ' + escapeHtml(r.author_year) + '</span></span><div style="display:flex;gap:5px;flex-shrink:0;"><button type="button" class="btn btn-sm" ' + btnStyle + ' onclick="verifyMatrixCell(' + rIdx + ', \'' + colKey + '\', this)">' + (isVer ? '✓ Verified' : '✓ Mark verified') + '</button><button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 7px;" onclick="inspectLibraryPaper(\'' + escapeHtml(r.source_id) + '\')">Open Study ↗</button></div></div><div class="muted" style="margin-top:4px;line-height:1.4;">“' + escapeHtml(quote) + '”</div>';
  };

  window.verifyMatrixCell = async function (rIdx, colKey, btnEl) {
    const r = window._synthesisMatrixRows[rIdx];
    if (!r) return;
    r.evidence = r.evidence || {}; r.evidence._verified = r.evidence._verified || {};
    const next = !r.evidence._verified[colKey];
    r.evidence._verified[colKey] = next;
    if (btnEl) {
      btnEl.textContent = next ? "✓ Verified" : "✓ Mark verified";
      btnEl.style.background = next ? "var(--status-green,#16a34a)" : "";
      btnEl.style.borderColor = next ? "var(--status-green,#16a34a)" : "";
      btnEl.style.color = next ? "#fff" : "";
    }
    if (window._activeMatrixCellTd) {
      window._activeMatrixCellTd.style.color = next ? "var(--status-green,#4ade80)" : "";
      window._activeMatrixCellTd.style.fontWeight = next ? "700" : "";
    }
    await fetch("/api/sources/evidence/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_id: r.source_id, evidence: r.evidence }) });
    if (typeof showToast === "function") showToast(next ? "Cell marked verified & saved!" : "Verification cleared.", 2200);
  };
  window.exportSynthesisMatrixCsv = function () {
    const cols = ["author_year", "study_design", "sample_population", "intervention", "comparator", "follow_up", "primary_outcome", "key_metric", "supporting_quote"];
    const lines = [cols.join(",")].concat(window._synthesisMatrixRows.map((r) => cols.map((k) => '"' + String(k === "author_year" ? r.author_year : ((r.evidence || {})[k] || "")).replace(/"/g, '""') + '"').join(",")));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" })); a.download = "bibsort_evidence_table.csv"; a.click();
  };

  window.inspectLibraryPaper = function (sourceId) {
    if (!sourceId) return;
    window.activeSelectedNode = sourceId;
    if (window.network) {
      try { window.network.selectNodes([sourceId]); window.network.focus(sourceId, { scale: 1.05, animation: { duration: 350 } }); } catch (_) {}
    }
    if (typeof toggleRailPanel === "function") {
      const inspDock = document.getElementById("sidebar-inspector-dock");
      if (inspDock && inspDock.classList.contains("hidden")) toggleRailPanel("inspector");
    }
    if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(sourceId);
  };

  window.switchDiscoveryTab = function (tab) {
    const isSearch = tab === "search";
    const pSearch = document.getElementById("disc-pane-search");
    const pAsk = document.getElementById("disc-pane-ask");
    if (pSearch) { pSearch.classList.toggle("hidden", !isSearch); pSearch.style.display = isSearch ? "flex" : "none"; }
    if (pAsk) { pAsk.classList.toggle("hidden", isSearch); pAsk.style.display = !isSearch ? "flex" : "none"; }
    const tSearch = document.getElementById("disc-tab-search");
    const tAsk = document.getElementById("disc-tab-ask");
    if (tSearch) tSearch.className = isSearch ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
    if (tAsk) tAsk.className = !isSearch ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
  };

  window.searchGapInDiscovery = function (query) {
    window.switchDiscoveryTab("search");
    const inp = document.getElementById("disc-search-q");
    if (inp) { inp.value = query; window.runDiscoverySearch(); }
  };

  window.runDiscoverySearch = async function () {
    const q = document.getElementById("disc-search-q")?.value.trim();
    if (!q) return;
    const yf = document.getElementById("disc-year-from")?.value;
    const yt = document.getElementById("disc-year-to")?.value;
    const oa = !!document.getElementById("disc-oa-only")?.checked;
    const metaEl = document.getElementById("disc-search-meta");
    const listEl = document.getElementById("disc-search-results");
    metaEl.textContent = "Searching OpenAlex (250M+ works)...";
    listEl.innerHTML = "";

    const res = await fetch("/api/discover/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: q, year_from: yf ? parseInt(yf, 10) : null, year_to: yt ? parseInt(yt, 10) : null, open_access_only: oa, limit: 40 }),
    });
    const data = await res.json();
    window._discoverResults = data.results || [];
    window._screenDecisions = {};
  window.addScreenRuleBlock = function (op = "INCLUDE", val = "") {
    const host = document.getElementById("disc-screen-blocks-host");
    if (!host) return;
    const row = document.createElement("div");
    row.className = "disc-rule-row";
    row.style.cssText = "display:flex;gap:5px;align-items:center;";
    row.innerHTML =
      '<select class="disc-rule-op" style="width:118px;font-size:10.5px;padding:2px 4px;font-weight:700;">' +
        '<option value="INCLUDE"' + (op === "INCLUDE" ? " selected" : "") + '>INCLUDE</option>' +
        '<option value="EXCLUDE"' + (op === "EXCLUDE" ? " selected" : "") + '>EXCLUDE</option>' +
        '<option value="STUDY DESIGN"' + (op === "STUDY DESIGN" ? " selected" : "") + '>STUDY DESIGN</option>' +
        '<option value="POPULATION"' + (op === "POPULATION" ? " selected" : "") + '>POPULATION</option>' +
      '</select>' +
      '<input type="text" class="disc-rule-val" autocomplete="off" value="' + escapeHtml(val) + '" placeholder="e.g., randomized trial, human, rodent..." style="flex:1 1 auto;font-size:11px;padding:2px 6px;" onkeydown="if(event.key===\'Enter\')runDiscoveryScreening()" />' +
      '<button type="button" class="btn btn-sm btn-outline" style="padding:1px 6px;font-size:11px;color:var(--text-muted);" title="Remove block" onclick="this.parentElement.remove()">&times;</button>';
    host.appendChild(row);
    row.querySelector(".disc-rule-val")?.focus();
  };

  window.serializeScreenRules = function () {
    const rows = [...document.querySelectorAll("#disc-screen-blocks-host .disc-rule-row")];
    const parts = [];
    rows.forEach((r) => {
      const op = r.querySelector(".disc-rule-op")?.value || "INCLUDE";
      const val = (r.querySelector(".disc-rule-val")?.value || "").trim();
      if (!val) return;
      if (op === "EXCLUDE") parts.push("Exclude " + val);
      else if (op === "STUDY DESIGN") parts.push("Must be study design: " + val);
      else if (op === "POPULATION") parts.push("Must involve population: " + val);
      else parts.push("Must include: " + val);
    });
    return parts.join("; ");
  };

  document.addEventListener("DOMContentLoaded", () => {
    const host = document.getElementById("disc-screen-blocks-host");
    if (host && !host.children.length) window.addScreenRuleBlock("INCLUDE", "");
  });
    document.getElementById('btn-disc-add-kept')?.classList.add('hidden');
    metaEl.textContent = "Found " + Number(data.total_found || 0).toLocaleString() + " works — showing top " + window._discoverResults.length;
    window.renderDiscoverySearchPage(1);
  };

  window.addSingleDiscoveryHit = async function (idx, btn) {
    const paper = window._discoverResults[idx];
    if (!paper) return;
    btn.disabled = true; btn.textContent = "...";
    try {
      const res = await fetch("/api/discover/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ papers: [paper] }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Open a project first");
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      btn.outerHTML = '<span class="muted" style="font-size:10.5px;font-weight:600;">Added</span>';
      if (typeof showToast === "function") showToast("Added paper to library", 3500);
    } catch (err) {
      btn.disabled = false; btn.textContent = "+ Add";
      if (typeof showToast === "function") showToast(err.message, 4500);
    }
  };

  window.saveQaClaimToPaper = async function (sIdx, cIdx, btn) {
    const sent = window._lastAskSentences[sIdx];
    const cit = sent && sent.citations ? sent.citations[cIdx] : null;
    if (!sent || !cit || !cit.in_library) return;
    btn.disabled = true; btn.textContent = "Saving...";
    try {
      const res = await fetch("/api/discover/save-claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: cit.source_id, claim_text: sent.text, evidence_quote: cit.supporting_passage, polarity: sent.polarity || "consensus" }),
      });
      if (!res.ok) throw new Error("Failed to save claim");
      btn.outerHTML = '<span class="muted" style="font-size:10px;font-weight:600;">Saved to Claims</span>';
      if (typeof showToast === "function") showToast("Saved claim to " + cit.cite_key, 3000);
    } catch (err) {
      btn.disabled = false; btn.textContent = "+ Save Claim";
      if (typeof showToast === "function") showToast(err.message, 4000);
    }
  };

  window.addQaCitationToLibrary = async function (sIdx, cIdx, btn) {
    const cit = window._lastAskSentences[sIdx]?.citations?.[cIdx];
    if (!cit) return;
    btn.disabled = true; btn.textContent = "Adding...";
    try {
      const paper = { title: cit.title, authors: cit.authors || "Unknown", year: cit.year || "", doi: cit.doi || "", abstract: cit.full_passage || cit.supporting_passage || "", citation_count: cit.citation_count || 0, is_retracted: !!cit.is_retracted };
      const res = await fetch("/api/discover/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ papers: [paper] }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Open a project first");
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      cit.in_library = true;
      btn.outerHTML = '<span class="muted" style="font-size:10px;font-weight:600;">Added to Library</span>';
      if (typeof showToast === "function") showToast("Added paper to library", 3500);
    } catch (err) {
      btn.disabled = false; btn.textContent = "+ Add Paper";
      if (typeof showToast === "function") showToast(err.message, 4500);
    }
  };

  function renderSynthesisCard(s, sIdx, isGenAI) {
    const badges = (s.citations || []).map((c, cIdx) => {
      const warn = c.is_retracted ? " ⚠" : "";
      return '<span class="tag-pill" style="padding:1px 6px;font-size:10px;margin-left:4px;background:color-mix(in srgb, var(--accent) 14%, var(--bg-elevated));border-color:var(--accent);" title="Toggle supporting passage" onclick="document.getElementById(\'ev-' + sIdx + '-' + cIdx + '\').classList.toggle(\'hidden\')">' + escapeHtml(c.cite_key) + warn + '</span>';
    }).join("");

    const passagesHtml = (s.citations || []).map((c, cIdx) => {
      const actionBtn = c.in_library
        ? (c.already_saved
            ? '<span class="muted" style="font-size:10px;font-weight:600;flex-shrink:0;">Saved in Claims</span>'
            : '<button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 6px;flex-shrink:0;" onclick="saveQaClaimToPaper(' + sIdx + ', ' + cIdx + ', this)">+ Save Claim</button>')
        : '<button type="button" class="btn btn-primary btn-sm" style="font-size:10px;padding:1px 6px;flex-shrink:0;" onclick="addQaCitationToLibrary(' + sIdx + ', ' + cIdx + ', this)">+ Add Paper</button>';
      const hasMore = c.full_passage && c.full_passage.length > (c.supporting_passage || "").length + 20;
      const moreToggle = hasMore
        ? '<div style="margin-top:4px;font-style:normal;"><a href="#" style="font-size:10px;color:var(--accent);text-decoration:none;" onclick="event.preventDefault();document.getElementById(\'full-' + sIdx + '-' + cIdx + '\').classList.toggle(\'hidden\');this.textContent=this.textContent.includes(\'Show\')?\'Hide full context\':\'Show full context\';">Show full context</a><div id="full-' + sIdx + '-' + cIdx + '" class="hidden muted" style="margin-top:4px;line-height:1.35;font-style:italic;">“' + escapeHtml(c.full_passage) + '”</div></div>'
        : "";
      return '<div id="ev-' + sIdx + '-' + cIdx + '" class="hidden provenance-quote" style="margin-top:6px;font-size:11px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-style:normal;">' +
          '<span style="font-weight:700;' + (c.in_library ? 'color:var(--accent);cursor:pointer;text-decoration:underline;' : '') + '"' + (c.in_library ? ' title="Open in Inspector" onclick="inspectLibraryPaper(\'' + escapeHtml(c.source_id) + '\')"' : '') + '>' + escapeHtml(c.title) + '</span>' + actionBtn +
        '</div>' +
        '<div class="muted" style="margin-top:4px;line-height:1.4;">“' + escapeHtml(c.supporting_passage) + '”</div>' + moreToggle +
      '</div>';
    }).join("");

    const bodyHtml = isGenAI
      ? '<div class="provenance-ai"><div class="provenance-ai-badge">◈ AI SYNTHESIS</div><div style="font-size:12.5px;line-height:1.45;font-style:normal;">' + escapeHtml(s.text) + ' ' + badges + '</div></div>'
      : '<div class="provenance-quote"><div class="provenance-quote-badge">❝ QUOTE</div><div style="font-size:12.5px;line-height:1.45;">“' + escapeHtml(s.text) + '” ' + badges + '</div></div>';

    return '<div style="margin-bottom:6px;">' + bodyHtml + passagesHtml + '</div>';
  }

  window.syncDiscoveryAskScope = function (changedEl) {
    const libCb = document.getElementById("disc-scope-lib");
    const extCb = document.getElementById("disc-scope-ext");
    const lbl = document.getElementById("disc-ask-scope-label");
    if (!libCb || !extCb) return;
    if (!libCb.checked && !extCb.checked && changedEl) {
      changedEl.checked = true;
    }
    const parts = [];
    if (libCb.checked) parts.push("Active Project");
    if (extCb.checked) parts.push("OpenAlex (250M+)");
    if (lbl) lbl.textContent = parts.join(" + ");
  };

  document.addEventListener("click", (e) => {
    const menu = document.getElementById("disc-ask-scope-menu");
    const btn = document.getElementById("disc-ask-scope-btn");
    if (menu && !menu.classList.contains("hidden") && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
      menu.classList.add("hidden");
    }
  });

  window.runDiscoveryAsk = async function () {
    if (!window._bibsortApiState?.connected) {
      if (typeof window.toggleTopbarApiPopover === "function") window.toggleTopbarApiPopover(true);
      return;
    }
    const q = document.getElementById("disc-ask-q")?.value.trim();
    if (!q) return;
    const useLib = document.getElementById("disc-scope-lib")?.checked !== false;
    const useExt = Boolean(document.getElementById("disc-scope-ext")?.checked);
    const scope = (useLib && useExt) ? "both" : (useExt ? "external" : "library");
    const statsEl = document.getElementById("disc-ask-stats");
    const ansEl = document.getElementById("disc-ask-answer");
    statsEl.textContent = "Analyzing consensus, opposing findings & research gaps...";
    ansEl.innerHTML = "";

    const _k = (document.getElementById("topbar-api-key")?.value || document.getElementById("ont-llm-key")?.value || window._bibsortApiState?.apiKey || "").trim(); const _u = (document.getElementById("topbar-api-url")?.value || document.getElementById("ont-llm-url")?.value || window._bibsortApiState?.baseUrl || "").trim(); const _m = (document.getElementById("topbar-api-model")?.value || document.getElementById("ont-llm-model")?.value || window._bibsortApiState?.model || "").trim(); const res = await fetch("/api/discover/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, scope, llm_api_key: _k, llm_base_url: _u, llm_model: _m }) });
    const data = await res.json();
    const st = data.stats || {};
    const isGenAI = (data.engine_mode || "").startsWith("genai");
    window._lastAskSentences = data.sentences || [];

    const modePill = isGenAI
      ? '<span style="background:var(--accent);color:#fff;padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;margin-right:6px;">● ' + escapeHtml(data.engine_mode) + '</span>'
      : '<span class="muted" style="border:1px solid var(--border-hard);padding:1px 6px;border-radius:3px;font-size:10px;font-weight:700;margin-right:6px;">○ Offline Quote Mode</span>';
    const errNote = data.llm_error ? (" <span style=\"color:#ef4444;font-size:10.5px;\">(" + escapeHtml(data.llm_error) + ")</span>") : ""; const tblBtn = window._lastAskSentences.length ? ' <button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 7px;margin-left:6px;" onclick="openSynthesisEvidenceMatrix()">Build Evidence Table</button>' : ""; statsEl.innerHTML = modePill + "Checked " + (st.retrieved_passages || 0) + " passages (" + (st.full_text_papers || 0) + " PDFs, " + (st.abstract_only_papers || 0) + " abstracts) · " + escapeHtml(st.retrieval_engine || "BM25") + "." + tblBtn + errNote;

    const consensus = [], opposing = [];
    window._lastAskSentences.forEach((s, idx) => {
      if (s.polarity === "opposing") opposing.push({ s, idx });
      else consensus.push({ s, idx });
    });

    let html = "";
    if (consensus.length) {
      html += '<div style="font-size:10.5px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:var(--text-bright);margin-top:2px;">Consensus &amp; Supporting Evidence (' + consensus.length + ')</div>';
      html += consensus.map(({ s, idx }) => renderSynthesisCard(s, idx, isGenAI)).join("");
    }
    if (opposing.length) {
      html += '<div style="font-size:10.5px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#f59e0b;margin-top:8px;">Opposing, Null &amp; Mixed Perspectives (' + opposing.length + ')</div>';
      html += opposing.map(({ s, idx }) => renderSynthesisCard(s, idx, isGenAI)).join("");
    }
    const gaps = data.gaps || [];
    if (gaps.length) {
      html += '<div style="font-size:10.5px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:var(--accent);margin-top:8px;">Research Gaps &amp; Blind Spots (' + gaps.length + ')</div>';
      html += gaps.map((g) => {
        const safeQ = escapeHtml(g.search_query).replace(/'/g, "\\'");
        return '<div style="padding:7px 9px;border:1px dashed var(--border-hard);border-radius:4px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11.5px;">' +
          '<span>' + escapeHtml(g.gap) + '</span>' +
          '<button type="button" class="btn btn-sm btn-outline" style="flex-shrink:0;font-size:10.5px;" onclick="searchGapInDiscovery(\'' + safeQ + '\')">Search Gap ↗</button>' +
        '</div>';
      }).join("");
    }

    ansEl.innerHTML = html || '<p class="muted">No supporting passages found. Try switching source to "Project + OpenAlex".</p>';
  };
})();






















