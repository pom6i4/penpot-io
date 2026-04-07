/**
 * main.ts — UI logic for penpot-io plugin.
 *
 * Handles file drop/select, PPTX/PDF parsing, and communication with plugin sandbox.
 */

import { parsePptx } from "./pptx-parser";
import { parsePdf } from "./pdf-parser";
import type { SlideData, ImportOptions, PluginMessage } from "./types";

// ─── Theme ────────────────────────────────────────────────

const urlParams = new URLSearchParams(window.location.search);
const theme = urlParams.get("theme") || "dark";
document.documentElement.setAttribute("data-theme", theme);

// Listen for theme changes from plugin
window.addEventListener("message", (event) => {
    const msg = event.data as PluginMessage;
    if (msg?.kind === "themechange") {
        document.documentElement.setAttribute("data-theme", (msg as any).theme);
    }
    if (msg?.kind === "result") {
        handleResult(msg as any);
    }
});

// ─── State ────────────────────────────────────────────────

let parsedSlides: SlideData[] = [];
let fileBuffer: ArrayBuffer | null = null;
let fileName = "";

// ─── DOM Elements ─────────────────────────────────────────

const dropzone = document.getElementById("dropzone") as HTMLDivElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const fileInfo = document.getElementById("file-info") as HTMLDivElement;
const fileNameEl = document.getElementById("file-name") as HTMLSpanElement;
const fileSizeEl = document.getElementById("file-size") as HTMLSpanElement;
const fileMetaEl = document.getElementById("file-meta") as HTMLSpanElement;
const btnClear = document.getElementById("btn-clear") as HTMLButtonElement;
const slidesPreview = document.getElementById("slides-preview") as HTMLDivElement;
const slidesListEl = document.getElementById("slides-list") as HTMLDivElement;
const optionsEl = document.getElementById("options") as HTMLDivElement;
const selectLayout = document.getElementById("opt-layout") as HTMLSelectElement;
const inputSpacing = document.getElementById("opt-spacing") as HTMLInputElement;
const inputScale = document.getElementById("opt-scale") as HTMLInputElement;
const scaleVal = document.getElementById("val-scale") as HTMLSpanElement;
const checkFrames = document.getElementById("opt-frames") as HTMLInputElement;
const btnImport = document.getElementById("btn-import") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLDivElement;
const progressEl = document.getElementById("progress") as HTMLDivElement;
const progressFill = document.getElementById("progress-fill") as HTMLDivElement;
const progressText = document.getElementById("progress-text") as HTMLSpanElement;

// ─── Drop Zone ────────────────────────────────────────────

dropzone.addEventListener("click", () => fileInput.click());

dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
});

dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("dragover");
});

dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    const file = e.dataTransfer?.files[0];
    if (file) processFile(file);
});

fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file) processFile(file);
});

btnClear.addEventListener("click", clearFile);

// ─── Process File ─────────────────────────────────────────

async function processFile(file: File) {
    const ext = file.name.toLowerCase().split(".").pop() || "";
    if (!['pptx', 'pdf'].includes(ext)) {
        showStatus("Supported formats: .pptx, .pdf", "error");
        return;
    }

    fileName = file.name;
    showStatus("", "info"); // hide

    // Show progress
    showProgress("Reading file…", 10);

    try {
        fileBuffer = await file.arrayBuffer();

        if (ext === "pptx") {
            showProgress("Parsing PPTX…", 30);
            parsedSlides = await parsePptx(fileBuffer, (msg) => {
                progressText.textContent = msg;
            });
        } else if (ext === "pdf") {
            showProgress("Parsing PDF…", 30);
            parsedSlides = await parsePdf(fileBuffer, (msg) => {
                progressText.textContent = msg;
            });
        }

        showProgress("Done!", 100);
        setTimeout(() => hideProgress(), 500);

        // Update UI
        const unitName = ext === "pdf" ? "pages" : "slides";
        fileNameEl.textContent = file.name;
        fileSizeEl.textContent = formatSize(file.size);
        fileMetaEl.textContent = `${parsedSlides.length} ${unitName}, ${parsedSlides.reduce((s, sl) => s + sl.elements.length, 0)} elements`;
        fileInfo.classList.add("visible");

        // Show slides preview
        renderSlidesPreview();

        // Show options
        optionsEl.classList.add("visible");
        btnImport.disabled = false;
        dropzone.style.display = "none";

    } catch (err) {
        hideProgress();
        const msg = err instanceof Error ? err.message : String(err);
        showStatus(`Parse error: ${msg}`, "error");
        console.error("[penpot-io] Parse error:", err);
    }
}

function renderSlidesPreview() {
    slidesListEl.innerHTML = "";
    for (const slide of parsedSlides) {
        const item = document.createElement("div");
        item.className = "slide-item";
        item.innerHTML = `
            <span class="slide-num">${slide.index + 1}</span>
            <span class="slide-info">${slide.width}×${slide.height}</span>
            <span class="slide-elements">${slide.elements.length} el.</span>
        `;
        slidesListEl.appendChild(item);
    }
    slidesPreview.classList.add("visible");
}

function clearFile() {
    parsedSlides = [];
    fileBuffer = null;
    fileName = "";
    fileInput.value = "";

    fileInfo.classList.remove("visible");
    slidesPreview.classList.remove("visible");
    optionsEl.classList.remove("visible");
    btnImport.disabled = true;
    dropzone.style.display = "";
    showStatus("", "info");
}

// ─── Import ───────────────────────────────────────────────

btnImport.addEventListener("click", () => {
    if (parsedSlides.length === 0) return;

    const options: ImportOptions = {
        layout: selectLayout.value as ImportOptions["layout"],
        slideSpacing: parseInt(inputSpacing.value, 10) || 100,
        scale: parseFloat(inputScale.value) || 1.0,
        createFrames: checkFrames.checked,
    };

    showStatus("Importing to Penpot…", "info");
    btnImport.disabled = true;

    // Send to plugin sandbox
    parent.postMessage({
        kind: "import",
        slides: parsedSlides,
        options,
    }, "*");
});

// ─── Scale slider ─────────────────────────────────────────

inputScale.addEventListener("input", () => {
    scaleVal.textContent = `${Math.round(parseFloat(inputScale.value) * 100)}%`;
});

// ─── Result handler ───────────────────────────────────────

function handleResult(msg: { success: boolean; slideCount: number; elementCount: number; error?: string }) {
    btnImport.disabled = false;
    if (msg.success) {
        showStatus(`✓ Imported ${msg.slideCount} slides, ${msg.elementCount} elements`, "success");
    } else {
        showStatus(`✗ Error: ${msg.error || "Unknown error"}`, "error");
    }
}

// ─── Helpers ──────────────────────────────────────────────

function showStatus(text: string, type: "success" | "error" | "info") {
    if (!text) {
        statusEl.classList.remove("visible");
        return;
    }
    statusEl.textContent = text;
    statusEl.className = `status visible ${type}`;
}

function showProgress(text: string, percent: number) {
    progressEl.classList.add("visible");
    progressFill.style.width = `${percent}%`;
    progressText.textContent = text;
}

function hideProgress() {
    progressEl.classList.remove("visible");
}

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
