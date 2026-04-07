/**
 * main.ts — UI logic for penpot-io plugin.
 *
 * Handles file drop/select, PPTX/PDF parsing, and communication with plugin sandbox.
 * Supports password-protected PPTX (ECMA-376) and PDF files.
 */

import { parsePptx } from "./pptx-parser";
import { parsePdf } from "./pdf-parser";
import { isOLE2, decryptOffice } from "./office-crypto";
import type { SlideData, ImportOptions, PluginMessage } from "./types";

// ─── Theme ────────────────────────────────────────────────

const urlParams = new URLSearchParams(window.location.search);
const theme = urlParams.get("theme") || "dark";
document.documentElement.setAttribute("data-theme", theme);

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
let fileExt = "";
let needsPassword: "ole2" | "pdf" | null = null;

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
const passwordSection = document.getElementById("password-section") as HTMLDivElement;
const passwordInput = document.getElementById("password-input") as HTMLInputElement;
const btnUnlock = document.getElementById("btn-unlock") as HTMLButtonElement;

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

// ─── Password unlock ─────────────────────────────────────

btnUnlock.addEventListener("click", () => tryUnlock());
passwordInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") tryUnlock();
});

async function tryUnlock() {
    const password = passwordInput.value;
    if (!password || !fileBuffer) return;

    hidePasswordSection();
    showStatus("", "info");

    try {
        if (needsPassword === "ole2") {
            showProgress("Decrypting…", 20);
            const decrypted = await decryptOffice(fileBuffer, password);

            showProgress("Parsing PPTX…", 50);
            parsedSlides = await parsePptx(decrypted.buffer as ArrayBuffer, (msg) => {
                progressText.textContent = msg;
            });
        } else if (needsPassword === "pdf") {
            showProgress("Decrypting PDF…", 20);
            parsedSlides = await parsePdf(fileBuffer, (msg) => {
                progressText.textContent = msg;
            }, password);
        }

        needsPassword = null;
        showProgress("Done!", 100);
        setTimeout(() => hideProgress(), 500);
        showFileResult();

    } catch (err: any) {
        hideProgress();
        const msg = err?.message || String(err);
        if (msg.includes("Wrong password") || msg.includes("password")) {
            showStatus("⛔ Wrong password. Try again.", "error");
            showPasswordSection();
        } else {
            showStatus(`Parse error: ${msg}`, "error");
        }
        console.error("[penpot-io] Unlock error:", err);
    }
}

// ─── Process File ─────────────────────────────────────────

async function processFile(file: File) {
    fileExt = file.name.toLowerCase().split(".").pop() || "";
    if (!["pptx", "pdf"].includes(fileExt)) {
        showStatus("Supported formats: .pptx, .pdf", "error");
        return;
    }

    fileName = file.name;
    needsPassword = null;
    showStatus("", "info");
    hidePasswordSection();
    showProgress("Reading file…", 10);

    try {
        fileBuffer = await file.arrayBuffer();
        const header = new Uint8Array(fileBuffer.slice(0, 8));

        // ─── OLE2 = password-protected Office file ────────
        if (isOLE2(header)) {
            hideProgress();
            needsPassword = "ole2";
            showPasswordSection();
            dropzone.style.display = "none";
            fileNameEl.textContent = file.name;
            fileSizeEl.textContent = formatSize(file.size);
            fileMetaEl.textContent = "🔒 encrypted";
            fileInfo.classList.add("visible");
            return;
        }

        // PPTX must be a valid ZIP
        if (fileExt === "pptx" && (header[0] !== 0x50 || header[1] !== 0x4B)) {
            showStatus("⛔ Invalid file — not a valid PPTX.", "error");
            hideProgress();
            return;
        }

        // ─── Parse normally ───────────────────────────────
        if (fileExt === "pptx") {
            showProgress("Parsing PPTX…", 30);
            parsedSlides = await parsePptx(fileBuffer, (msg) => {
                progressText.textContent = msg;
            });
        } else if (fileExt === "pdf") {
            showProgress("Parsing PDF…", 30);
            parsedSlides = await parsePdf(fileBuffer, (msg) => {
                progressText.textContent = msg;
            });
        }

        showProgress("Done!", 100);
        setTimeout(() => hideProgress(), 500);
        showFileResult();

    } catch (err: any) {
        hideProgress();
        // pdf.js PasswordException
        if (err?.name === "PasswordException" || err?.message?.includes("password")) {
            needsPassword = "pdf";
            showPasswordSection();
            dropzone.style.display = "none";
            fileNameEl.textContent = file.name;
            fileSizeEl.textContent = formatSize(file.size);
            fileMetaEl.textContent = "🔒 encrypted";
            fileInfo.classList.add("visible");
        } else {
            const msg = err instanceof Error ? err.message : String(err);
            showStatus(`Parse error: ${msg}`, "error");
        }
        console.error("[penpot-io] Parse error:", err);
    }
}

// ─── UI Helpers ───────────────────────────────────────────

function showFileResult() {
    const unitName = fileExt === "pdf" ? "pages" : "slides";
    fileNameEl.textContent = fileName;
    fileSizeEl.textContent = formatSize(fileBuffer?.byteLength || 0);
    fileMetaEl.textContent = `${parsedSlides.length} ${unitName}, ${parsedSlides.reduce((s, sl) => s + sl.elements.length, 0)} elements`;
    fileInfo.classList.add("visible");
    renderSlidesPreview();
    optionsEl.classList.add("visible");
    btnImport.disabled = false;
    dropzone.style.display = "none";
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
    fileExt = "";
    needsPassword = null;
    fileInput.value = "";
    passwordInput.value = "";

    fileInfo.classList.remove("visible");
    slidesPreview.classList.remove("visible");
    optionsEl.classList.remove("visible");
    hidePasswordSection();
    btnImport.disabled = true;
    dropzone.style.display = "";
    showStatus("", "info");
}

function showPasswordSection() {
    passwordSection.classList.add("visible");
    passwordInput.value = "";
    passwordInput.focus();
}

function hidePasswordSection() {
    passwordSection.classList.remove("visible");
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
