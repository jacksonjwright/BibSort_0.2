async function openProjectModal() {
  openModal("project-modal");
  const listEl = document.getElementById("project-list-container");
  if (!listEl) return;
  listEl.innerHTML = `<p class="muted">Scanning workspace...</p>`;

  try {
    const res = await fetch("/api/projects");
    const data = await res.json();
    const projects = data.projects || [];

    if (projects.length === 0) {
      listEl.innerHTML = `<p class="muted">No saved <code>.bibsort</code> projects in <code>./BibSort_Projects</code> yet. Create one on the right!</p>`;
      return;
    }

    listEl.innerHTML = projects.map((p) => `
      <div class="project-item">
        <div>
          <div style="font-weight:700;font-size:13.5px;">${escapeHtml(p.name)}</div>
          <div class="muted">${p.source_count} sources · ${p.pdf_count} PDFs</div>
        </div>
        <button class="btn btn-primary btn-sm" data-path="${escapeHtml(p.path)}" onclick="loadExistingProject(this.dataset.path)">Open</button>
      </div>
    `).join("");
  } catch (err) {
    listEl.innerHTML = `<p class="muted" style="color:#dc2626;">Error loading projects: ${escapeHtml(err.message)}</p>`;
  }
}

async function loadExistingProject(bundlePath) {
  showToast("Opening project...");
  try {
    const res = await fetch("/api/projects/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle_path: bundlePath }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed to open project");

    if (data.graph) {
      const lbl = document.getElementById("active-project-label"); if (lbl) { const fn = data.project_name.endsWith(".bibsort") || data.project_name.endsWith(".db") ? data.project_name : `${data.project_name}.bibsort`; lbl.textContent = fn; lbl.parentElement.title = `Active Bundle: ${fn}`; }
      window.activeSelectedNode = null;
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
      applyGraphState(data.graph, true);
      closeModal("project-modal");
      showToast(`Loaded "${data.project_name}"`);
    }
  } catch (err) {
    showToast(`Error: ${err.message}`, 6000);
  }
}

async function createNewProject() {
  const name = document.getElementById("new-project-name")?.value.trim() || "Untitled_Library";
  const targetDir = document.getElementById("new-project-dir")?.value.trim() || "";
  const ontologyMode = document.getElementById("new-project-ontology")?.value || "hybrid";
  const fileInput = document.getElementById("new-project-file");

  const fd = new FormData();
  fd.append("project_name", name);
  fd.append("target_dir", targetDir);
  fd.append("ontology_mode", ontologyMode);
  if (fileInput && fileInput.files.length > 0) {
    fd.append("file", fileInput.files[0]);
  }

  showToast("Creating library & compiling graph...", 10000);
  try {
    const res = await fetch("/api/projects/create", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Server error creating project");

    if (data.graph) {
      const lbl = document.getElementById("active-project-label"); if (lbl) { const fn = data.project_name.endsWith(".bibsort") || data.project_name.endsWith(".db") ? data.project_name : `${data.project_name}.bibsort`; lbl.textContent = fn; lbl.parentElement.title = `Active Bundle: ${fn}`; }
      window.activeSelectedNode = null;
      if (typeof renderSidebarMetadata === "function") renderSidebarMetadata(null);
      applyGraphState(data.graph, true);
      closeModal("project-modal");
      showToast(`Created "${data.project_name}" (${data.imported_count} records) — unsaved until Save & Export.`);
    }
  } catch (err) {
    showToast(`Create failed: ${err.message}`, 6000);
  }
}

async function saveProjectLocally() {
  showToast("Saving project to ./BibSort_Projects...");
  try {
    const res = await fetch("/api/projects/save", { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed to save project");
    closeModal("export-modal");
    showToast(`Saved "${data.project_name}" to local project folder!`, 4500);
  } catch (err) {
    showToast(`Save failed: ${err.message}`, 6000);
  }
}

function openExportModal() {
  openModal("export-modal");
}

function triggerModularExport() {
  const incDb = document.getElementById("exp-db").checked;
  const incBib = document.getElementById("exp-bib").checked;
  const bibFmt = document.getElementById("exp-bib-format").value;
  const incPdfs = document.getElementById("exp-pdfs").checked;

  const params = new URLSearchParams({
    include_project_data: incDb,
    include_bibliography: incBib,
    bib_format: bibFmt,
    include_pdfs: incPdfs,
  });

  window.location.href = `/api/export?${params.toString()}`;
  closeModal("export-modal");
}

