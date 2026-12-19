(function () {
  window._activePdfViewerState = { sourceId: "", filename: "", pages: [], activeQuote: "", zoomPct: 100 };
  window._pdfPagesCache = window._pdfPagesCache || new Map();

  function normToken(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function ensurePdfReaderPanel() {
    let el = document.getElementById("pdf-reader-dock");
    if (el) return el;
    el = document.createElement("div");
    el.id = "pdf-reader-dock";
    el.className = "dockable-panel panel-floating hidden";
    el.dataset.panelKey = "pdf_reader";
    el.innerHTML = `
      <div id="pdf-reader-header" class="tree-popover-header" style="flex:0 0 auto;height:36px;min-height:36px;display:flex;justify-content:space-between;align-items:center;padding:0 10px;box-sizing:border-box;cursor:move;">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;">
          <span style="font-weight:700;white-space:nowrap;">PDF Reader</span>
          <div style="display:inline-flex;gap:3px;flex-shrink:0;">
            <button type="button" id="pdf-tab-sources" class="btn btn-sm btn-primary" style="padding:1px 7px;font-size:10px;" onclick="switchPdfReaderTab('sources')">Sources</button>
            <button type="button" id="pdf-tab-draft" class="btn btn-sm btn-outline" style="padding:1px 7px;font-size:10px;" onclick="switchPdfReaderTab('audits')">Audits</button>
          </div>
          <span id="pdf-reader-filename" class="muted" style="font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
        </div>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          <span id="pdf-zoom-badge" class="muted" onclick="setPdfReaderZoom(100)" title="Ctrl+Scroll to zoom · Click to reset 100%" style="font-size:10px;font-family:var(--font-mono);cursor:pointer;padding:0 4px;">100%</span>
          <button type="button" class="btn btn-sm btn-outline" id="pdf-fullscreen-btn" title="Toggle Fullscreen" onclick="togglePdfReaderFullscreen()">⛶</button>
          <button type="button" class="btn btn-sm btn-outline panel-dock-btn" title="Dock / Undock panel" onclick="togglePdfReaderDock()">↙</button>
        </div>
      </div>
      <div id="pdf-reader-body" class="panel-scroll-body" style="flex:1 1 auto;min-height:0;overflow:auto;padding:12px;background:var(--bg-input);display:flex;flex-direction:column;align-items:center;"></div>
    `;
    document.body.appendChild(el);
    [["n","top:0;left:6px;right:6px;height:6px;cursor:ns-resize;"],["s","bottom:0;left:6px;right:6px;height:6px;cursor:ns-resize;"],["e","right:0;top:6px;bottom:6px;width:6px;cursor:ew-resize;"],["w","left:0;top:6px;bottom:6px;width:6px;cursor:ew-resize;"],["nw","top:0;left:0;width:10px;height:10px;cursor:nwse-resize;"],["ne","top:0;right:0;width:10px;height:10px;cursor:nesw-resize;"],["sw","bottom:0;left:0;width:10px;height:10px;cursor:nesw-resize;"],["se","bottom:0;right:0;width:10px;height:10px;cursor:nwse-resize;"]].forEach(([dir, css]) => {
      const h = document.createElement("div");
      h.style.cssText = `position:absolute;z-index:95;${css}`;
      h.onmousedown = (e) => {
        if (!el.classList.contains("panel-floating") || el.classList.contains("pdf-reader-fullscreen")) return;
        e.preventDefault(); e.stopPropagation();
        const r = el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
        const mv = (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          let nl = r.left, nt = r.top, nw = r.width, nh = r.height;
          if (dir.includes("e")) nw = Math.max(300, r.width + dx);
          if (dir.includes("s")) nh = Math.max(220, r.height + dy);
          if (dir.includes("w")) { nw = Math.max(300, r.width - dx); nl = r.right - nw; }
          if (dir.includes("n")) { nh = Math.max(220, r.height - dy); nt = r.bottom - nh; }
          el.style.setProperty("left", `${Math.round(nl)}px`, "important");
          el.style.setProperty("top", `${Math.round(nt)}px`, "important");
          el.style.setProperty("width", `${Math.round(nw)}px`, "important");
          el.style.setProperty("height", `${Math.round(nh)}px`, "important");
        };
        const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
        window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
      };
      el.appendChild(h);
    });
    return el;
  }

  window.togglePdfReaderDock = function () {
    const el = ensurePdfReaderPanel();
    if (!el) return;
    if (el.classList.contains("panel-floating")) window.dockPanelToSide("pdf_reader", "right");
    else window.floatPanelWindow("pdf_reader");
  };

  window.closeBuiltInPdfViewer = function () {
    const el = document.getElementById("pdf-reader-dock");
    if (!el) return;
    if (!el.classList.contains("panel-floating")) window.floatPanelWindow("pdf_reader");
    el.classList.remove("pdf-reader-fullscreen");
    el.classList.add("hidden");
    el.style.setProperty("display", "none", "important");
    if (window.network && Number(document.getElementById("physics-damping")?.value || 55) < 100) window.network.startSimulation();
    document.getElementById("quote-selection-plus-btn")?.remove();
  };

function findQuoteWordBoxes(words, quoteText) {
    const qWords = String(quoteText || "").replace(/-\s+/g, "").split(/\s+/).map(normToken).filter((t) => t.length >= 2);
    if (qWords.length < 2 || !words || !words.length) return [];
    const wNorms = words.map((w) => normToken(w.text));
    const matches = [];
    for (let i = 0; i < wNorms.length; i++) {
      if (!wNorms[i] || (!wNorms[i].includes(qWords[0]) && !qWords[0].includes(wNorms[i]))) continue;
      let qi = 0;
      let j = i;
      while (j < wNorms.length && qi < qWords.length && (j - i) <= qWords.length * 2 + 6) {
        const wt = wNorms[j];
        if (!wt) { j++; continue; }
        if (wt === qWords[qi] || (wt.length >= 3 && qWords[qi].includes(wt)) || (qWords[qi].length >= 3 && wt.includes(qWords[qi]))) {
          qi++;
        } else if (qi > 0 && wt.length >= 3) {
          break;
        }
        j++;
      }
      if (qi >= Math.max(2, Math.floor(qWords.length * 0.85))) {
        matches.push(words.slice(i, j));
        i = j - 1;
      }
    }
    return matches;
  }

function paintMergedPageHighlights(pageSvg, rawRects, accentColor) {
    if (!pageSvg) return;
    pageSvg.querySelectorAll(".pdf-quote-hl-rect").forEach((n) => n.remove());
    if (!rawRects.length) return;
    // Iteratively merge any rectangles that share the same line (>45% vertical overlap) and overlap horizontally
    let rects = rawRects.map((r) => ({ ...r }));
    let changed = true;
    while (changed) {
      changed = false;
      const next = [];
      for (const rc of rects) {
        const h1 = Math.max(1, rc.y1 - rc.y0);
        const hit = next.find((m) => {
          const h2 = Math.max(1, m.y1 - m.y0);
          const ovY = Math.min(m.y1, rc.y1) - Math.max(m.y0, rc.y0);
          return ovY > Math.min(h1, h2) * 0.45 && rc.x0 <= m.x1 + 4 && rc.x1 >= m.x0 - 4;
        });
        if (hit) {
          hit.x0 = Math.min(hit.x0, rc.x0); hit.y0 = Math.min(hit.y0, rc.y0);
          hit.x1 = Math.max(hit.x1, rc.x1); hit.y1 = Math.max(hit.y1, rc.y1);
          hit.isTarget = hit.isTarget || rc.isTarget; if (!hit.qObj && rc.qObj) hit.qObj = rc.qObj;
          changed = true;
        } else {
          next.push({ ...rc });
        }
      }
      rects = next;
    }
    const svgNs = pageSvg.namespaceURI;
    for (const lg of rects) {
      const r = document.createElementNS(svgNs, "rect");
      r.setAttribute("class", "pdf-quote-hl-rect" + (lg.isTarget ? " pdf-quote-hl-pulse" : ""));
      r.setAttribute("x", String(lg.x0)); r.setAttribute("y", String(lg.y0));
      r.setAttribute("width", String(Math.max(2, lg.x1 - lg.x0)));
      r.setAttribute("height", String(Math.max(4, lg.y1 - lg.y0)));
      r.setAttribute("rx", "0");
      const isNoteHl = lg.qObj && lg.qObj.kind === "note"; r.setAttribute("fill", isNoteHl ? "#eab308" : "#2563eb"); r.setAttribute("fill-opacity", lg.isTarget ? "0.52" : "0.40");
      r.setAttribute("stroke", "none");
      r.style.pointerEvents = "auto"; r.style.cursor = "pointer"; r.setAttribute("title", lg.qObj ? `${lg.qObj.kind === "note" ? "Edit Note" : "Edit Claim"}: ${lg.qObj.label}` : "Click to edit linked Note or Claim"); r.onclick = (ev) => { ev.stopPropagation(); if (lg.qObj) window.openQuoteEditPrompt(lg.qObj); };
      pageSvg.appendChild(r);
    }
  }

  window.refreshPdfHighlights = function () {
    const st = window._activePdfViewerState;
    const body = document.getElementById("pdf-reader-body");
    if (!body || !st.pages.length) return;
    const quotes = window._activeSourceQuotes || [];
    const accentColor = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#0284c7";
    const resolvedPageByQuote = new Map();

    const syncBadges = () => {
      document.querySelectorAll(".clickable-quote-chip, [data-qtext]").forEach((chip) => {
        const truePg = resolvedPageByQuote.get(chip.dataset.qtext || "");
        if (truePg) { chip.dataset.page = String(truePg); const sp = chip.querySelector("span"); if (sp && sp.textContent.includes("PDF")) sp.textContent = `[PDF p.${truePg} ↗]`; }
      });
    };

    const allQuotes = quotes.map((q) => q.quote_text).filter(Boolean);
    if (!allQuotes.length || !st.filename) {
      body.querySelectorAll(".pdf-quote-hl-rect").forEach((n) => n.remove());
      return;
    }

    fetch(`/api/sources/attachment/${encodeURIComponent(st.filename)}/locate-quotes`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quotes: allQuotes }),
    }).then((r) => r.json()).then((locData) => {
      const pageRectsMap = new Map();
      const matchedTexts = new Set();
      (locData.matches || []).forEach((m) => {
        matchedTexts.add(m.quote_text);
        if (!resolvedPageByQuote.has(m.quote_text)) resolvedPageByQuote.set(m.quote_text, m.page);
        const isT = Boolean(st.activeQuote && normToken(m.quote_text) === normToken(st.activeQuote));
        const list = pageRectsMap.get(m.page) || [];
        const qObj = quotes.find((q) => q.quote_text === m.quote_text); (m.rects || []).forEach((rc) => list.push({ x0: rc.x0, y0: rc.y0, x1: rc.x1, y1: rc.y1, isTarget: isT, qObj }));
        pageRectsMap.set(m.page, list);
      });
      // Fallback to client-side word matcher only for any quote not matched by server search_for
      quotes.filter((q) => !matchedTexts.has(q.quote_text)).forEach((qObj) => {
        st.pages.forEach((p) => {
          const hits = findQuoteWordBoxes(p.words, qObj.quote_text);
          if (!hits.length) return;
          if (!resolvedPageByQuote.has(qObj.quote_text)) resolvedPageByQuote.set(qObj.quote_text, p.page);
          const isT = Boolean(st.activeQuote && normToken(qObj.quote_text) === normToken(st.activeQuote));
          const list = pageRectsMap.get(p.page) || [];
          hits.forEach((seq) => seq.forEach((w) => list.push({ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, isTarget: isT, qObj })));
          pageRectsMap.set(p.page, list);
        });
      });
      syncBadges();
      st.pages.forEach((p) => {
        paintMergedPageHighlights(body.querySelector(`.pdf-page-frame[data-page="${p.page}"] svg`), pageRectsMap.get(p.page) || [], accentColor);
      });
      const pulse = body.querySelector(".pdf-quote-hl-pulse");
      if (pulse && st.activeQuote) {
        const bR = body.getBoundingClientRect(), eR = pulse.getBoundingClientRect();
        body.scrollTo({ top: Math.max(0, body.scrollTop + (eR.top - bR.top) - bR.height * 0.35), behavior: "smooth" });
      }
    }).catch(() => {});
  };

  


  function findClauseBoxesResilient(words, clauseText) {
    const qWords = String(clauseText || "").replace(/-\s+/g, "").split(/\s+/).map(normToken).filter((t) => t.length >= 3 && !/^\d+$/.test(t));
    if (qWords.length < 2 || !words || !words.length) return [];
    const wNorms = words.map((w) => normToken(w.text));
    const matches = [];
    for (let i = 0; i < wNorms.length; i++) {
      if (!wNorms[i] || (wNorms[i] !== qWords[0] && !(wNorms[i].length >= 4 && qWords[0].startsWith(wNorms[i])))) continue;
      let qi = 1, j = i + 1, misses = 0;
      while (j < wNorms.length && qi < qWords.length && (j - i) <= qWords.length * 2 + 12) {
        const wt = wNorms[j];
        if (!wt || wt.length <= 2 || /^\d+$/.test(wt)) { j++; continue; }
        if (wt === qWords[qi] || (wt.length >= 4 && (wt.startsWith(qWords[qi]) || qWords[qi].startsWith(wt)))) {
          qi++;
          misses = 0;
        } else {
          misses++;
          if (misses > 3) break;
        }
        j++;
      }
      if (qi >= Math.max(2, Math.floor(qWords.length * 0.65))) {
        matches.push(words.slice(i, j));
        break;
      }
    }
    return matches;
  }

  function findBracketedCitationBoxes(words, rawSpan) {
    const qWords = String(rawSpan || "").replace(/-\s+/g, "").split(/\s+/).map(normToken).filter((t) => t.length >= 2);
    if (qWords.length < 2 || !words || !words.length) return [];
    const inBracket = new Array(words.length).fill(false);
    let depth = 0;
    for (let k = 0; k < words.length; k++) {
      const raw = String(words[k].text || "");
      if (raw.includes("[") || raw.includes("(")) depth++;
      if (depth > 0) inBracket[k] = true;
      if (raw.includes("]") || raw.includes(")")) depth = Math.max(0, depth - 1);
    }
    const wNorms = words.map((w) => normToken(w.text));
    const matches = [];
    for (let i = 0; i < wNorms.length; i++) {
      if (!inBracket[i] || (!wNorms[i].startsWith(qWords[0]) && !qWords[0].startsWith(wNorms[i]))) continue;
      let qi = 1, j = i + 1;
      while (j < wNorms.length && qi < qWords.length && (j - i) <= qWords.length + 3) {
        if (!inBracket[j]) break;
        const wt = wNorms[j];
        if (!wt) { j++; continue; }
        if (wt === qWords[qi] || (wt.length >= 3 && (wt.startsWith(qWords[qi]) || qWords[qi].startsWith(wt)))) qi++;
        else if (wt.length >= 2) break;
        j++;
      }
      if (qi === qWords.length) {
        matches.push(words.slice(i, j));
        i = j - 1;
      }
    }
    return matches;
  }

  window._draftPdfState = window._draftPdfState || { filename: "", draftText: "", pages: [], items: [], history: [], activeItemIdx: -1, tab: "sources" };

  function ensurePdfVisibleKeepSize(el) {
    const wasHidden = el.classList.contains("hidden") || getComputedStyle(el).display === "none";
    el.classList.remove("hidden");
    el.style.removeProperty("display");
    if (wasHidden && el.parentElement?.id !== "right-sidebar" && !el.classList.contains("pdf-reader-fullscreen")) {
      const curL = parseInt(el.style.left || "0", 10) || Math.max(48, Math.round(window.innerWidth * 0.24));
      const curT = parseInt(el.style.top || "0", 10) || 52;
      const curW = el.style.width && el.style.width !== "100%" ? el.style.width : "620px";
      const curH = el.style.height && el.style.height !== "auto" ? el.style.height : "78vh";
      window.floatPanelWindow("pdf_reader", curL, curT);
      el.style.setProperty("width", curW, "important");
      el.style.setProperty("height", curH, "important");
    }
  }

  window.switchPdfReaderTab = function (tab) {
    const prevTab = window._draftPdfState.tab;
    window._draftPdfState.tab = tab === "audits" ? "audits" : "sources";
    const tSrc = document.getElementById("pdf-tab-sources"), tAud = document.getElementById("pdf-tab-draft");
    if (tSrc) tSrc.className = tab === "sources" ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
    if (tAud) tAud.className = tab === "audits" ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
    if (tab === "audits") return window.renderDraftPdfViewer();
    if (prevTab === "sources" || !window._activePdfViewerState?.filename) {
      if (typeof window.renderProjectPdfDirectory === "function") return window.renderProjectPdfDirectory();
    }
    window.openBuiltInPdfViewer(window._activePdfViewerState.filename, window._activePdfViewerState.sourceId, window._activePdfViewerState.activeQuote);
  };

  window.deleteSavedDraftAudit = function (hIdx, ev) {
    if (ev) ev.stopPropagation();
    const dst = window._draftPdfState;
    const removed = (dst.history || []).splice(hIdx, 1)[0];
    if (removed && removed.filename === dst.filename) {
      const next = dst.history[0];
      if (next) {
        Object.assign(dst, { filename: next.filename, draftText: next.draftText, pages: next.pages || [], items: next.items || [], activeItemIdx: -1 });
      } else {
        Object.assign(dst, { filename: "", draftText: "", pages: [], items: [], activeItemIdx: -1 });
      }
    }
    window.renderDraftPdfViewer();
    if (typeof showToast === "function") showToast("Removed audited draft.", 2400);
  };

  window.removeSourcePdfFromDirectory = async function (sourceId, storedName, ev) {
    if (ev) ev.stopPropagation();
    try {
      const res = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/attachments/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stored_name: storedName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to remove PDF");
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      if (window._activePdfViewerState?.filename === storedName) {
        window._activePdfViewerState = { sourceId: "", filename: "", pages: [], activeQuote: "", zoomPct: 100 };
      }
      if (typeof renderSidebarMetadata === "function" && window.activeSelectedNode === sourceId) renderSidebarMetadata(sourceId);
      window.renderProjectPdfDirectory();
      if (typeof showToast === "function") showToast("Removed PDF from project.", 2600);
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message, 3500);
    }
  };

  window.loadSavedDraftAudit = function (hIdx) {
    const entry = window._draftPdfState.history[hIdx];
    if (!entry) return;
    Object.assign(window._draftPdfState, { filename: entry.filename, draftText: entry.draftText, pages: entry.pages || [], items: entry.items || [], activeItemIdx: -1 });
    window.renderDraftPdfViewer();
  };

  window.handlePdfTabAuditFile = async function (inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById("audit-tab-status");
    if (statusEl) statusEl.textContent = `Extracting & auditing ${file.name}...`;
    try {
      const fd = new FormData();
      fd.append("file", file);
      const exRes = await fetch("/api/discover/extract-draft-text", { method: "POST", body: fd });
      const exData = await exRes.json();
      if (!exRes.ok) throw new Error(exData.detail || "Could not read draft file");
      Object.assign(window._draftPdfState, { filename: exData.filename || file.name, draftText: exData.text || "", pages: exData.pages || [], items: [] });
      window.renderDraftPdfViewer();
      await window.runPdfTabDraftAudit();
    } catch (err) {
      if (statusEl) statusEl.textContent = err.message;
    } finally {
      inputEl.value = "";
    }
  };

  window.runPdfTabDraftAudit = async function () {
    const box = document.getElementById("audit-tab-textarea");
    const draft = (box ? box.value : window._draftPdfState.draftText || "").trim();
    if (!draft) return;
    window._draftPdfState.draftText = draft;
    const btn = document.getElementById("audit-tab-run-btn"), statusEl = document.getElementById("audit-tab-status");
    if (btn) { btn.disabled = true; btn.textContent = "Auditing..."; }
    if (statusEl) statusEl.textContent = "Locating citations in draft...";
    try {
      const _k = (document.getElementById("topbar-api-key")?.value || document.getElementById("ont-llm-key")?.value || window._bibsortApiState?.apiKey || "").trim();
      const _u = (document.getElementById("topbar-api-url")?.value || document.getElementById("ont-llm-url")?.value || window._bibsortApiState?.baseUrl || "").trim();
      const _m = (document.getElementById("topbar-api-model")?.value || document.getElementById("ont-llm-model")?.value || window._bibsortApiState?.model || "").trim();
      const res = await fetch("/api/discover/verify-draft-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft_text: draft, llm_api_key: _k, llm_base_url: _u, llm_model: _m, rate_limit_guard: localStorage.getItem("bibsort_rate_limit_guard") !== "0" }),
      });
      if (!res.ok || !res.body) throw new Error("Open a project first");
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "", fname = window._draftPdfState.filename || "Pasted Draft Excerpt";
      window._draftPdfState.filename = fname;

      const saveHist = (items) => {
        const st = { supported: 0, contradicted: 0, unverified: 0 };
        items.forEach((x) => { st[x.verdict] = (st[x.verdict] || 0) + 1; });
        const hist = window._draftPdfState.history || [];
        const existingIdx = hist.findIndex((h) => h.filename === fname);
        const rec = { filename: fname, draftText: draft, pages: window._draftPdfState.pages || [], items, stats: st, timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) };
        if (existingIdx >= 0) hist[existingIdx] = rec; else hist.unshift(rec);
        window._draftPdfState.history = hist;
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const ln of lines) {
          if (!ln.trim()) continue;
          const msg = JSON.parse(ln);
          if (msg.type === "init") {
            window._draftPdfState.items = msg.items || [];
            saveHist(window._draftPdfState.items);
            window.renderDraftPdfViewer();
            const stEl = document.getElementById("audit-tab-status");
            if (stEl) stEl.textContent = `Found ${msg.total} citations — auditing in real time...`;
          } else if (msg.type === "batch") {
            (msg.updates || []).forEach((u) => { window._draftPdfState.items[u.idx] = u.item; });
            saveHist(window._draftPdfState.items);
            if (typeof window.paintDraftPageAnnotations === "function") window.paintDraftPageAnnotations();
            const stEl = document.getElementById("audit-tab-status");
            if (stEl) stEl.textContent = `Audited ${msg.completed} / ${msg.auditable_total} library citations...`;
          } else if (msg.type === "done") {
            window._draftPdfState.items = msg.items || window._draftPdfState.items;
            saveHist(window._draftPdfState.items);
            window.renderDraftPdfViewer();
          }
        }
      }
    } catch (err) {
      const stEl = document.getElementById("audit-tab-status");
      if (stEl) stEl.textContent = err.message;
    } finally {
      const b2 = document.getElementById("audit-tab-run-btn");
      if (b2) { b2.disabled = false; b2.textContent = "Verify Citations"; }
    }
  };

  window.inspectDraftClauseGroup = function (claimText) {
    const items = (window._draftPdfState.items || []).filter((it) => (it.claim || "") === claimText);
    const banner = document.getElementById("draft-pdf-active-banner");
    if (!items.length || !banner) return;
    banner.classList.remove("hidden");
    const cardsHtml = items.map((it) => {
      const col = it.verdict === "supported" ? "var(--status-green,#16a34a)" : (it.verdict === "contradicted" ? "#dc2626" : "#d97706");
      const lbl = it.verdict === "supported" ? "✓ SUPPORTED" : (it.verdict === "contradicted" ? "✕ CONTRADICTED" : "? UNVERIFIED");
      const linkBtn = it.in_library
        ? `<button type="button" class="btn btn-sm btn-outline" style="font-size:9.5px;padding:1px 7px;flex-shrink:0;" onclick="inspectLibraryPaper('${String(it.source_id).replace(/'/g, "\'")}')">Open Source ↗</button>`
        : `<button type="button" class="btn btn-sm btn-primary" style="font-size:9.5px;padding:1px 7px;flex-shrink:0;" onclick="openModal('discovery-modal');searchGapInDiscovery('${String(it.author + ' ' + it.year).replace(/'/g, "\'")}')">Find in OpenAlex ↗</button>`;
      return `<div style="padding:6px 8px;border:1px solid var(--border-dim);border-left:3px solid ${col};border-radius:3px;background:var(--bg-elevated);margin-top:5px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:2px;"><div style="display:flex;align-items:center;gap:5px;min-width:0;"><span style="background:${col};color:#fff;padding:1px 5px;border-radius:3px;font-size:9px;font-weight:700;flex-shrink:0;">${lbl}</span><b style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.citation_label}${it.title ? " — " + it.title : ""}</b></div>${linkBtn}</div><div class="muted" style="font-size:10.5px;">${it.rationale}</div>${it.quote ? `<div class="provenance-quote" style="font-size:10.5px;line-height:1.35;margin-top:4px;"><span class="provenance-quote-badge" style="margin-right:4px;">❝ EVIDENCE</span>“${it.quote}”</div>` : ""}</div>`;
    }).join("");
    banner.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;"><div style="font-size:11px;line-height:1.4;"><b>Audited Claim (${items.length} citation${items.length === 1 ? "" : "s"}):</b> “${claimText}”</div><button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 6px;flex-shrink:0;" onclick="document.getElementById('draft-pdf-active-banner').classList.add('hidden')">✕</button></div><div style="max-height:210px;overflow-y:auto;margin-top:2px;">${cardsHtml}</div>`;
  };

  window.inspectDraftHighlightItem = function (idx) {
    const it = window._draftPdfState.items[idx], banner = document.getElementById("draft-pdf-active-banner");
    if (!it || !banner) return;
    const col = it.verdict === "supported" ? "var(--status-green,#16a34a)" : (it.verdict === "contradicted" ? "#dc2626" : "#d97706");
    const lbl = it.verdict === "supported" ? "✓ SUPPORTED" : (it.verdict === "contradicted" ? "✕ CONTRADICTED" : "? UNVERIFIED");
    const linkBtn = it.in_library
      ? `<button type="button" class="btn btn-sm btn-primary" style="font-size:10px;padding:2px 8px;" onclick="inspectLibraryPaper('${String(it.source_id).replace(/'/g, "\'")}')">Open Source ↗</button>`
      : `<button type="button" class="btn btn-sm btn-primary" style="font-size:10px;padding:2px 8px;" onclick="openModal('discovery-modal');searchGapInDiscovery('${String(it.author + ' ' + it.year).replace(/'/g, "\'")}')">Find in OpenAlex ↗</button>`;
    banner.classList.remove("hidden");
    banner.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;"><div style="display:flex;align-items:center;gap:6px;min-width:0;"><span style="background:${col};color:#fff;padding:1px 6px;border-radius:3px;font-size:9.5px;font-weight:700;flex-shrink:0;">${lbl}</span><b style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.citation_label}${it.title ? " — " + it.title : ""}</b></div><div style="display:flex;gap:5px;flex-shrink:0;">${linkBtn}<button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:1px 6px;" onclick="document.getElementById('draft-pdf-active-banner').classList.add('hidden')">✕</button></div></div><div class="muted" style="font-size:11px;margin-bottom:4px;">${it.rationale}</div>${it.quote ? `<div class="provenance-quote" style="font-size:11px;line-height:1.4;margin:0;"><span class="provenance-quote-badge" style="margin-right:5px;">❝ SOURCE EVIDENCE</span>“${it.quote}”</div>` : ""}`;
  };

  window.scrollToDraftCitation = function (idx) {
    const body = document.getElementById("pdf-reader-body"), rect = body?.querySelector(`.draft-cit-rect[data-cidx="${idx}"]`);
    window.inspectDraftHighlightItem(idx);
    if (rect && body) {
      const bR = body.getBoundingClientRect(), eR = rect.getBoundingClientRect();
      body.scrollTo({ top: Math.max(0, body.scrollTop + (eR.top - bR.top) - bR.height * 0.35), behavior: "smooth" });
    }
  };

  window.renderDraftPdfViewer = function () {
    const el = ensurePdfReaderPanel(), body = document.getElementById("pdf-reader-body"), nameEl = document.getElementById("pdf-reader-filename"), dst = window._draftPdfState;
    if (!el || !body) return;
    ensurePdfVisibleKeepSize(el);
    if (nameEl) nameEl.textContent = dst.filename ? `— ${dst.filename}` : "— Audited Papers";
    const docSvg = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M9.5 1.5H4a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5L9.5 1.5z"/><polyline points="9.5 1.5 9.5 5.5 13.5 5.5"/></svg>';
    const histHtml = (dst.history || []).length
      ? `<div style="width:100%;max-width:760px;display:flex;flex-direction:column;gap:6px;margin-bottom:10px;"><div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);padding-bottom:4px;border-bottom:1px solid var(--border-dim);">Audited Papers (${dst.history.length})</div>${dst.history.map((h, i) => { const act = h.filename === dst.filename, st = h.stats || {}; return `<div style="background:var(--bg-panel);border:1px solid ${act ? "var(--accent)" : "var(--border-dim)"};border-radius:4px;padding:7px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;" onclick="loadSavedDraftAudit(${i})"><div style="display:flex;align-items:center;gap:7px;min-width:0;"><span style="color:var(--accent);display:inline-flex;">${docSvg}</span><div style="min-width:0;"><div style="font-weight:700;font-size:11.5px;color:var(--text-bright);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${h.filename}</div><div class="muted" style="font-size:10.5px;">✓ ${st.supported || 0} Supported · ✕ ${st.contradicted || 0} Contradicted · ? ${st.unverified || 0} Unverified · ${h.timestamp || ""}</div></div></div><div style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0;"><span class="btn btn-sm ${act ? "btn-primary" : "btn-outline"}" style="font-size:10px;padding:2px 8px;">${act ? "Viewing" : "Open ↗"}</span><button type="button" class="btn btn-sm" onclick="deleteSavedDraftAudit(${i}, event)" title="Remove audited draft" style="padding:3px 6px;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(220,38,38,0.68);color:#f87171;background:rgba(220,38,38,0.14);border-radius:3px;cursor:pointer;"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 4.5 13.5 4.5"/><path d="M6 4.5V2.8a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.7"/><path d="M4 4.5l.7 8.7a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8l.7-8.7"/><line x1="6.7" y1="7.2" x2="6.7" y2="11.2"/><line x1="9.3" y1="7.2" x2="9.3" y2="11.2"/></svg></button></div></div>`; }).join("")}</div>`
      : "";
    const auditBox = `<div style="width:100%;max-width:760px;margin-bottom:10px;padding:9px 10px;background:var(--bg-elevated);border:1px solid var(--border-hard);border-radius:4px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;"><span style="font-weight:700;font-size:11.5px;">Draft Citation Auditor</span><div style="display:inline-flex;gap:6px;align-items:center;"><input type="file" id="audit-tab-file-input" accept=".pdf,.txt,.md" class="hidden" onchange="handlePdfTabAuditFile(this)" /><button type="button" class="btn btn-sm btn-outline" style="font-size:10.5px;padding:2px 8px;display:inline-flex;align-items:center;gap:5px;" onclick="document.getElementById('audit-tab-file-input')?.click()">${docSvg} <span>Upload PDF</span></button><button type="button" id="audit-tab-run-btn" class="btn btn-primary btn-sm" style="font-size:10.5px;padding:2px 9px;" onclick="runPdfTabDraftAudit()">Verify Citations</button></div></div><textarea id="audit-tab-textarea" rows="2" placeholder="Upload a manuscript PDF above or paste draft text with inline citations..." style="width:100%;min-height:54px;resize:vertical;padding:6px 8px;font-size:11.5px;line-height:1.4;">${dst.draftText || ""}</textarea><div id="audit-tab-status" class="muted" style="font-size:10.5px;margin-top:4px;">${dst.items?.length ? `Audited ${(dst.items || []).length} citations — click any highlighted citation below to inspect source evidence.` : ""}</div></div>`;
    const chips = (dst.items || []).map((it, idx) => { const col = it.verdict === "supported" ? "var(--status-green,#16a34a)" : (it.verdict === "contradicted" ? "#dc2626" : "#d97706"); return `<button type="button" class="btn btn-sm btn-outline" style="font-size:10px;padding:2px 7px;border-left:3px solid ${col};" onclick="scrollToDraftCitation(${idx})">${it.citation_label}</button>`; }).join("");
    const cardsFallback = (!dst.pages?.length && dst.items?.length) ? `<div style="width:100%;max-width:760px;display:flex;flex-direction:column;gap:6px;">${dst.items.map((it, idx) => { const col = it.verdict === "supported" ? "var(--status-green,#16a34a)" : (it.verdict === "contradicted" ? "#dc2626" : "#d97706"); return `<div style="padding:7px 9px;border:1px solid var(--border-dim);border-left:3px solid ${col};border-radius:4px;background:var(--bg-panel);cursor:pointer;" onclick="inspectDraftHighlightItem(${idx})"><b>${it.citation_label}</b> · <span class="muted" style="font-size:11px;">${it.rationale}</span></div>`; }).join("")}</div>` : "";
    body.innerHTML = histHtml + auditBox + (chips ? `<div style="width:100%;max-width:760px;display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px;">${chips}</div>` : "") + '<div id="draft-pdf-active-banner" class="hidden" style="position:sticky;top:0;z-index:20;width:100%;max-width:760px;margin-bottom:10px;padding:9px 11px;background:var(--bg-panel);border:1px solid var(--border-hard);border-radius:4px;box-shadow:0 6px 20px rgba(0,0,0,0.45);"></div>' + cardsFallback + '<div id="draft-pdf-pages-host" style="display:flex;flex-direction:column;gap:14px;align-items:center;width:100%;"></div>';
    if (!dst.pages?.length) return;
    const zoom = (window._activePdfViewerState?.zoomPct || 100) / 100, svgNs = ["http://", "www.w3.org", "/2000/svg"].join("");
    const host = document.getElementById("draft-pdf-pages-host");
    dst.pages.forEach((p) => {
      const frame = document.createElement("div"); frame.className = "pdf-page-frame"; frame.dataset.page = String(p.page);
      frame.setAttribute("style", `position:relative;width:${Math.round(p.width * 0.72 * zoom)}px;height:${Math.round(p.height * 0.72 * zoom)}px;background:#fff;box-shadow:0 4px 18px rgba(0,0,0,0.4);flex-shrink:0;`);
      const img = document.createElement("img"); img.src = p.image_data_url; img.setAttribute("style", "width:100%;height:100%;display:block;pointer-events:none;"); frame.appendChild(img);
      const svg = document.createElementNS(svgNs, "svg"); svg.setAttribute("viewBox", `0 0 ${p.width} ${p.height}`); svg.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;");
      frame.appendChild(svg); host.appendChild(frame);
    });
    if (typeof window.paintDraftPageAnnotations === "function") window.paintDraftPageAnnotations();
  };

  window.paintDraftPageAnnotations = function () {
    const dst = window._draftPdfState, svgNs = ["http://", "www.w3.org", "/2000/svg"].join("");
    document.querySelectorAll("#pdf-reader-body button[onclick^='scrollToDraftCitation(']").forEach((btn, idx) => {
      const it = dst.items[idx];
      if (it) btn.style.borderLeftColor = it.verdict === "supported" ? "var(--status-green,#16a34a)" : (it.verdict === "contradicted" ? "#dc2626" : "#d97706");
    });

    const consumedItemIdxs = new Set();

    (dst.pages || []).forEach((p) => {
      const svg = document.querySelector(`.pdf-page-frame[data-page="${p.page}"] svg`);
      if (!svg || !p.words?.length) return;
      while (svg.firstChild) svg.removeChild(svg.firstChild);

      const inBracket = new Array(p.words.length).fill(false), bracketStartOf = new Array(p.words.length).fill(-1);
      let depth = 0, curStart = -1;
      for (let k = 0; k < p.words.length; k++) {
        const raw = String(p.words[k].text || "");
        if (raw.includes("[") || raw.includes("(")) { if (depth === 0) curStart = k; depth++; }
        if (depth > 0) { inBracket[k] = true; bracketStartOf[k] = curStart; }
        if (raw.includes("]") || raw.includes(")")) { depth = Math.max(0, depth - 1); if (depth === 0) curStart = -1; }
      }
      const wNorms = p.words.map((w) => normToken(w.text));
      const bracketItemsMap = new Map();
      const citSpansToDraw = [];

      for (let i = 0; i < wNorms.length; i++) {
        if (!inBracket[i]) continue;
        let matchedIdx = -1, matchedYrWord = -1;
        for (let idx = 0; idx < (dst.items || []).length; idx++) {
          if (consumedItemIdxs.has(idx)) continue;
          const it = dst.items[idx];
          const auTok = normToken(String(it.author || "").split(/\s+/)[0]);
          const yrTok = String(it.year || "").slice(0, 4);
          if (!auTok || !yrTok) continue;
          if (wNorms[i] !== auTok && !(auTok.length >= 4 && wNorms[i].startsWith(auTok))) continue;
          for (let j = i; j < Math.min(wNorms.length, i + 8); j++) {
            if (!inBracket[j]) break;
            if (wNorms[j].includes(yrTok)) { matchedIdx = idx; matchedYrWord = j; break; }
          }
          if (matchedIdx >= 0) break;
        }
        if (matchedIdx >= 0) {
          consumedItemIdxs.add(matchedIdx);
          const bStart = bracketStartOf[i];
          if (bStart >= 0) {
            const arr = bracketItemsMap.get(bStart) || [];
            arr.push(matchedIdx);
            bracketItemsMap.set(bStart, arr);
          }
          citSpansToDraw.push({ idx: matchedIdx, wStart: i, wEnd: matchedYrWord });
          i = matchedYrWord;
        }
      }

      bracketItemsMap.forEach((idxs, bStart) => {
        if (bStart <= 0) return;
        let cStart = bStart - 1;
        while (cStart > 0) {
          const prevRaw = String(p.words[cStart - 1].text || "");
          if (inBracket[cStart - 1] || prevRaw.includes("]") || prevRaw.includes(")")) break;
          if (/[.!?]["'\u201d]?\d*$/.test(prevRaw) && !/\b(?:et|al|e\.g|i\.e|vs|fig|eq|dr|mr|ms|prof)\.$/i.test(prevRaw)) break;
          if ((bStart - cStart) > 55) break;
          cStart--;
        }
        const clauseWords = p.words.slice(cStart, bStart).filter((_, off) => !inBracket[cStart + off]);
        if (clauseWords.length < 2) return;
        const boundItems = idxs.map((k) => dst.items[k]).filter(Boolean);
        const ulCol = boundItems.some((x) => x.verdict === "contradicted") ? "#dc2626" : (boundItems.length > 0 && boundItems.every((x) => x.verdict === "supported") ? "#16a34a" : "#0284c7");
        const byLine = new Map();
        clauseWords.forEach((w) => {
          const ly = Math.round(w.y1 / 6) * 6, cur = byLine.get(ly);
          if (!cur) byLine.set(ly, { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 });
          else { cur.x0 = Math.min(cur.x0, w.x0); cur.y0 = Math.min(cur.y0, w.y0); cur.x1 = Math.max(cur.x1, w.x1); cur.y1 = Math.max(cur.y1, w.y1); }
        });
        const lineRects = [];
        byLine.forEach((ln) => {
          const u = document.createElementNS(svgNs, "rect");
          u.setAttribute("x", String(ln.x0)); u.setAttribute("y", String(ln.y1 + 1)); u.setAttribute("width", String(Math.max(6, ln.x1 - ln.x0))); u.setAttribute("height", "2");
          u.setAttribute("fill", ulCol); u.setAttribute("fill-opacity", "0.85"); u.setAttribute("style", "pointer-events:none;");
          svg.appendChild(u);
          const hit = document.createElementNS(svgNs, "rect");
          hit.setAttribute("x", String(ln.x0)); hit.setAttribute("y", String(ln.y0)); hit.setAttribute("width", String(Math.max(6, ln.x1 - ln.x0))); hit.setAttribute("height", String(Math.max(8, (ln.y1 - ln.y0) + 3)));
          hit.setAttribute("fill", ulCol); hit.setAttribute("fill-opacity", "0"); hit.setAttribute("style", "pointer-events:auto;cursor:pointer;");
          hit.onclick = (ev) => { ev.stopPropagation(); window.inspectDraftClauseByIndices(idxs); };
          lineRects.push(hit); svg.appendChild(hit);
        });
        lineRects.forEach((hr) => {
          hr.onmouseenter = () => lineRects.forEach((r) => r.setAttribute("fill-opacity", "0.14"));
          hr.onmouseleave = () => lineRects.forEach((r) => r.setAttribute("fill-opacity", "0"));
        });
      });

      citSpansToDraw.forEach(({ idx, wStart, wEnd }) => {
        const it = dst.items[idx];
        const col = it.verdict === "supported" ? "#16a34a" : (it.verdict === "contradicted" ? "#dc2626" : "#d97706");
        const spanWords = p.words.slice(wStart, wEnd + 1), byLine = new Map();
        spanWords.forEach((w) => {
          const ly = Math.round(w.y0 / 6) * 6, cur = byLine.get(ly);
          if (!cur) byLine.set(ly, { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 });
          else { cur.x0 = Math.min(cur.x0, w.x0); cur.y0 = Math.min(cur.y0, w.y0); cur.x1 = Math.max(cur.x1, w.x1); cur.y1 = Math.max(cur.y1, w.y1); }
        });
        byLine.forEach((ln) => {
          const r = document.createElementNS(svgNs, "rect");
          r.setAttribute("class", "draft-cit-rect"); r.setAttribute("data-cidx", String(idx));
          r.setAttribute("x", String(ln.x0 - 2)); r.setAttribute("y", String(ln.y0 - 1)); r.setAttribute("width", String(Math.max(6, (ln.x1 - ln.x0) + 4))); r.setAttribute("height", String(Math.max(8, (ln.y1 - ln.y0) + 2))); r.setAttribute("rx", "2");
          r.setAttribute("fill", col); r.setAttribute("fill-opacity", "0.32"); r.setAttribute("stroke", col); r.setAttribute("stroke-width", "1.3");
          r.setAttribute("style", "pointer-events:auto;cursor:pointer;");
          r.onclick = (ev) => { ev.stopPropagation(); window.inspectDraftHighlightItem(idx); };
          svg.appendChild(r);
        });
      });
    });
  };

  window.openBuiltInPdfViewer = async function (filename, sourceId = "", targetQuote = "", targetPage = 1) {
    const el = ensurePdfReaderPanel(), body = document.getElementById("pdf-reader-body"), nameEl = document.getElementById("pdf-reader-filename");
    if (!el || !body) return;
    const st = window._activePdfViewerState;
    if (window._draftPdfState) window._draftPdfState.tab = "sources";
    const tSrc = document.getElementById("pdf-tab-sources"), tDrf = document.getElementById("pdf-tab-draft");
    if (tSrc) tSrc.className = "btn btn-sm btn-primary";
    if (tDrf) tDrf.className = "btn btn-sm btn-outline";
    st.sourceId = sourceId || window.activeSelectedNode || "";
    st.activeQuote = targetQuote || "";
    if (st.sourceId && String(window.activeSelectedNode || "") !== String(st.sourceId)) {
      window.activeSelectedNode = st.sourceId;
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(st.sourceId);
      if (typeof executeCombinedFilter === "function") executeCombinedFilter();
    }
    el.classList.remove("hidden"); el.style.display = "";
    el.classList.remove("hidden");
    if (el.parentElement?.id !== "right-sidebar") {
      const curL = parseInt(el.style.left || "0", 10) || Math.max(48, Math.round(window.innerWidth * 0.24));
      const curT = parseInt(el.style.top || "0", 10) || 52;
      window.floatPanelWindow("pdf_reader", curL, curT);
      if (!el.style.width || el.style.width === "100%") el.style.setProperty("width", "580px", "important");
      if (!el.style.height || el.style.height === "auto") el.style.setProperty("height", "76vh", "important");
    } else {
      el.style.setProperty("display", "flex", "important");
      if (typeof syncRightSidebar === "function") syncRightSidebar();
    }
if (window.network) window.network.stopSimulation();

    if (st.filename !== filename || !st.pages.length) {
      st.filename = filename;
      if (nameEl) nameEl.textContent = `· ${filename}`;
      let pages = window._pdfPagesCache.get(filename);
      if (!pages) {
        body.innerHTML = `<div class="muted" style="padding:16px;text-align:center;">Rendering vector PDF pages...</div>`;
        const data = await (await fetch(`/api/sources/attachment/${encodeURIComponent(filename)}/pages`)).json();
        pages = data.pages || [];
        if (window._pdfPagesCache.size >= 8) {
          const oldestKey = window._pdfPagesCache.keys().next().value;
          window._pdfPagesCache.delete(oldestKey);
        }
        window._pdfPagesCache.set(filename, pages);
      }
      st.pages = pages;

      const pageW = Math.round(580 * ((st.zoomPct || 100) / 100));
      body.innerHTML = `<div id="pdf-pages-zoom-inner" style="width:${pageW}px;margin:0 auto;">` + st.pages.map((p) =>
        `<div class="pdf-page-frame" data-page="${p.page}" data-rendered="0" style="position:relative;width:100%;aspect-ratio:${p.width}/${p.height};background:#fff;margin-bottom:12px;box-shadow:0 2px 10px rgba(0,0,0,0.22);user-select:text;cursor:text;"><div style="position:absolute;right:6px;bottom:4px;background:rgba(15,23,42,0.72);color:#f8fafc;font-size:9.5px;padding:1px 6px;border-radius:3px;pointer-events:none;z-index:4;">p. ${p.page} / ${st.pages.length}</div></div>`
      ).join("") + `</div>`;

      const mountPageSvg = (frame) => {
        if (!frame || frame.dataset.rendered === "1") return;
        const pgNum = Number(frame.dataset.page);
        const pObj = st.pages[pgNum - 1];
        if (!pObj) return;
        frame.dataset.rendered = "1";
        frame.insertAdjacentHTML("afterbegin", pObj.svg);
        const svg = frame.querySelector("svg");
        if (svg) { svg.style.width = "100%"; svg.style.height = "auto"; svg.style.display = "block"; }
        ["wheel", "mousedown", "touchstart", "keydown"].forEach((evt) => {
      body.addEventListener(evt, () => { window._activePdfViewerState.activeQuote = ""; }, { passive: true, once: true });
    });
    window.refreshPdfHighlights();
      };

      if (window._pdfPageObserver) window._pdfPageObserver.disconnect();
      window._pdfPageObserver = new IntersectionObserver((entries) => {
        entries.forEach((ent) => { if (ent.isIntersecting) mountPageSvg(ent.target); });
      }, { root: body, rootMargin: "900px 0px" });

      body.querySelectorAll(".pdf-page-frame").forEach((f, i) => {
        if (i < 3) mountPageSvg(f);
        window._pdfPageObserver.observe(f);
      });
    }
    ["wheel", "mousedown", "touchstart", "keydown"].forEach((evt) => {
      body.addEventListener(evt, () => { window._activePdfViewerState.activeQuote = ""; }, { passive: true, once: true });
    });
    window.refreshPdfHighlights();
    setTimeout(() => {
      const pulseEl = body.querySelector(".pdf-quote-hl-pulse");
      if (pulseEl) { const bR = body.getBoundingClientRect(), eR = pulseEl.getBoundingClientRect(); body.scrollTo({ top: Math.max(0, body.scrollTop + (eR.top - bR.top) - bR.height * 0.35), behavior: "smooth" }); st.activeQuote = ""; }
      else if (targetPage > 1) body.querySelector(`.pdf-page-frame[data-page="${targetPage}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };

  let _zoomRaf = 0, _pZoom = 100, _pX = null, _pY = null;
  window.setPdfReaderZoom = function (nextPct, ax = null, ay = null) {
    _pZoom = Math.max(50, Math.min(280, Number(nextPct))); _pX = ax; _pY = ay;
    if (_zoomRaf) return;
    _zoomRaf = requestAnimationFrame(() => {
      _zoomRaf = 0;
      const st = window._activePdfViewerState, prev = st.zoomPct || 100, ratio = _pZoom / prev; st.zoomPct = _pZoom;
      const body = document.getElementById("pdf-reader-body"), inner = document.getElementById("pdf-pages-zoom-inner");
      let rx = 0, ry = 0;
      if (body && _pX !== null && _pY !== null) { const r = body.getBoundingClientRect(); rx = (_pX - r.left) + body.scrollLeft; ry = (_pY - r.top) + body.scrollTop; }
      if (inner) inner.style.width = `${Math.round(580 * (_pZoom / 100))}px`;
      const b = document.getElementById("pdf-zoom-badge"); if (b) b.textContent = `${Math.round(_pZoom)}%`;
      if (body && _pX !== null && _pY !== null && ratio !== 1) { const r = body.getBoundingClientRect(); body.scrollLeft = Math.max(0, rx * ratio - (_pX - r.left)); body.scrollTop = Math.max(0, ry * ratio - (_pY - r.top)); }
    });
  };

  document.addEventListener("mousedown", (e) => {
    const hdr = e.target?.closest?.("#pdf-reader-header");
    const el = document.getElementById("pdf-reader-dock");
    if (!hdr || !el || e.target.closest("button") || !el.classList.contains("pdf-reader-fullscreen")) return;
    const sx = e.clientX, sy = e.clientY;
    const onMove = (mv) => {
      if (Math.hypot(mv.clientX - sx, mv.clientY - sy) > 10) {
        window.removeEventListener("mousemove", onMove);
        window.togglePdfReaderFullscreen();
        el.style.setProperty("left", `${Math.max(48, mv.clientX - 240)}px`, "important");
        el.style.setProperty("top", `${Math.max(44, mv.clientY - 14)}px`, "important");
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", () => window.removeEventListener("mousemove", onMove), { once: true });
  });

  window.addEventListener("mouseup", (e) => {
    const el = document.getElementById("pdf-reader-dock");
    if (!el || el.classList.contains("hidden") || el.classList.contains("pdf-reader-fullscreen") || !el.classList.contains("panel-floating")) return;
    const rect = el.getBoundingClientRect();
    if (e.clientY <= 12 || rect.top <= 4) {
      window.togglePdfReaderFullscreen();
    }
  });

  window.togglePdfReaderFullscreen = function () {
    const el = ensurePdfReaderPanel(); if (!el) return;
    if (!el.classList.contains("panel-floating")) window.floatPanelWindow("pdf_reader");
    const isFs = !el.classList.contains("pdf-reader-fullscreen"), btn = document.getElementById("pdf-fullscreen-btn");
    if (isFs) {
      el.dataset.prevLeft = el.style.left || "120px"; el.dataset.prevTop = el.style.top || "58px";
      el.dataset.prevWidth = el.style.width || "580px"; el.dataset.prevHeight = el.style.height || "76vh";
      el.classList.add("pdf-reader-fullscreen");
      el.style.setProperty("left", "0px", "important"); el.style.setProperty("top", "0px", "important");
      el.style.setProperty("width", "100vw", "important"); el.style.setProperty("height", "100vh", "important");
      if (btn) btn.textContent = "🗗";
    } else {
      el.classList.remove("pdf-reader-fullscreen");
      el.style.setProperty("left", el.dataset.prevLeft || "120px", "important"); el.style.setProperty("top", el.dataset.prevTop || "58px", "important");
      el.style.setProperty("width", el.dataset.prevWidth || "580px", "important"); el.style.setProperty("height", el.dataset.prevHeight || "76vh", "important");
      if (btn) btn.textContent = "⛶";
    }
  };

  window.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !e.target?.closest?.("#pdf-reader-body")) return;
    e.preventDefault(); e.stopPropagation();
    const d = Math.max(-55, Math.min(55, e.deltaY));
    window.setPdfReaderZoom((window._activePdfViewerState.zoomPct || 100) * Math.exp(-d * 0.0018), e.clientX, e.clientY);
  }, { passive: false, capture: true });

  function showSelectionPlusPopover(rect, quoteText, quoteSource, pdfFilename, pageNum) {
    document.getElementById("quote-selection-plus-btn")?.remove();
    const btn = Object.assign(document.createElement("button"), { id: "quote-selection-plus-btn", type: "button", textContent: "+", title: "Create Claim or Note from highlighted passage" });
    btn.style.cssText = `position:fixed;left:${Math.min(window.innerWidth - 36, Math.round(rect.right + 6))}px;top:${Math.max(48, Math.round(rect.top - 6))}px;width:24px;height:24px;border-radius:999px;background:var(--accent);color:var(--accent-contrast);border:1.5px solid var(--bg-main);font-weight:800;font-size:15px;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2200;box-shadow:0 4px 14px rgba(0,0,0,0.35);`;
    btn.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
    btn.onclick = (e) => { e.stopPropagation(); btn.remove(); window.openQuoteActionPrompt({ quoteText, quoteSource, pdfFilename, pageNum }); };
    document.body.appendChild(btn);
  }

  window.openQuoteActionPrompt = function ({ quoteText = "", quoteSource = "", pdfFilename = "", pageNum = 1, defaultMode = "claim" } = {}) {
    const sourceId = (quoteSource === "pdf" && window._activePdfViewerState?.sourceId) ? window._activePdfViewerState.sourceId : (window.activeSelectedNode || window._activePdfViewerState?.sourceId);
    if (!sourceId) { showToast("Select a source node first.", 3000); return; }
    document.getElementById("quote-action-prompt-modal")?.remove();
    const wrap = Object.assign(document.createElement("div"), { id: "quote-action-prompt-modal" });
    wrap.style.cssText = "position:fixed;left:50%;top:22%;transform:translateX(-50%);width:410px;max-width:92vw;background:var(--bg-panel);border:1.5px solid var(--accent);box-shadow:0 16px 42px rgba(0,0,0,0.45);z-index:2300;padding:12px;";
    wrap.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><div style="display:flex;gap:6px;"><button type="button" id="qap-mode-claim" class="btn btn-sm ${defaultMode === "claim" ? "btn-primary" : "btn-outline"}">+ Custom Claim</button><button type="button" id="qap-mode-note" class="btn btn-sm ${defaultMode === "note" ? "btn-primary" : "btn-outline"}">+ Linked Note</button></div><button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('quote-action-prompt-modal')?.remove()">✕</button></div>${quoteText ? `<div style="font-size:10.5px;font-style:italic;color:var(--text-muted);border-left:2px solid var(--accent);padding:3px 8px;margin-bottom:8px;max-height:68px;overflow-y:auto;">"${escapeHtml(quoteText)}" <span style="font-style:normal;font-weight:700;">(${quoteSource === "pdf" ? `p. ${pageNum}` : "Abstract"})</span></div>` : ""}<label class="field-label" id="qap-input-label" style="font-size:10px;">${defaultMode === "claim" ? "Custom Claim Statement" : "Annotation / Research Note"}</label><textarea id="qap-text-input" rows="3" style="width:100%;font-size:11.5px;margin-bottom:8px;"></textarea><div style="display:flex;justify-content:flex-end;gap:6px;"><button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('quote-action-prompt-modal')?.remove()">Cancel</button><button type="button" class="btn btn-sm btn-primary" id="qap-submit-btn">Save</button></div>`;
    document.body.appendChild(wrap);
    let mode = defaultMode;
    const btnC = document.getElementById("qap-mode-claim"), btnN = document.getElementById("qap-mode-note"), lbl = document.getElementById("qap-input-label"), txt = document.getElementById("qap-text-input");
    btnC.onclick = () => { mode = "claim"; btnC.className = "btn btn-sm btn-primary"; btnN.className = "btn btn-sm btn-outline"; lbl.textContent = "Custom Claim Statement"; };
    btnN.onclick = () => { mode = "note"; btnN.className = "btn btn-sm btn-primary"; btnC.className = "btn btn-sm btn-outline"; lbl.textContent = "Annotation / Research Note"; };
    txt.focus();
    document.getElementById("qap-submit-btn").onclick = async () => {
      const val = (txt.value || "").trim(); if (!val) return;
      const url = mode === "claim" ? `/api/sources/claims/custom` : `/api/sources/notes/add`;
      const payload = { source_id: sourceId, [mode === "claim" ? "claim_text" : "text"]: val, quote_text: quoteText, quote_source: quoteSource, pdf_filename: pdfFilename, page_num: pageNum };
      const data = await (await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })).json();
      wrap.remove();
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      if (data.notes && typeof syncActiveSourceQuotesAndNotes === "function") syncActiveSourceQuotesAndNotes(sourceId, window._lastLoadedClaims || [], data.notes);
      if (typeof loadAndRenderSourceProvenance === "function") await loadAndRenderSourceProvenance(sourceId);
      if (typeof refreshPdfHighlights === "function") refreshPdfHighlights();
      showToast(mode === "claim" ? "Saved custom claim & highlighted quote!" : "Saved note & tagged #Meta:Annotated!");
    };
  };

  document.addEventListener("mouseup", (e) => {
    if (e.target?.closest?.("#quote-selection-plus-btn, #quote-action-prompt-modal")) return;
    setTimeout(() => {
      const sel = window.getSelection(), text = (sel ? sel.toString() : "").replace(/\s+/g, " ").trim();
      if (!text || text.length < 4 || !sel.rangeCount) { document.getElementById("quote-selection-plus-btn")?.remove(); return; }
      const range = sel.getRangeAt(0), container = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
      const pdfFrame = container?.closest?.(".pdf-page-frame"), absBox = container?.closest?.("#inspector-abstract-text");
      if (!pdfFrame && !absBox) { document.getElementById("quote-selection-plus-btn")?.remove(); return; }
      const rect = range.getBoundingClientRect();
      if (pdfFrame) showSelectionPlusPopover(rect, text, "pdf", window._activePdfViewerState.filename, parseInt(pdfFrame.dataset.page || "1", 10));
      else showSelectionPlusPopover(rect, text, "abstract", "", 1);
    }, 10);
  });

  window.openQuoteEditPrompt = function (qObj) {
    const sourceId = window.activeSelectedNode || window._activePdfViewerState?.sourceId;
    if (!sourceId || !qObj) return;
    document.getElementById("quote-action-prompt-modal")?.remove();
    const isNote = qObj.kind === "note";
    const wrap = Object.assign(document.createElement("div"), { id: "quote-action-prompt-modal" });
    wrap.style.cssText = "position:fixed;left:50%;top:22%;transform:translateX(-50%);width:410px;max-width:92vw;background:var(--bg-panel);border:1.5px solid var(--accent);box-shadow:0 16px 42px rgba(0,0,0,0.45);z-index:2300;padding:12px;";
    wrap.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><span style="font-size:11px;font-weight:700;color:var(--text-bright);">Edit ${isNote ? "Linked Note" : "Linked Claim"}</span><button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('quote-action-prompt-modal')?.remove()">✕</button></div><div style="font-size:10.5px;font-style:italic;color:var(--text-muted);border-left:2px solid ${isNote ? "#eab308" : "#2563eb"};padding:3px 8px;margin-bottom:8px;max-height:68px;overflow-y:auto;">"${escapeHtml(qObj.quote_text || "")}"</div><textarea id="qap-edit-input" rows="3" style="width:100%;font-size:11.5px;margin-bottom:8px;">${escapeHtml(qObj.label || "")}</textarea><div style="display:flex;justify-content:flex-end;gap:6px;"><button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('quote-action-prompt-modal')?.remove()">Cancel</button><button type="button" class="btn btn-sm btn-primary" id="qap-edit-save-btn">Save Changes</button></div>`;
    document.body.appendChild(wrap);
    const txt = document.getElementById("qap-edit-input");
    txt.focus();
    document.getElementById("qap-edit-save-btn").onclick = async () => {
      const val = (txt.value || "").trim();
      if (!val) return;
      const url = isNote ? "/api/sources/notes/update" : "/api/sources/claims/update";
      const payload = isNote
        ? { source_id: sourceId, note_id: qObj.id, text: val }
        : { source_id: sourceId, claim_id: qObj.id, claim_text: val };
      await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      wrap.remove();
      if (typeof loadAndRenderSourceProvenance === "function") await loadAndRenderSourceProvenance(sourceId);
      showToast(isNote ? "Updated note!" : "Updated claim!");
    };
  };
window.renderProjectPdfDirectory = function () {
    const el = ensurePdfReaderPanel();
    const body = document.getElementById("pdf-reader-body");
    const fnameEl = document.getElementById("pdf-reader-filename");
    if (!el || !body) return;
    if (fnameEl) fnameEl.textContent = "Project PDF Directory";
    window._activePdfViewerState = { sourceId: "", filename: "", pages: [], activeQuote: "", zoomPct: 100 };

    const metaMap = window.graphState?.metadata || {};
    const nodeGroups = [];
    let totalPdfs = 0;

    Object.entries(metaMap).forEach(([nodeId, m]) => {
      const rawAtts = Array.isArray(m.attachments) && m.attachments.length > 0
        ? m.attachments
        : (m.pdf_filename ? [{ stored_name: m.pdf_filename, display_name: m.pdf_filename }] : []);
      const pdfs = rawAtts.filter((a) => /\.pdf$/i.test(String(a.stored_name || a.display_name || "")));
      if (!pdfs.length) return;
      totalPdfs += pdfs.length;
      const firstAuth = String(m.authors || "").split(";")[0].split(",")[0].trim() || "Source";
      const cite = `${firstAuth}${m.year ? ` (${m.year})` : ""}`;
      nodeGroups.push({ nodeId, cite, title: m.title || nodeId, pdfs });
    });

    nodeGroups.sort((a, b) => a.cite.localeCompare(b.cite));

    if (!nodeGroups.length) {
      body.innerHTML = `<div class="empty-state" style="margin:auto;text-align:center;">No PDFs attached to any nodes in this project yet.<br/><span class="muted" style="font-size:11px;">Select a node and use Attachments to upload a PDF.</span></div>`;
      return;
    }

    body.innerHTML = `
      <div style="width:100%;max-width:640px;display:flex;flex-direction:column;gap:8px;align-self:stretch;">
        <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);padding-bottom:4px;border-bottom:1px solid var(--border-dim);">
          ${totalPdfs} Attached PDF${totalPdfs === 1 ? "" : "s"} across ${nodeGroups.length} Node${nodeGroups.length === 1 ? "" : "s"}
        </div>
        ${nodeGroups.map((g) => `
          <div style="background:var(--bg-panel);border:1px solid var(--border-dim);border-radius:4px;padding:8px 10px;">
            <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:5px;">
              <span style="font-weight:700;font-size:11.5px;color:var(--text-bright);cursor:pointer;" onclick="if(typeof selectNodeOnCanvas==='function')selectNodeOnCanvas('${escapeHtml(g.nodeId)}')" title="Focus node on canvas">${escapeHtml(g.cite)}</span>
              <span class="muted" style="font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(g.title)}</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;">
              ${g.pdfs.map((p) => `
                <div style="display:flex;align-items:center;gap:5px;">
                  <button type="button" class="btn btn-sm btn-outline" style="flex:1;min-width:0;justify-content:flex-start;text-align:left;padding:4px 8px;font-size:11px;display:flex;align-items:center;gap:6px;"
                    onclick="openBuiltInPdfViewer('${escapeHtml(p.stored_name)}', '${escapeHtml(g.nodeId)}')">
                    <span style="color:var(--accent);">📄</span>
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.display_name || p.stored_name)}</span>
                  </button>
                  <button type="button" class="btn btn-sm" onclick="removeSourcePdfFromDirectory('${escapeHtml(g.nodeId)}', '${escapeHtml(p.stored_name)}', event)" title="Delete this PDF from project" style="padding:4px 6px;display:inline-flex;align-items:center;justify-content:center;border:1px solid rgba(220,38,38,0.68);color:#f87171;background:rgba(220,38,38,0.14);border-radius:3px;cursor:pointer;flex-shrink:0;"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 4.5 13.5 4.5"/><path d="M6 4.5V2.8a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.7"/><path d="M4 4.5l.7 8.7a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8l.7-8.7"/><line x1="6.7" y1="7.2" x2="6.7" y2="11.2"/><line x1="9.3" y1="7.2" x2="9.3" y2="11.2"/></svg></button>
                </div>
              `).join("")}
            </div>
          </div>
        `).join("")}
      </div>
    `;
  };

  window.ensurePdfReaderPanel = ensurePdfReaderPanel;
})();
