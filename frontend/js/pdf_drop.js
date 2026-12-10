(function () {
  window.uploadPdfBatchFiles = async function (fileList) {
    const pdfs = Array.from(fileList || []).filter((f) =>
      f.name.toLowerCase().endsWith(".pdf")
    );
    if (!pdfs.length) {
      if (typeof showToast === "function") showToast("Select or drop one or more .pdf files.", 3500);
      return;
    }

    if (typeof showToast === "function") {
      showToast(`Ingesting ${pdfs.length} PDF(s) & extracting citation contexts...`, 25000);
    }

    const fd = new FormData();
    pdfs.forEach((file) => fd.append("files", file));

    try {
      const res = await fetch("/api/ingest/pdfs-batch", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Batch PDF ingest failed");

      if (data.graph && typeof applyGraphState === "function") {
        applyGraphState(data.graph, false);
      }
      if (typeof showToast === "function") {
        showToast(
          `PDFs processed: ${data.matched || 0} matched, ${data.created || 0} added, ${data.citations_extracted || 0} citation contexts extracted.`,
          5500
        );
      }
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message || "PDF batch upload failed", 5000);
    }
  };

  window.triggerBatchPdfPicker = function () {
    const inp = document.getElementById("batch-pdf-input");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  };

  function initBatchPdfDrop() {
    const leftPane = document.getElementById("left-pane");
    if (!leftPane || document.getElementById("pdf-drop-overlay")) return;

    const overlay = document.createElement("div");
    overlay.id = "pdf-drop-overlay";
    overlay.style.cssText = [
      "position:absolute",
      "inset:14px",
      "z-index:60",
      "display:none",
      "align-items:center",
      "justify-content:center",
      "flex-direction:column",
      "gap:8px",
      "background:rgba(5,7,12,0.88)",
      "border:2px dashed var(--accent)",
      "border-radius:6px",
      "color:var(--text-bright)",
      "pointer-events:none",
      "text-align:center",
      "padding:24px",
    ].join(";");
    overlay.innerHTML = `
      <div style="font-size:15px;font-weight:700;letter-spacing:0.06em;">DROP PDF FILES TO MATCH &amp; EXTRACT CITATIONS</div>
      <div class="muted" style="font-size:12px;">Auto-links to existing papers by DOI/title and extracts grounded in-text citation contexts</div>
    `;
    leftPane.appendChild(overlay);

    let dragDepth = 0;

    leftPane.addEventListener("dragenter", (e) => {
      if (!Array.from(e.dataTransfer?.types || []).includes("Files")) return;
      e.preventDefault();
      dragDepth += 1;
      overlay.style.display = "flex";
    });

    leftPane.addEventListener("dragover", (e) => {
      if (!Array.from(e.dataTransfer?.types || []).includes("Files")) return;
      e.preventDefault();
    });

    leftPane.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) overlay.style.display = "none";
    });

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
