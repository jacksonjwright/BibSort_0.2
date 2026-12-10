(function () {
  const LABEL_MAP = [
    ["BibSort v2 // Literature Synthesis Terminal", "BibSort · Literature Synthesis Studio"],
    ["[DIR]", "Project"],
    ["[ONTOLOGY]", "Pipeline"],
    ["[TREE]", "Tree"],
    ["[ADD]", "+ Add"],
    ["[SAVE]", "Export"],
    ["[SETTINGS]", "Preferences"],
    ["[X]", "✕"],
    ["[ZIP]", "Bundle (.zip)"],
    ["[CSV]", "Sheets (.csv)"],
    ["[DISPLAY & LAYERS]", "Display & Layers"],
  ];

  function swapTextNodes(root, toClean) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const parentTag = node.parentElement?.tagName;
      if (parentTag === "SCRIPT" || parentTag === "STYLE" || parentTag === "OPTION") continue;
      let val = node.nodeValue;
      if (!val || !val.trim()) continue;
      for (const [retro, clean] of LABEL_MAP) {
        if (toClean && val.includes(retro)) {
          val = val.split(retro).join(clean);
        } else if (!toClean && val.includes(clean)) {
          val = val.split(clean).join(retro);
        }
      }
      if (val !== node.nodeValue) node.nodeValue = val;
    }
  }

  window.applySkinMotifAndNodes = function (skin) {
    const isClean = skin === "papercraft" || skin === "hifi";
    document.title = isClean ? "BibSort · Literature Synthesis Studio" : "BibSort v2 // Literature Synthesis Terminal";
    swapTextNodes(document.body, isClean);

    if (window.network) {
      if (skin === "papercraft") {
        window.network.setOptions({
          nodes: {
            shape: "dot",
            borderWidth: 1.5,
            shadow: { enabled: false },
          },
          edges: {
            shadow: { enabled: false },
          },
        });
      } else if (skin === "hifi") {
        window.network.setOptions({
          nodes: {
            shape: "dot",
            borderWidth: 1.5,
            shadow: { enabled: true, color: "rgba(0,0,0,0.22)", size: 12, x: 0, y: 3 },
          },
          edges: { shadow: { enabled: false } },
        });
      } else {
        window.network.setOptions({
          nodes: { shape: "dot", borderWidth: 2, shadow: { enabled: false } },
          edges: { shadow: { enabled: false } },
        });
      }
    }
  };
// Fire .btn actions immediately on first press (pointerdown) instead of waiting for button rebound (mouseup)
  let _lastInstantBtn = null;
  let _lastInstantTs = 0;

  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const btn = e.target.closest("button.btn, button.close-btn");
    if (!btn || btn.disabled) return;
    if (btn.type === "submit") return;
    _lastInstantBtn = btn;
    _lastInstantTs = performance.now();
    btn.click();
  }, true);

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button.btn, button.close-btn");
    if (btn && btn === _lastInstantBtn && (performance.now() - _lastInstantTs) < 450) {
      _lastInstantBtn = null;
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
})();
