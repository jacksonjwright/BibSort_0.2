(function () {
  const _navStack = [{ kind: "empty", id: null, treeTags: [] }];
  let _navIndex = 0;
  let _isRestoringNav = false;

  function snapshotTreeTags() {
    return window.selectedTreeTags ? [...window.selectedTreeTags].sort() : [];
  }

  function sameEntry(a, b) {
    if (!a || !b) return false;
    if (a.kind !== b.kind || a.id !== b.id) return false;
    if (a.kind === "cluster") {
      return JSON.stringify(a.treeTags || []) === JSON.stringify(b.treeTags || []);
    }
    return true;
  }

  function recordNavState(kind, id) {
    if (_isRestoringNav) return;
    const entry = {
      kind,
      id: id || null,
      treeTags: kind === "cluster" ? snapshotTreeTags() : [],
    };
    const current = _navStack[_navIndex];
    if (sameEntry(current, entry)) return;

    _navStack.splice(_navIndex + 1);
    _navStack.push(entry);
    if (_navStack.length > 80) {
      _navStack.shift();
    } else {
      _navIndex++;
    }
  }

  function restoreNavEntry(entry) {
    if (!entry) return;
    _isRestoringNav = true;
    try {
      if (entry.kind === "node" && entry.id) {
        window.activeSelectedNode = entry.id;
        window.activeInspectedEdgeId = null;
        window.activeInspectedTag = null;
        if (window.network) window.network.selectNodes([entry.id]);
        if (typeof _origRenderMeta === "function") _origRenderMeta(entry.id);
        if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      } else if (entry.kind === "edge" && entry.id) {
        window.activeSelectedNode = null;
        window.activeInspectedTag = null;
        window.activeInspectedEdgeId = entry.id;
        if (window.network) window.network.selectEdges([entry.id]);
        if (typeof _origRenderEdge === "function") _origRenderEdge(entry.id);
        if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      } else if (entry.kind === "cluster" && entry.id) {
        window.activeSelectedNode = null;
        window.activeInspectedEdgeId = null;
        window.activeInspectedTag = entry.id;
        if (window.network) window.network.unselectAll();
        if (window.selectedTreeTags) {
          window.selectedTreeTags.clear();
          const tagsToRestore = entry.treeTags && entry.treeTags.length > 0 ? entry.treeTags : [entry.id];
          tagsToRestore.forEach((t) => window.selectedTreeTags.add(t));
        }
        if (typeof syncTreeCheckboxes === "function") syncTreeCheckboxes();
        if (typeof updateTreeTriggerLabel === "function") updateTreeTriggerLabel();
        if (typeof updateFloatingLabelVisualStates === "function") {
          updateFloatingLabelVisualStates(window.selectedTreeTags || new Set());
        }
        if (typeof _origRenderCluster === "function") _origRenderCluster(entry.id);
        if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      } else {
        window.activeSelectedNode = null;
        window.activeInspectedEdgeId = null;
        window.activeInspectedTag = null;
        if (window.network) window.network.unselectAll();
        if (window.selectedTreeTags && window.selectedTreeTags.size > 0) {
          window.selectedTreeTags.clear();
          if (typeof syncTreeCheckboxes === "function") syncTreeCheckboxes();
          if (typeof updateTreeTriggerLabel === "function") updateTreeTriggerLabel();
          if (typeof updateFloatingLabelVisualStates === "function") {
            updateFloatingLabelVisualStates(window.selectedTreeTags);
          }
        }
        if (typeof _origRenderMeta === "function") _origRenderMeta(null);
        if (typeof executeCombinedFilter === "function") executeCombinedFilter();
      }
    } finally {
      _isRestoringNav = false;
    }
  }

  function isEntryValid(entry) {
    if (!entry || entry.kind === "empty") return true;
    const gs = window.graphState;
    if (!gs) return false;
    if (entry.kind === "node") {
      return Boolean(gs.metadata && gs.metadata[entry.id]);
    }
    if (entry.kind === "edge") {
      return Boolean(window.visEdges && window.visEdges.get(entry.id));
    }
    if (entry.kind === "cluster") {
      const allTags = gs.all_tags || [];
      return allTags.some((t) => t === entry.id || t.startsWith(entry.id + ":"));
    }
    return false;
  }

  window.navigateSidePanelBack = function () {
    while (_navIndex > 0) {
      _navIndex--;
      if (isEntryValid(_navStack[_navIndex])) {
        restoreNavEntry(_navStack[_navIndex]);
        return;
      }
      _navStack.splice(_navIndex, 1);
    }
  };

  window.navigateSidePanelForward = function () {
    while (_navIndex < _navStack.length - 1) {
      if (isEntryValid(_navStack[_navIndex + 1])) {
        _navIndex++;
        restoreNavEntry(_navStack[_navIndex]);
        return;
      }
      _navStack.splice(_navIndex + 1, 1);
    }
  };

  let _origRenderMeta = null;
  let _origRenderEdge = null;
  let _origRenderCluster = null;

  document.addEventListener("DOMContentLoaded", () => {
    if (typeof window.renderSidebarMetadata === "function") {
      _origRenderMeta = window.renderSidebarMetadata;
      window.renderSidebarMetadata = function (nodeId) {
        _origRenderMeta(nodeId);
        if (nodeId) {
          recordNavState("node", nodeId);
        } else if (!window.activeInspectedEdgeId && !window.activeInspectedTag) {
          recordNavState("empty", null);
        }
      };
    }

    if (typeof window.renderSidebarEdgeView === "function") {
      _origRenderEdge = window.renderSidebarEdgeView;
      window.renderSidebarEdgeView = function (edgeId) {
        _origRenderEdge(edgeId);
        if (edgeId) recordNavState("edge", edgeId);
      };
    }

    if (typeof window.renderSidebarClusterView === "function") {
      _origRenderCluster = window.renderSidebarClusterView;
      window.renderSidebarClusterView = function (tag) {
        _origRenderCluster(tag);
        if (tag) {
          recordNavState("cluster", tag);
        } else if (!window.activeSelectedNode && !window.activeInspectedEdgeId) {
          recordNavState("empty", null);
        }
      };
    }
  });

  // Intercept Mouse Side Back (button 3) & Mouse Side Forward (button 4)
  window.addEventListener("mousedown", (e) => {
    if (e.button === 3 || e.button === 4) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  window.addEventListener("mouseup", (e) => {
    if (e.button === 3) {
      e.preventDefault();
      e.stopPropagation();
      window.navigateSidePanelBack();
    } else if (e.button === 4) {
      e.preventDefault();
      e.stopPropagation();
      window.navigateSidePanelForward();
    }
  }, true);

  window.addEventListener("auxclick", (e) => {
    if (e.button === 3 || e.button === 4) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
})();

