(function () {
  const ALLOWED_EXT = [".ris", ".bib", ".json", ".csv", ".pdf"];

  window.uploadPdfBatchFiles = async function (fileList) {
    const valid = Array.from(fileList || []).filter((f) =>
      ALLOWED_EXT.some((ext) => f.name.toLowerCase().endsWith(ext))
    );
    if (!valid.length) {
      if (typeof showToast === "function") showToast("Select or drop .ris, .bib, .csv, .json, or .pdf files.", 3500);
      return;
    }
    if (typeof showToast === "function") {
      showToast(`Importing ${valid.length} source file(s) into active project...`, 25000);
    }
    const fd = new FormData();
    valid.forEach((file) => fd.append("files", file));
    try {
      const res = await fetch("/api/ingest/sources-batch", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Source import failed");
      if (data.graph && typeof applyGraphState === "function") {
        applyGraphState(data.graph, false);
      }
      if (typeof showToast === "function") {
        const parts = [];
        if (data.bib_imported) parts.push(`${data.bib_imported} bibliography record(s) imported`);
        if (data.pdf_matched) parts.push(`${data.pdf_matched} PDF(s) matched`);
        if (data.pdf_created) parts.push(`${data.pdf_created} new PDF record(s)`);
        if (data.citations_extracted) parts.push(`${data.citations_extracted} citation contexts`);
        showToast(parts.length ? `Added: ${parts.join(", ")}.` : "No new records added.", 5500);
      }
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
    if (!leftPane || document.getElementById("pdf-drop-overlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "pdf-drop-overlay";
    overlay.style.cssText = "position:absolute;inset:14px;z-index:60;display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:var(--bg-panel);border:2.5px dashed var(--accent);pointer-events:none;text-align:center;padding:24px;";
    overlay.innerHTML = `<div style="font-size:15px;font-weight:700;letter-spacing:0.06em;">DROP BIBLIOGRAPHY (.RIS / .BIB / .CSV) OR .PDF FILES</div><div class="muted" style="font-size:12px;">Appends new citations to this project and auto-matches PDFs</div>`;
    leftPane.appendChild(overlay);

    let dragDepth = 0;
    leftPane.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; overlay.style.display = "flex"; });
    leftPane.addEventListener("dragover", (e) => { e.preventDefault(); });
    leftPane.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) overlay.style.display = "none"; });
    leftPane.addEventListener("drop", async (e) => {
      e.preventDefault();
      dragDepth = 0;
      overlay.style.display = "none";
      await window.uploadPdfBatchFiles(e.dataTransfer?.files);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initBatchPdfDrop);
  } else {
    initBatchPdfDrop();
  }
})();
