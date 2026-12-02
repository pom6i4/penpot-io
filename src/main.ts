/**
 * main.ts — Native Penpot Design System UI controller for Penpot IO.
 *
 * Bridges Penpot SES sandbox <-> iframe via postMessage for:
 *  1) Export: Penpot boards (Current Page or All Pages) -> editable .pptx
 *  2) Import: .pptx / .pdf -> native Penpot boards (progressive per-slide stream)
 *  3) Native Light/Dark theme sync with Penpot (?theme= + themechange)
 */

import "./ui.css";
import { exportSlidesToPptx } from "./pptx-exporter";
import { parsePptx } from "./pptx-parser";
import { parsePdf } from "./pdf-parser";
import { decryptOffice, isOLE2 } from "./office-crypto";
import type {
  ExportFontPolicy,
  ExportMode,
  ExportOptions,
  ExportPreflight,
  ExportScope,
  FontSubstitution,
  FrameCandidate,
  ImportOptions,
  PluginMessage,
  SlideData,
  SlideSizePreset,
  SortOrder,
  UIMessage,
} from "./types";

// ─── Native Penpot Theme Sync ───────────────────────────────────────────────

function applyTheme(theme: string | null | undefined): void {
  const normalized = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = normalized;
}

const initialTheme = new URLSearchParams(window.location.search).get("theme");
applyTheme(initialTheme);

// ─── DOM Elements ───────────────────────────────────────────────────────────

const pageMetaEl = document.getElementById("page-meta") as HTMLSpanElement;
const btnRefresh = document.getElementById("btn-refresh") as HTMLButtonElement;
const tabExportBtn = document.getElementById("tab-export") as HTMLButtonElement;
const tabImportBtn = document.getElementById("tab-import") as HTMLButtonElement;
const panelExportEl = document.getElementById("panel-export") as HTMLDivElement;
const panelImportEl = document.getElementById("panel-import") as HTMLDivElement;

// Export DOM
const scopeCurrentBtn = document.getElementById("scope-current") as HTMLButtonElement;
const scopeAllBtn = document.getElementById("scope-all") as HTMLButtonElement;
const frameCounterEl = document.getElementById("frame-counter") as HTMLSpanElement;
const framesListEl = document.getElementById("frames-list") as HTMLDivElement;
const btnSelectAll = document.getElementById("btn-select-all") as HTMLButtonElement;
const btnSelectNone = document.getElementById("btn-select-none") as HTMLButtonElement;
const slideSizeEl = document.getElementById("slide-size") as HTMLSelectElement;
const sortOrderEl = document.getElementById("sort-order") as HTMLSelectElement;
const rasterScaleEl = document.getElementById("raster-scale") as HTMLSelectElement;
const fileNameEl = document.getElementById("file-name") as HTMLInputElement;
const exportPreflightEl = document.getElementById("export-preflight") as HTMLElement;
const preflightBadgesEl = document.getElementById("preflight-badges") as HTMLSpanElement;
const preflightFontsTextEl = document.getElementById("preflight-fonts-text") as HTMLDivElement;
const fontPolicyRowEl = document.getElementById("font-policy-row") as HTMLDivElement;
const fontPolicyEl = document.getElementById("font-policy") as HTMLSelectElement;
const fallbackFontWrapEl = document.getElementById("fallback-font-wrap") as HTMLDivElement;
const fallbackFontEl = document.getElementById("fallback-font") as HTMLSelectElement;
const btnExport = document.getElementById("btn-export") as HTMLButtonElement;
const modeCards = Array.from(
  document.querySelectorAll<HTMLLabelElement>("#panel-export .mode-card")
);

// Import DOM
const dropZoneEl = document.getElementById("drop-zone") as HTMLLabelElement;
const importFileInput = document.getElementById("import-file-input") as HTMLInputElement;
const btnClearFile = document.getElementById("btn-clear-file") as HTMLButtonElement;
const fileSummaryEl = document.getElementById("file-summary") as HTMLDivElement;
const fileSummaryNameEl = document.getElementById("file-summary-name") as HTMLDivElement;
const fileSummaryMetaEl = document.getElementById("file-summary-meta") as HTMLDivElement;
const passwordSectionEl = document.getElementById("password-section") as HTMLElement;
const importPasswordEl = document.getElementById("import-password") as HTMLInputElement;
const btnTogglePwd = document.getElementById("btn-toggle-pwd") as HTMLButtonElement;
const btnUnlock = document.getElementById("btn-unlock") as HTMLButtonElement;
const pdfOptionsSectionEl = document.getElementById("pdf-options-section") as HTMLElement;
const pdfModeCards = Array.from(
  document.querySelectorAll<HTMLLabelElement>("#pdf-options-section .mode-card")
);
const pdfTextRowEl = document.getElementById("pdf-text-row") as HTMLLabelElement;
const pdfOverlayTextEl = document.getElementById("pdf-overlay-text") as HTMLInputElement;
const pdfBgRowEl = document.getElementById("pdf-bg-row") as HTMLLabelElement;
const pdfWithBgEl = document.getElementById("pdf-with-bg") as HTMLInputElement;
const importLayoutEl = document.getElementById("import-layout") as HTMLSelectElement;
const importBoardSizeEl = document.getElementById("import-board-size") as HTMLSelectElement;
const importSpacingEl = document.getElementById("import-spacing") as HTMLInputElement;
const importScaleEl = document.getElementById("import-scale") as HTMLSelectElement;
const fontNoticeEl = document.getElementById("font-notice") as HTMLElement;
const importActionsEl = document.getElementById("import-actions") as HTMLDivElement;
const btnImport = document.getElementById("btn-import") as HTMLButtonElement;
const btnCancelImport = document.getElementById("btn-cancel-import") as HTMLButtonElement;

// Shared status DOM
const statusBoxEl = document.getElementById("status-box") as HTMLElement;
const statusTextEl = document.getElementById("status-text") as HTMLSpanElement;
const statusPctEl = document.getElementById("status-pct") as HTMLSpanElement;
const progressBarEl = document.getElementById("progress-bar") as HTMLDivElement;

// ─── State ──────────────────────────────────────────────────────────────────

let activeTab: "export" | "import" = "export";
let exportScope: ExportScope = "currentPage";
let frames: FrameCandidate[] = [];
const selectedIds = new Set<string>();
let userEditedFileName = false;
let isBusy = false;
let lastPreflight: ExportPreflight | undefined;

// Import state
let loadedFileName = "";
let loadedFileExt: "pptx" | "pdf" | "" = "";
let loadedFileBuffer: ArrayBuffer | null = null;
let loadedPassword = "";
let parsedSlides: SlideData[] = [];
let pendingImportSlides: SlideData[] = [];
let pendingImportOptions: ImportOptions | null = null;
let importCursor = 0;
let importedElementsTotal = 0;
let importCancelled = false;

function postToPlugin(msg: UIMessage): void {
  parent.postMessage(msg, "*");
}

// ─── Status & Preflight Helpers ─────────────────────────────────────────────

function setStatus(
  text: string,
  opts?: { pct?: number; state?: "normal" | "error" | "success" }
): void {
  statusBoxEl.classList.remove("hidden", "is-error", "is-success");
  if (opts?.state === "error") statusBoxEl.classList.add("is-error");
  if (opts?.state === "success") statusBoxEl.classList.add("is-success");

  statusTextEl.textContent = text;
  if (typeof opts?.pct === "number") {
    const clamped = Math.max(0, Math.min(100, Math.round(opts.pct)));
    statusPctEl.textContent = `${clamped}%`;
    progressBarEl.style.width = `${clamped}%`;
  } else {
    statusPctEl.textContent = "";
  }
}

function hideStatus(): void {
  statusBoxEl.classList.add("hidden");
}

function renderExportPreflight(pf?: ExportPreflight): void {
  lastPreflight = pf;
  if (!pf || activeTab !== "export") {
    exportPreflightEl.classList.add("hidden");
    return;
  }
  const hasCustom = pf.customFonts.length > 0;
  const badges: string[] = [];
  if (pf.notesCount > 0) badges.push(`${pf.notesCount} notes`);
  if (pf.maskCount > 0) badges.push(`${pf.maskCount} mask`);
  if (pf.blurCount > 0) badges.push(`${pf.blurCount} blur`);
  if (pf.ignoredCount > 0) badges.push(`${pf.ignoredCount} #ignore`);

  if (!hasCustom && badges.length === 0) {
    exportPreflightEl.classList.add("hidden");
    return;
  }

  exportPreflightEl.classList.remove("hidden");
  exportPreflightEl.classList.toggle("is-info", !hasCustom);
  preflightBadgesEl.textContent = badges.join(" · ");

  if (hasCustom) {
    const shown = pf.customFonts.slice(0, 5).join(", ");
    const more =
      pf.customFonts.length > 5 ? ` (+${pf.customFonts.length - 5})` : "";
    preflightFontsTextEl.textContent = `Non-system font${pf.customFonts.length > 1 ? "s" : ""} (${shown}${more}) may substitute in PowerPoint.`;
    fontPolicyRowEl.classList.remove("hidden");
  } else {
    preflightFontsTextEl.textContent =
      "All fonts are PowerPoint-safe system fonts.";
    fontPolicyRowEl.classList.add("hidden");
  }
}

function renderFontNotice(
  subs: FontSubstitution[],
  prefix = "Substituted unavailable fonts"
): void {
  if (!subs || subs.length === 0) {
    fontNoticeEl.classList.add("hidden");
    fontNoticeEl.textContent = "";
    return;
  }
  const summary = subs
    .slice(0, 6)
    .map((s) => `${s.requested} → ${s.used}`)
    .join(", ");
  const extra = subs.length > 6 ? ` (+${subs.length - 6} more)` : "";
  fontNoticeEl.textContent = `${prefix}: ${summary}${extra}`;
  fontNoticeEl.classList.remove("hidden");
}

function collectSlideFonts(slides: SlideData[]): string[] {
  const fams = new Set<string>();
  const walk = (els: SlideData["elements"]) => {
    for (const el of els) {
      if (el.type === "text") {
        if (el.fontFamily) fams.add(el.fontFamily);
        if (el.runs) {
          for (const r of el.runs) if (r.fontFamily) fams.add(r.fontFamily);
        }
      } else if (el.type === "group") {
        walk(el.children);
      }
    }
  };
  for (const s of slides) walk(s.elements);
  return Array.from(fams);
}

// ─── Tabs & Scope ───────────────────────────────────────────────────────────

function setActiveTab(tab: "export" | "import"): void {
  activeTab = tab;
  const isExport = tab === "export";
  tabExportBtn.classList.toggle("is-active", isExport);
  tabExportBtn.setAttribute("aria-selected", String(isExport));
  tabImportBtn.classList.toggle("is-active", !isExport);
  tabImportBtn.setAttribute("aria-selected", String(!isExport));

  panelExportEl.classList.toggle("hidden", !isExport);
  panelImportEl.classList.toggle("hidden", isExport);
  btnExport.classList.toggle("hidden", !isExport);
  importActionsEl.classList.toggle("hidden", isExport);
  if (!isBusy) hideStatus();
  renderExportPreflight(lastPreflight);
}

function setExportScope(scope: ExportScope): void {
  exportScope = scope;
  scopeCurrentBtn.classList.toggle("is-active", scope === "currentPage");
  scopeAllBtn.classList.toggle("is-active", scope === "allPages");
  postToPlugin({ kind: "refreshFrames", scope });
}

tabExportBtn.addEventListener("click", () => {
  if (!isBusy) setActiveTab("export");
});
tabImportBtn.addEventListener("click", () => {
  if (!isBusy) setActiveTab("import");
});
scopeCurrentBtn.addEventListener("click", () => {
  if (!isBusy) setExportScope("currentPage");
});
scopeAllBtn.addEventListener("click", () => {
  if (!isBusy) setExportScope("allPages");
});

// ─── Export Controls & Frame List ───────────────────────────────────────────

function getSelectedMode(): ExportMode {
  const checked = document.querySelector<HTMLInputElement>(
    'input[name="export-mode"]:checked'
  );
  return (checked?.value as ExportMode) || "hybrid";
}

function syncModeCards(): void {
  const mode = getSelectedMode();
  for (const card of modeCards) {
    card.classList.toggle("is-active", card.dataset.mode === mode);
  }
}

for (const card of modeCards) {
  card.addEventListener("click", () => {
    const input = card.querySelector("input");
    if (input) input.checked = true;
    syncModeCards();
  });
}

fontPolicyEl.addEventListener("change", () => {
  fallbackFontWrapEl.classList.toggle(
    "hidden",
    fontPolicyEl.value !== "substitute"
  );
});

function sortCandidates(
  list: FrameCandidate[],
  order: SortOrder
): FrameCandidate[] {
  const copy = [...list];
  if (order === "name") {
    return copy.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true })
    );
  }
  if (order === "reading") {
    return copy.sort((a, b) => {
      if (exportScope === "allPages" && a.pageId !== b.pageId) return 0;
      if (Math.abs(a.y - b.y) > 120) return a.y - b.y;
      return a.x - b.x;
    });
  }
  return copy;
}

function updateExportButton(): void {
  const count = selectedIds.size;
  frameCounterEl.textContent = `${count}/${frames.length}`;
  btnExport.disabled = isBusy || count === 0;
  btnExport.textContent =
    count > 0
      ? `Export ${count} slide${count === 1 ? "" : "s"} (.pptx)`
      : "Select boards to export";
}

function renderFramesList(): void {
  const ordered = sortCandidates(frames, sortOrderEl.value as SortOrder);
  framesListEl.innerHTML = "";

  if (ordered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No boards found on this page.";
    framesListEl.appendChild(empty);
    updateExportButton();
    return;
  }

  let lastPageId = "";
  for (const f of ordered) {
    if (exportScope === "allPages" && f.pageId !== lastPageId) {
      lastPageId = f.pageId;
      const hdr = document.createElement("div");
      hdr.className = "page-group-header";
      hdr.textContent = f.pageName;
      framesListEl.appendChild(hdr);
    }

    const row = document.createElement("label");
    row.className = "frame-item";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = selectedIds.has(f.id);
    cb.addEventListener("change", () => {
      if (cb.checked) selectedIds.add(f.id);
      else selectedIds.delete(f.id);
      updateExportButton();
    });

    const name = document.createElement("span");
    name.className = "frame-name";
    name.textContent = f.name;
    name.title = f.name;

    const dims = document.createElement("span");
    dims.className = "frame-dims";
    dims.textContent = `${f.width}×${f.height}`;

    row.append(cb, name, dims);
    framesListEl.appendChild(row);
  }

  updateExportButton();
}

sortOrderEl.addEventListener("change", renderFramesList);
fileNameEl.addEventListener("input", () => {
  userEditedFileName = fileNameEl.value.trim().length > 0;
});

btnRefresh.addEventListener("click", () => {
  if (!isBusy) postToPlugin({ kind: "refreshFrames", scope: exportScope });
});

btnSelectAll.addEventListener("click", () => {
  if (isBusy) return;
  for (const f of frames) selectedIds.add(f.id);
  renderFramesList();
});

btnSelectNone.addEventListener("click", () => {
  if (isBusy) return;
  selectedIds.clear();
  renderFramesList();
});

btnExport.addEventListener("click", () => {
  if (isBusy || selectedIds.size === 0) return;
  const orderedIds = sortCandidates(frames, sortOrderEl.value as SortOrder)
    .filter((f) => selectedIds.has(f.id))
    .map((f) => f.id);

  isBusy = true;
  updateExportButton();
  setStatus(`Extracting ${orderedIds.length} board(s)…`, { pct: 10 });

  const options: ExportOptions = {
    frameIds: orderedIds,
    mode: getSelectedMode(),
    slideSize: slideSizeEl.value as SlideSizePreset,
    sortOrder: sortOrderEl.value as SortOrder,
    rasterScale: Number(rasterScaleEl.value) || 2,
    fileName: fileNameEl.value.trim() || "presentation",
    scope: exportScope,
    fontPolicy: fontPolicyEl.value as ExportFontPolicy,
    fallbackFont: fallbackFontEl.value || "Arial",
  };
  postToPlugin({ kind: "startExport", options });
});

// ─── Import Controls & File Parsing ─────────────────────────────────────────

function getSelectedPdfMode(): "raster" | "vector" {
  const checked = document.querySelector<HTMLInputElement>(
    'input[name="pdf-mode"]:checked'
  );
  return checked?.value === "vector" ? "vector" : "raster";
}

function syncPdfModeCards(): void {
  const mode = getSelectedPdfMode();
  for (const card of pdfModeCards) {
    card.classList.toggle("is-active", card.dataset.pdfMode === mode);
  }
  pdfTextRowEl.classList.toggle("hidden", mode !== "raster");
  pdfBgRowEl.classList.toggle("hidden", mode !== "vector");
}

for (const card of pdfModeCards) {
  card.addEventListener("click", () => {
    const input = card.querySelector("input");
    if (input) input.checked = true;
    syncPdfModeCards();
    if (loadedFileBuffer && loadedFileExt === "pdf" && !isBusy) {
      void parseLoadedFile(loadedPassword);
    }
  });
}

pdfOverlayTextEl.addEventListener("change", () => {
  if (loadedFileBuffer && loadedFileExt === "pdf" && !isBusy) {
    void parseLoadedFile(loadedPassword);
  }
});

pdfWithBgEl.addEventListener("change", () => {
  if (loadedFileBuffer && loadedFileExt === "pdf" && !isBusy) {
    void parseLoadedFile(loadedPassword);
  }
});

function updateImportButton(): void {
  const count = parsedSlides.length;
  btnImport.disabled = isBusy || count === 0;
  btnCancelImport.classList.toggle("hidden", !isBusy);
  if (count > 0) {
    btnImport.textContent = `Import ${count} slide${count === 1 ? "" : "s"} to Penpot`;
  } else {
    btnImport.textContent = "Choose a .pptx or .pdf file";
  }
}

function resetImportFile(): void {
  loadedFileName = "";
  loadedFileExt = "";
  loadedFileBuffer = null;
  loadedPassword = "";
  parsedSlides = [];
  importFileInput.value = "";
  importPasswordEl.value = "";
  fileSummaryEl.classList.add("hidden");
  btnClearFile.classList.add("hidden");
  passwordSectionEl.classList.add("hidden");
  pdfOptionsSectionEl.classList.add("hidden");
  dropZoneEl.classList.remove("hidden");
  renderFontNotice([]);
  hideStatus();
  updateImportButton();
}

btnClearFile.addEventListener("click", () => {
  if (!isBusy) resetImportFile();
});

btnTogglePwd.addEventListener("click", () => {
  importPasswordEl.type =
    importPasswordEl.type === "password" ? "text" : "password";
});

btnUnlock.addEventListener("click", () => {
  if (!loadedFileBuffer || isBusy) return;
  loadedPassword = importPasswordEl.value;
  void parseLoadedFile(loadedPassword);
});

importPasswordEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && loadedFileBuffer && !isBusy) {
    loadedPassword = importPasswordEl.value;
    void parseLoadedFile(loadedPassword);
  }
});

async function handleSelectedFile(file: File): Promise<void> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".pptx") && !lower.endsWith(".pdf") && !lower.endsWith(".ai")) {
    setStatus("Please choose a .pptx or .pdf file.", { state: "error" });
    return;
  }

  loadedFileName = file.name;
  loadedFileExt = lower.endsWith(".pptx") ? "pptx" : "pdf";
  loadedPassword = "";
  loadedFileBuffer = await file.arrayBuffer();

  dropZoneEl.classList.add("hidden");
  btnClearFile.classList.remove("hidden");
  fileSummaryEl.classList.remove("hidden");
  fileSummaryNameEl.textContent = file.name;
  fileSummaryMetaEl.textContent = `${(file.size / 1024).toFixed(1)} KB · Parsing…`;
  pdfOptionsSectionEl.classList.toggle("hidden", loadedFileExt !== "pdf");
  passwordSectionEl.classList.add("hidden");
  renderFontNotice([]);
  syncPdfModeCards();

  await parseLoadedFile("");
}

async function parseLoadedFile(password: string): Promise<void> {
  if (!loadedFileBuffer) return;
  isBusy = true;
  parsedSlides = [];
  updateImportButton();

  try {
    if (loadedFileExt === "pptx") {
      let workBuf = loadedFileBuffer;
      const bytes = new Uint8Array(workBuf);
      if (isOLE2(bytes)) {
        if (!password) {
          passwordSectionEl.classList.remove("hidden");
          fileSummaryMetaEl.textContent = "Password-protected .pptx";
          setStatus("Enter password to unlock .pptx", { state: "normal" });
          isBusy = false;
          updateImportButton();
          return;
        }
        setStatus("Decrypting .pptx locally…", { pct: 20 });
        const decrypted = await decryptOffice(workBuf, password);
        workBuf = decrypted.buffer.slice(
          decrypted.byteOffset,
          decrypted.byteOffset + decrypted.byteLength
        ) as ArrayBuffer;
        passwordSectionEl.classList.add("hidden");
      }

      setStatus("Parsing .pptx slides…", { pct: 45 });
      const parsed = await parsePptx(workBuf, (msg) =>
        setStatus(msg, { pct: 70 })
      );
      parsedSlides = parsed.slides;

      const families =
        parsed.fonts && parsed.fonts.length > 0
          ? parsed.fonts
          : collectSlideFonts(parsed.slides);
      if (families.length > 0) {
        postToPlugin({ kind: "checkFonts", families });
      }
    } else if (loadedFileExt === "pdf") {
      const pdfMode = getSelectedPdfMode();
      setStatus("Rendering PDF pages…", { pct: 20 });
      const slides = await parsePdf(
        loadedFileBuffer,
        (msg) => setStatus(msg, { pct: 55 }),
        password || undefined,
        pdfMode === "vector",
        pdfMode === "vector" ? pdfWithBgEl.checked : false,
        pdfMode === "raster" ? pdfOverlayTextEl.checked : false
      );
      parsedSlides = slides;
      passwordSectionEl.classList.add("hidden");
    }

    const totalEls = parsedSlides.reduce((acc, s) => acc + s.elements.length, 0);
    const dims = parsedSlides[0]
      ? `${Math.round(parsedSlides[0].width)}×${Math.round(parsedSlides[0].height)} px`
      : "";
    fileSummaryMetaEl.textContent = `${parsedSlides.length} slide(s) · ${totalEls} elements${dims ? ` · ${dims}` : ""}`;
    setStatus(
      `Ready: ${parsedSlides.length} slide(s) parsed (${totalEls} elements)`,
      { pct: 100, state: "success" }
    );
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) {
      passwordSectionEl.classList.remove("hidden");
      fileSummaryMetaEl.textContent = "Password required";
      setStatus("Invalid or missing password.", { state: "error" });
    } else {
      fileSummaryMetaEl.textContent = "Parse failed";
      setStatus(msg, { state: "error" });
    }
  } finally {
    isBusy = false;
    updateImportButton();
  }
}

importFileInput.addEventListener("change", () => {
  const file = importFileInput.files?.[0];
  if (file) void handleSelectedFile(file);
});

dropZoneEl.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZoneEl.classList.add("is-dragover");
});
dropZoneEl.addEventListener("dragleave", () => {
  dropZoneEl.classList.remove("is-dragover");
});
dropZoneEl.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZoneEl.classList.remove("is-dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) void handleSelectedFile(file);
});

// Progressive Slide Import Driver
function sendNextSlide(): void {
  if (importCancelled || importCursor >= pendingImportSlides.length) {
    postToPlugin({ kind: "finishImport" });
    return;
  }
  const slide = pendingImportSlides[importCursor];
  const slideNum = importCursor + 1;
  const totalSlides = pendingImportSlides.length;
  setStatus(`Importing slide ${slideNum}/${totalSlides}…`, {
    pct: Math.round(((slideNum - 1) / totalSlides) * 100),
  });
  postToPlugin({
    kind: "importSlide",
    slide,
    slideNum,
    totalSlides,
    offsetIndex: importCursor,
    options: pendingImportOptions!,
  });
}

btnImport.addEventListener("click", () => {
  if (isBusy || parsedSlides.length === 0) return;
  isBusy = true;
  importCancelled = false;
  pendingImportSlides = parsedSlides;
  importCursor = 0;
  importedElementsTotal = 0;
  pendingImportOptions = {
    slideSpacing: Math.max(0, Number(importSpacingEl.value) || 80),
    layout: importLayoutEl.value as ImportOptions["layout"],
    createFrames: true,
    scale: Number(importScaleEl.value) || 1,
    boardSize: importBoardSizeEl.value as ImportOptions["boardSize"],
  };
  updateImportButton();
  setStatus("Preparing Penpot canvas…", { pct: 5 });

  postToPlugin({
    kind: "startImport",
    slideWidth: parsedSlides[0].width,
    slideHeight: parsedSlides[0].height,
    options: pendingImportOptions,
  });
});

btnCancelImport.addEventListener("click", () => {
  if (!isBusy) return;
  importCancelled = true;
  setStatus("Cancelling after current slide…", { state: "normal" });
});

// ─── Sandbox Message Listener ───────────────────────────────────────────────

window.addEventListener("message", async (event: MessageEvent) => {
  const msg = event.data as PluginMessage | undefined;
  if (!msg || typeof msg !== "object" || !("kind" in msg)) return;

  switch (msg.kind) {
    case "themechange": {
      applyTheme(msg.theme);
      break;
    }

    case "framesList": {
      frames = msg.frames || [];
      exportScope = msg.scope || exportScope;
      scopeCurrentBtn.classList.toggle("is-active", exportScope === "currentPage");
      scopeAllBtn.classList.toggle("is-active", exportScope === "allPages");
      scopeAllBtn.textContent =
        msg.pageCount > 1 ? `All Pages (${msg.pageCount})` : "All Pages";

      pageMetaEl.textContent =
        exportScope === "allPages"
          ? `${msg.pageCount} pages · ${frames.length} board(s)`
          : `${msg.pageName} · ${frames.length} board(s)`;

      if (!userEditedFileName && msg.fileName) {
        fileNameEl.value = msg.fileName.replace(/\.pptx$/i, "");
      }

      selectedIds.clear();
      const preselected = frames.filter((f) => f.selected);
      const initial = preselected.length > 0 ? preselected : frames;
      for (const f of initial) selectedIds.add(f.id);

      renderFramesList();
      renderExportPreflight(msg.preflight);
      break;
    }

    case "exportProgress": {
      const pct = Math.round((msg.current / Math.max(1, msg.total)) * 75);
      setStatus(msg.label, { pct });
      break;
    }

    case "exportData": {
      try {
        setStatus("Generating .pptx archive…", { pct: 85 });
        const result = await exportSlidesToPptx(
          msg.slides,
          {
            frameIds: [],
            mode: getSelectedMode(),
            slideSize: slideSizeEl.value as SlideSizePreset,
            sortOrder: sortOrderEl.value as SortOrder,
            rasterScale: Number(rasterScaleEl.value) || 2,
            fileName: msg.fileName,
            fontPolicy: fontPolicyEl.value as ExportFontPolicy,
            fallbackFont: fallbackFontEl.value || "Arial",
          },
          (log) => setStatus(log, { pct: 92 })
        );
        setStatus(
          `Saved ${result.fileName} (${msg.slides.length} slide${msg.slides.length === 1 ? "" : "s"}, ${result.elementCount} elements)`,
          { pct: 100, state: "success" }
        );
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err), {
          state: "error",
        });
      } finally {
        isBusy = false;
        updateExportButton();
      }
      break;
    }

    case "exportError": {
      isBusy = false;
      updateExportButton();
      setStatus(msg.error, { state: "error" });
      break;
    }

    case "fontsChecked": {
      if (msg.substitutions && msg.substitutions.length > 0) {
        renderFontNotice(
          msg.substitutions,
          "Unavailable fonts will fall back to Work Sans"
        );
      } else {
        renderFontNotice([]);
      }
      break;
    }

    case "importReady": {
      sendNextSlide();
      break;
    }

    case "slideImported": {
      importedElementsTotal += msg.elementCount || 0;
      importCursor++;
      const pct = Math.round(
        (importCursor / Math.max(1, pendingImportSlides.length)) * 100
      );
      setStatus(
        `Imported slide ${importCursor}/${pendingImportSlides.length}…`,
        { pct }
      );
      sendNextSlide();
      break;
    }

    case "importDone": {
      isBusy = false;
      updateImportButton();
      renderFontNotice(msg.substitutedFonts || []);
      const label = importCancelled
        ? `Cancelled after ${msg.slideCount} slide(s) (${msg.elementCount} elements)`
        : `Imported ${msg.slideCount} slide(s) (${msg.elementCount} elements)`;
      setStatus(label, {
        pct: 100,
        state: importCancelled ? "normal" : "success",
      });
      break;
    }

    case "importError": {
      isBusy = false;
      updateImportButton();
      setStatus(msg.error, { state: "error" });
      break;
    }
  }
});

// ─── Bootstrap ──────────────────────────────────────────────────────────────

syncModeCards();
syncPdfModeCards();
updateExportButton();
updateImportButton();
postToPlugin({ kind: "ready", scope: exportScope });
