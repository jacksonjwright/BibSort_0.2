(function () {
  window._transientToasts = [];

  function positionFlushLeftOfSidebar(box) {
    const sb = document.getElementById("right-sidebar");
    let rightPx = 12;
    if (sb) {
      const rect = sb.getBoundingClientRect();
      if (rect.width > 10 && rect.left > 80) {
        rightPx = Math.max(12, Math.round(window.innerWidth - rect.left + 12));
      }
    }
    box.style.setProperty("position", "fixed", "important");
    box.style.setProperty("bottom", "12px", "important");
    box.style.setProperty("right", rightPx + "px", "important");
    box.style.setProperty("left", "auto", "important");
    box.style.setProperty("z-index", "45", "important");
  }

  function ensureBox() {
    let box = document.getElementById("bibsort-notification-center");
    if (!box) {
      box = document.createElement("div");
      box.id = "bibsort-notification-center";
      box.style.cssText = "background:color-mix(in srgb, var(--bg-panel) 48%, transparent);border:1px solid color-mix(in srgb, var(--border-dim) 60%, transparent);border-radius:4px;padding:6px 9px;font-size:11px;width:265px;max-width:34vw;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);opacity:0.60;transition:opacity 0.16s ease, border-color 0.16s ease;user-select:none;box-shadow:none;display:flex;flex-direction:column;";
      box.onmouseenter = () => { box.style.opacity = "0.95"; box.style.borderColor = "var(--border-dim)"; };
      box.onmouseleave = () => { box.style.opacity = "0.60"; box.style.borderColor = "color-mix(in srgb, var(--border-dim) 60%, transparent)"; };
      document.body.appendChild(box);
    }
    positionFlushLeftOfSidebar(box);
    const legacy = document.getElementById("status-toast");
    if (legacy) { legacy.classList.add("hidden"); legacy.style.setProperty("display", "none", "important"); }
    return box;
  }

  function renderRow(it, hasDivider) {
    const col = it.tone === "danger" ? "#ef4444" : (it.tone === "success" ? "#22c55e" : "var(--accent)");
    const isBell = it.kind === "bell";
    const safeId = String(it.id).replace(/'/g, "\\'");
    const safeSrc = it.sourceId ? String(it.sourceId).replace(/'/g, "\\'") : "";
    const rowClick = safeSrc
      ? ' onclick="if(typeof inspectLibraryPaper===\'function\')inspectLibraryPaper(\'' + safeSrc + '\');if(typeof acknowledgeNodeBeacon===\'function\')acknowledgeNodeBeacon(\'' + safeSrc + '\');window.renderNotificationHud();"'
      : "";
    const closeClick = isBell
      ? 'event.stopPropagation();if(typeof acknowledgeNodeBeacon===\'function\')acknowledgeNodeBeacon(\'' + safeId + '\');if(window.network)window.network.redraw();window.renderNotificationHud();'
      : 'event.stopPropagation();dismissTransientToast(\'' + safeId + '\');';
    const divider = hasDivider
      ? "border-bottom:1px dashed color-mix(in srgb, var(--border-dim) 50%, transparent);"
      : "";

    return '<div style="display:flex;align-items:flex-start;gap:6px;padding:4px 2px;' + divider + (safeSrc ? "cursor:pointer;" : "") + '"' + rowClick + '>' +
      '<span style="width:6px;height:6px;border-radius:50%;background:' + col + ';flex-shrink:0;margin-top:4px;"></span>' +
      '<span style="white-space:normal;word-break:break-word;line-height:1.3;color:var(--text-main);flex:1 1 auto;min-width:0;">' + String(it.text).replace(/</g, "&lt;") + '</span>' +
      '<button type="button" onclick="' + closeClick + '" title="Dismiss" style="background:transparent !important;border:none !important;box-shadow:none !important;font-size:11px;line-height:1;color:var(--text-muted);padding:0 2px !important;cursor:pointer;flex-shrink:0;">&times;</button>' +
    '</div>';
  }

  window.renderNotificationHud = function () {
    const box = ensureBox();
    const meta = window.graphState?.metadata || {};
    const bellIds = window._unreadEditedNodes ? Array.from(window._unreadEditedNodes) : [];
    const bellItems = bellIds.map((id) => {
      const m = meta[id] || {};
      const isRet = (m.tags || []).includes("#Meta:Retracted");
      return {
        kind: "bell",
        id: id,
        sourceId: id,
        text: (isRet ? "Retracted: " : "Updated: ") + (m.title || id),
        tone: isRet ? "danger" : "success",
      };
    });
    const tempItems = window._transientToasts;

    if (!bellItems.length && !tempItems.length) {
      box.style.setProperty("display", "none", "important");
      return;
    }
    box.style.setProperty("display", "flex", "important");
    positionFlushLeftOfSidebar(box);

    let topHtml = "";
    if (bellItems.length) {
      const hdr =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:3px;border-bottom:1px dashed color-mix(in srgb, var(--border-dim) 65%, transparent);flex-shrink:0;">' +
          '<span style="font-family:var(--font-mono,monospace);font-size:10px;color:var(--text-muted);letter-spacing:0.04em;">' + bellItems.length + (bellItems.length === 1 ? " NODE UPDATE" : " NODE UPDATES") + '</span>' +
          (bellItems.length >= 2 ? '<button type="button" onclick="dismissAllNotifications()" style="background:transparent !important;border:none !important;box-shadow:none !important;font-size:10px;color:var(--text-muted);padding:0 !important;cursor:pointer;">Clear all</button>' : "") +
        '</div>';
      const bellRows = bellItems.map((it, idx) => renderRow(it, idx < bellItems.length - 1)).join("");
      topHtml = hdr + '<div style="margin-top:2px;display:flex;flex-direction:column;max-height:150px;overflow-y:auto;padding-right:2px;">' + bellRows + '</div>';
    }

    let bottomHtml = "";
    if (tempItems.length) {
      const sepStyle = bellItems.length
        ? "margin-top:4px;padding-top:4px;border-top:1px dotted color-mix(in srgb, var(--border-dim) 80%, transparent);"
        : "";
      const tempRows = tempItems.map((it, idx) => renderRow(it, idx < tempItems.length - 1)).join("");
      bottomHtml = '<div style="flex-shrink:0;display:flex;flex-direction:column;' + sepStyle + '">' + tempRows + '</div>';
    }

    box.innerHTML = topHtml + bottomHtml;
  };

  window.dismissTransientToast = function (id) {
    window._transientToasts = window._transientToasts.filter((t) => t.id !== id);
    window.renderNotificationHud();
  };

  window.dismissAllNotifications = function () {
    clearInterval(window._hudDots);
    window._transientToasts = [];
    if (window._unreadEditedNodes) window._unreadEditedNodes.clear();
    if (window._nodeSpawnTimestamps) window._nodeSpawnTimestamps.clear();
    if (window.network) window.network.redraw();
    window.renderNotificationHud();
  };

  window._hudToast = function (msg, dur = 4500, opts = {}) {
    clearInterval(window._hudDots);
    window._transientToasts = window._transientToasts.filter((t) => !t.loading);
    const text = String(msg || "").trim();
    if (!text) return;
    if (opts.sourceId && window._unreadEditedNodes && String(window.activeSelectedNode || "") !== String(opts.sourceId)) {
      window._unreadEditedNodes.add(String(opts.sourceId));
      window.renderNotificationHud();
      return;
    }
    const tone = opts.tone || (/retracted|warning|error|failed/i.test(text) ? "danger" : (/enriched|saved|added|complete|verified|extracted|updated/i.test(text) ? "success" : "info"));
    const id = "t_" + Date.now() + "_" + Math.random().toString(36).slice(2, 5);
    window._transientToasts.push({ kind: "toast", id, sourceId: opts.sourceId || "", text, tone, loading: false });
    if (window._transientToasts.length > 4) window._transientToasts.shift();
    window.renderNotificationHud();
    if (!opts.persistent) {
      setTimeout(() => window.dismissTransientToast(id), Math.max(6000, (dur || 4500) * 2));
    }
  };

  window._hudLoading = function (base) {
    clearInterval(window._hudDots);
    window._transientToasts = window._transientToasts.filter((t) => !t.loading);
    let s = 1;
    window._transientToasts.push({ kind: "toast", id: "t_load", sourceId: "", text: base + " .", tone: "info", loading: true });
    window.renderNotificationHud();
    window._hudDots = setInterval(() => {
      s = (s % 3) + 1;
      const it = window._transientToasts.find((t) => t.id === "t_load");
      if (it) { it.text = base + " " + Array(s).fill(".").join(" "); window.renderNotificationHud(); }
    }, 420);
  };

  setInterval(() => {
    window.renderNotificationHud();
  }, 450);
})();

