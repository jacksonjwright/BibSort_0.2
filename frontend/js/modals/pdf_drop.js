(function () {
  const SOURCE_EXT = [".ris", ".bib", ".json", ".csv", ".pdf"];
  const ARCHIVE_EXT = [".zip", ".bibsort"];

  async function readEntryRecursively(entry, prefix = "") {
    if (!entry) return [];
    if (entry.isFile) {
      return new Promise((resolve) => {
        entry.file((file) => resolve([{ file, relPath: prefix + file.name }]), () => resolve([]));
      });
    }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      const entries = await new Promise((resolve) => {
        const all = [];
        const readBatch = () => {
          reader.readEntries((batch) => {
            if (!batch.length) resolve(all);
            else { all.push(...batch); readBatch(); }
          }, () => resolve(all));
        };
        readBatch();
      });
      const nested = await Promise.all(entries.map((c) => readEntryRecursively(c, prefix + entry.name + "/")));
      return nested.flat();
    }
    return [];
  }

  window.extractDroppedItems = async function (dataTransfer) {
    const items = Array.from(dataTransfer?.items || []);
    if (items.length && typeof items[0].webkitGetAsEntry === "function") {
      const entries = items.map((it) => it.webkitGetAsEntry()).filter(Boolean);
      const hasDirectory = entries.some((en) => en.isDirectory);
      const results = await Promise.all(entries.map((en) => readEntryRecursively(en, "")));
      return { items: results.flat(), hasDirectory };
    }
    return { items: Array.from(dataTransfer?.files || []).map((file) => ({ file, relPath: file.name })), hasDirectory: false };
  };

  window.importBibSortBundleItems = async function (droppedItems) {
    if (typeof showToast === "function") showToast("Importing BibSort project bundle...", 15000);
    const fd = new FormData();
    droppedItems.forEach(({ file, relPath }) => { fd.append("files", file); fd.append("rel_paths", relPath); });
    fd.append("auto_open", "true");

    const res = await fetch("/api/projects/import-drop", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed to import BibSort bundle");

    if (data.graph) {
      const lbl = document.getElementById("active-project-label");
      if (lbl) {
        const fn = data.project_name.endsWith(".bibsort") ? data.project_name : `${data.project_name}.bibsort`;
        lbl.textContent = fn;
        lbl.parentElement.title = `Active Bundle: ${fn}`;
      }
      window.activeSelectedNode = null;
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
      if (typeof applyGraphState === "function") applyGraphState(data.graph, true);
      if (typeof closeModal === "function") closeModal("project-modal");
      if (typeof showToast === "function") showToast(`Loaded project "${data.project_name}"`, 4500);
    }
  };

  window.handleUniversalDrop = async function (dataTransfer) {
    const { items, hasDirectory } = await window.extractDroppedItems(dataTransfer);
    if (!items.length) return;

    const hasProjectDb = items.some((it) => it.file.name.toLowerCase() === "project.db");
    const singleArchive = !hasDirectory && items.length === 1 && ARCHIVE_EXT.some((ext) => items[0].file.name.toLowerCase().endsWith(ext));

    if (hasProjectDb || singleArchive) {
      try { await window.importBibSortBundleItems(items); }
      catch (err) { if (typeof showToast === "function") showToast(err.message || "Bundle import failed", 5000); }
      return;
    }

    const sourceFiles = items.map((it) => it.file).filter((f) => SOURCE_EXT.some((ext) => f.name.toLowerCase().endsWith(ext)));
    if (!sourceFiles.length) {
      if (typeof showToast === "function") showToast("Drop a .bibsort folder, .zip bundle, .ris/.bib/.csv, or .pdf.", 4000);
      return;
    }

    const modalEl = document.getElementById("project-modal");
    if (modalEl && getComputedStyle(modalEl).display !== "none") {
      const fileInput = document.getElementById("new-project-file");
      const nameInput = document.getElementById("new-project-name");
      if (fileInput) {
        const dt = new DataTransfer();
        dt.items.add(sourceFiles[0]);
        fileInput.files = dt.files;
        if (nameInput && !nameInput.value.trim()) nameInput.value = sourceFiles[0].name.replace(/\.[^/.]+$/, "");
        if (typeof showToast === "function") showToast(`Selected "${sourceFiles[0].name}" — click Create Project!`, 4500);
        return;
      }
    }
    await window.uploadPdfBatchFiles(sourceFiles);
  };

  window.uploadPdfBatchFiles = async function (fileList) {
    const valid = Array.from(fileList || []).filter((f) => SOURCE_EXT.some((ext) => f.name.toLowerCase().endsWith(ext)));
    if (!valid.length) return;
    if (typeof showToast === "function") showToast(`Importing ${valid.length} source file(s)...`, 25000);
    const fd = new FormData();
    valid.forEach((file) => fd.append("files", file));
    try {
      const res = await fetch("/api/ingest/sources-batch", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Source import failed");
      if (data.graph && typeof applyGraphState === "function") applyGraphState(data.graph, false);
      if (typeof showToast === "function") showToast("Sources imported into active project!", 4500);
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message || "Source import failed", 5000);
    }
  };

  window.triggerBatchPdfPicker = function () {
    const inp = document.getElementById("batch-pdf-input");
    if (inp) { inp.value = ""; inp.click(); }
  };

  function initBatchPdfDrop() {
    const leftPane = document.getElementById("left-pane");
    if (leftPane && !document.getElementById("pdf-drop-overlay")) {
      const overlay = document.createElement("div");
      overlay.id = "pdf-drop-overlay";
      overlay.style.cssText = "position:absolute;inset:14px;z-index:60;display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:var(--bg-panel);border:2.5px dashed var(--accent);pointer-events:none;text-align:center;padding:24px;";
      overlay.innerHTML = `<div style="font-size:15px;font-weight:700;letter-spacing:0.06em;">DROP .BIBSORT FOLDER, .ZIP BUNDLE, BIBLIOGRAPHY, OR .PDF</div><div class="muted" style="font-size:12px;">Opens dropped bundles or appends citations & PDFs</div>`;
      leftPane.appendChild(overlay);

      let dragDepth = 0;
      leftPane.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; overlay.style.display = "flex"; });
      leftPane.addEventListener("dragover", (e) => { e.preventDefault(); });
      leftPane.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) overlay.style.display = "none"; });
      leftPane.addEventListener("drop", async (e) => { e.preventDefault(); dragDepth = 0; overlay.style.display = "none"; await window.handleUniversalDrop(e.dataTransfer); });
    }

    const projectModal = document.getElementById("project-modal");
    if (projectModal && !projectModal.dataset.dropBound) {
      projectModal.dataset.dropBound = "1";
      projectModal.addEventListener("dragover", (e) => { e.preventDefault(); });
      projectModal.addEventListener("drop", async (e) => { e.preventDefault(); e.stopPropagation(); await window.handleUniversalDrop(e.dataTransfer); });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initBatchPdfDrop);
  else initBatchPdfDrop();
})();
