/**
 * main.ts — UI logic for penpot-io plugin.
 *
 * Handles file drop/select, PPTX/PDF parsing, export to PPTX,
 * and communication with plugin sandbox.
 * Supports password-protected PPTX (ECMA-376) and PDF files.
 */

import { parsePptx } from "./pptx-parser";
import { parsePdf } from "./pdf-parser";
import { exportToPptx } from "./pptx-exporter";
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
    if (msg?.kind === "slideImported") {
        handleSlideImported(msg as any);
    }
    if (msg?.kind === "importReady") {
        // Viewport origin captured — start sending slides
        sendNextSlide();
    }
    if (msg?.kind === "exportData") {
        handleExportData(msg as any);
    }
});

// ─── State ────────────────────────────────────────────────

let parsedSlides: SlideData[] = [];
let detectedFonts: string[] = [];
let fileBuffer: ArrayBuffer | null = null;
let fileName = "";
let fileExt = "";
let needsPassword: "ole2" | "pdf" | null = null;
let lastParsedAsCurves = false;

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
const selectBoardSize = document.getElementById("opt-board-size") as HTMLSelectElement;
const btnImport = document.getElementById("btn-import") as HTMLButtonElement;
const btnCancel = document.getElementById("btn-cancel") as HTMLButtonElement;
const btnExport = document.getElementById("btn-export") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLDivElement;
const progressEl = document.getElementById("progress") as HTMLDivElement;
const progressFill = document.getElementById("progress-fill") as HTMLDivElement;
const progressText = document.getElementById("progress-text") as HTMLSpanElement;
const passwordSection = document.getElementById("password-section") as HTMLDivElement;
const passwordInput = document.getElementById("password-input") as HTMLInputElement;
const btnUnlock = document.getElementById("btn-unlock") as HTMLButtonElement;
const btnEye = document.getElementById("btn-eye") as HTMLButtonElement;
const eyeOpen = document.getElementById("eye-open") as HTMLElement;
const eyeClosed = document.getElementById("eye-closed") as HTMLElement;

// Password visibility toggle
btnEye?.addEventListener("click", () => {
    const isPassword = passwordInput.type === "password";
    passwordInput.type = isPassword ? "text" : "password";
    if (eyeOpen && eyeClosed) {
        eyeOpen.style.display = isPassword ? "none" : "";
        eyeClosed.style.display = isPassword ? "" : "none";
    }
    passwordInput.focus();
});

// ─── Tabs ─────────────────────────────────────────────────

const tabImport = document.getElementById("tab-import") as HTMLButtonElement;
const tabExport = document.getElementById("tab-export") as HTMLButtonElement;
const panelImport = document.getElementById("panel-import") as HTMLDivElement;
const panelExport = document.getElementById("panel-export") as HTMLDivElement;

tabImport?.addEventListener("click", () => {
    tabImport.classList.add("active");
    tabExport.classList.remove("active");
    panelImport.classList.add("active");
    panelExport.classList.remove("active");
});

tabExport?.addEventListener("click", () => {
    tabExport.classList.add("active");
    tabImport.classList.remove("active");
    panelExport.classList.add("active");
    panelImport.classList.remove("active");
});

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
            showProgress("Decrypting… (large files may take a while)", 20);
            console.log(`[Penpot IO] tryUnlock: password length=${password.length}`);
            const decrypted = await decryptOffice(fileBuffer, password);

            // Validate ZIP magic bytes (PK = 0x50 0x4B)
            console.log(`[Penpot IO] Decrypted: length=${decrypted.length}, first4=[${decrypted[0]?.toString(16)}, ${decrypted[1]?.toString(16)}, ${decrypted[2]?.toString(16)}, ${decrypted[3]?.toString(16)}]`);
            if (decrypted.length < 4 || decrypted[0] !== 0x50 || decrypted[1] !== 0x4B) {
                throw new Error("Wrong password");
            }

            showProgress("Parsing PPTX…", 50);
            // Use slice to get a clean ArrayBuffer (avoids byteOffset issues)
            const cleanBuffer = decrypted.buffer.slice(
                decrypted.byteOffset,
                decrypted.byteOffset + decrypted.byteLength,
            ) as ArrayBuffer;
            const pptxResult = await parsePptx(cleanBuffer, (msg) => {
                progressText.textContent = msg;
            });
            parsedSlides = pptxResult.slides;
            detectedFonts = pptxResult.fonts;
        } else if (needsPassword === "pdf") {
            showProgress("Decrypting PDF…", 20);
            const checkCurves = document.getElementById("opt-curves") as HTMLInputElement;
            lastParsedAsCurves = checkCurves ? checkCurves.checked : false;
            parsedSlides = await parsePdf(fileBuffer, (msg) => {
                progressText.textContent = msg;
            }, password, lastParsedAsCurves);
        }

        needsPassword = null;
        showProgress("Done!", 100);
        setTimeout(() => hideProgress(), 500);
        showFileResult();
    } catch (err: any) {
        hideProgress();
        const msg = err?.message || String(err);
        console.error("[Penpot IO] Decrypt/parse error:", err);
        if (msg.includes("Wrong password") || msg.includes("password")) {
            showStatus("⛔ Wrong password. Try again.", "error");
            showPasswordSection();
        } else {
            showStatus(`Parse error: ${msg}`, "error");
        }
    }
}

// ─── Process File ─────────────────────────────────────────

async function processFile(file: File) {
    fileExt = file.name.toLowerCase().split(".").pop() || "";
    if (!["pptx", "pdf", "ai"].includes(fileExt)) {
        showStatus("Supported formats: .pptx, .pdf, .ai", "error");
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

        if (fileExt === "pptx" && (header[0] !== 0x50 || header[1] !== 0x4B)) {
            showStatus("⛔ Invalid file — not a valid PPTX.", "error");
            hideProgress();
            return;
        }

        if (fileExt === "pptx") {
            showProgress("Parsing PPTX…", 30);
            const pptxResult = await parsePptx(fileBuffer, (msg) => { progressText.textContent = msg; });
            parsedSlides = pptxResult.slides;
            detectedFonts = pptxResult.fonts;
        } else if (fileExt === "pdf" || fileExt === "ai") {
            showProgress(fileExt === "ai" ? "Checking AI compatibility…" : "Parsing PDF…", 30);
            try {
                const checkCurves = document.getElementById("opt-curves") as HTMLInputElement;
                lastParsedAsCurves = checkCurves ? checkCurves.checked : false;
                parsedSlides = await parsePdf(fileBuffer, (msg) => { progressText.textContent = msg; }, undefined, lastParsedAsCurves);
            } catch (pdfErr: any) {
                if (fileExt === "ai" && pdfErr?.name !== "PasswordException" && !pdfErr?.message?.includes("password")) {
                    throw new Error("AI_NO_PDF");
                }
                throw pdfErr;
            }
        }

        showProgress("Done!", 100);
        setTimeout(() => hideProgress(), 500);
        showFileResult();
    } catch (err: any) {
        hideProgress();
        if (err?.message === "AI_NO_PDF") {
            showStatus("⛔ Вы забыли включить галочку «Create PDF Compatible File» при сохранении в Illustrator.", "error");
        } else if (err?.name === "PasswordException" || err?.message?.includes("password")) {
            needsPassword = "pdf";
            showPasswordSection();
            dropzone.style.display = "none";
            fileNameEl.textContent = file.name;
            fileSizeEl.textContent = formatSize(file.size);
            fileMetaEl.textContent = "🔒 encrypted";
            fileInfo.classList.add("visible");
        } else {
            showStatus(`Parse error: ${err instanceof Error ? err.message : String(err)}`, "error");
        }
    }
}

// ─── UI Helpers ───────────────────────────────────────────

function showFileResult() {
    const unitName = fileExt === "pdf" ? "pages" : "slides";
    fileNameEl.textContent = fileName;
    fileSizeEl.textContent = formatSize(fileBuffer?.byteLength || 0);
    fileMetaEl.textContent = `${parsedSlides.length} ${unitName}, ${parsedSlides.reduce((s, sl) => s + sl.elements.length, 0)} elements`;
    fileInfo.classList.add("visible");

    // Show font warning if fonts detected
    let fontWarning = document.getElementById("font-warning");
    if (detectedFonts.length > 0 && fileExt === "pptx") {
        if (!fontWarning) {
            fontWarning = document.createElement("div");
            fontWarning.id = "font-warning";
            fontWarning.style.cssText = "margin:8px 0;padding:8px 12px;background:rgba(255,180,0,0.12);border:1px solid rgba(255,180,0,0.3);border-radius:8px;font-size:12px;color:#b89122;line-height:1.5;";
            fileInfo.parentElement?.insertBefore(fontWarning, fileInfo.nextSibling);
        }
        fontWarning.innerHTML = `<strong>🔤 Fonts:</strong> ${detectedFonts.join(", ")}<br><span style="opacity:0.7">Install missing fonts in Penpot for accurate rendering</span>`;
        fontWarning.style.display = "block";
    } else if (fontWarning) {
        fontWarning.style.display = "none";
    }

    const rowCurves = document.getElementById("row-opt-curves");
    if (rowCurves) {
        rowCurves.style.display = (fileExt === "pdf" || fileExt === "ai") ? "flex" : "none";
    }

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
        item.dataset.slideIndex = String(slide.index);
        item.innerHTML = `
            <input type="checkbox" class="slide-check" data-idx="${slide.index}" checked />
            <span class="slide-num">${slide.index + 1}</span>
            <span class="slide-info">${slide.width}×${slide.height}</span>
            <span class="slide-elements">${slide.elements.length} el.</span>
        `;
        // Click row to toggle checkbox
        item.addEventListener("click", (e) => {
            if ((e.target as HTMLElement).classList.contains("slide-check")) return;
            const cb = item.querySelector(".slide-check") as HTMLInputElement;
            cb.checked = !cb.checked;
            item.classList.toggle("unchecked", !cb.checked);
            updateSelectedCount();
        });
        // Direct checkbox change
        item.querySelector(".slide-check")!.addEventListener("change", (e) => {
            item.classList.toggle("unchecked", !(e.target as HTMLInputElement).checked);
            updateSelectedCount();
        });
        slidesListEl.appendChild(item);
    }
    slidesPreview.classList.add("visible");

    // Select All / None
    document.getElementById("btn-select-all")?.addEventListener("click", () => {
        slidesListEl.querySelectorAll<HTMLInputElement>(".slide-check").forEach(cb => {
            cb.checked = true;
            cb.closest(".slide-item")?.classList.remove("unchecked");
        });
        updateSelectedCount();
    });
    document.getElementById("btn-select-none")?.addEventListener("click", () => {
        slidesListEl.querySelectorAll<HTMLInputElement>(".slide-check").forEach(cb => {
            cb.checked = false;
            cb.closest(".slide-item")?.classList.add("unchecked");
        });
        updateSelectedCount();
    });
    updateSelectedCount();
}

function getSelectedSlideIndices(): Set<number> {
    const indices = new Set<number>();
    slidesListEl.querySelectorAll<HTMLInputElement>(".slide-check:checked").forEach(cb => {
        indices.add(parseInt(cb.dataset.idx!, 10));
    });
    return indices;
}

function updateSelectedCount() {
    const selected = getSelectedSlideIndices();
    const totalEls = parsedSlides
        .filter(s => selected.has(s.index))
        .reduce((sum, s) => sum + s.elements.length, 0);
    btnImport.disabled = selected.size === 0;
    btnImport.textContent = selected.size === parsedSlides.length
        ? `⬆ Import to Penpot`
        : `⬆ Import ${selected.size}/${parsedSlides.length} slides`;
}

function clearFile() {
    parsedSlides = [];
    detectedFonts = [];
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

// ─── Import (sequential per-slide) ────────────────────────

let importQueue: { slides: any[]; options: any; current: number; totalElements: number } | null = null;

function setImporting(active: boolean) {
    btnImport.style.display = active ? "none" : "";
    btnCancel.style.display = active ? "" : "none";
    btnImport.disabled = active;
}

btnImport.addEventListener("click", async () => {
    if (parsedSlides.length === 0) return;

    const checkCurves = document.getElementById("opt-curves") as HTMLInputElement;
    const textAsCurves = checkCurves ? checkCurves.checked : false;

    // Check if the user toggled the curves option, we need to re-parse.
    if ((fileExt === "pdf" || fileExt === "ai") && textAsCurves !== lastParsedAsCurves) {
        setImporting(true);
        showStatus("Re-parsing PDF logic...", "info");
        showProgress("Switching text mode…", 10);
        try {
            parsedSlides = await parsePdf(
                fileBuffer!, 
                (msg) => { progressText.textContent = msg; }, 
                needsPassword === "pdf" ? passwordInput.value : undefined, 
                textAsCurves
            );
            lastParsedAsCurves = textAsCurves;
            showProgress("Done!", 100);
            setTimeout(() => hideProgress(), 500);
            renderSlidesPreview(); // update slide preview elements
        } catch (err: any) {
            showStatus(`Error re-parsing: ${err.message || String(err)}`, "error");
            setImporting(false);
            hideProgress();
            return;
        }
    }

    const selected = getSelectedSlideIndices();
    const slidesToImport = parsedSlides.filter(s => selected.has(s.index));
    if (slidesToImport.length === 0) {
        setImporting(false);
        return;
    }

    const options: ImportOptions = {
        layout: selectLayout.value as ImportOptions["layout"],
        slideSpacing: parseInt(inputSpacing.value, 10) || 100,
        scale: parseFloat(inputScale.value) || 1.0,
        createFrames: checkFrames.checked,
        textAsCurves,
        boardSize: selectBoardSize ? selectBoardSize.value : "original"
    };

    // Start sequential import — first capture viewport origin
    importQueue = { slides: slidesToImport, options, current: 0, totalElements: 0 };
    setImporting(true);
    showProgress("Preparing…", 0);

    // Tell plugin to lock viewport origin, it will reply with importReady
    const firstSlide = slidesToImport[0];
    parent.postMessage({
        kind: "startImport",
        slideWidth: firstSlide?.width || 960,
        slideHeight: firstSlide?.height || 540,
        scale: options.scale,
    }, "*");
});

btnCancel.addEventListener("click", () => {
    if (!importQueue) return;
    const done = importQueue.current;
    const total = importQueue.slides.length;
    const els = importQueue.totalElements;
    importQueue = null;
    setImporting(false);
    hideProgress();
    updateSelectedCount();
    showStatus(`⚠ Cancelled. Imported ${done}/${total} slides (${els} elements)`, "info");
});

function sendNextSlide() {
    if (!importQueue) return;
    const { slides, options, current } = importQueue;

    if (current >= slides.length) {
        // Done!
        showProgress("Done!", 100);
        showStatus(`✓ Imported ${slides.length} slides, ${importQueue.totalElements} elements`, "success");
        setTimeout(() => hideProgress(), 1000);
        setImporting(false);
        updateSelectedCount();
        importQueue = null;
        return;
    }

    const pct = Math.round((current / slides.length) * 100);
    showProgress(`Importing slide ${current + 1}/${slides.length}…`, pct);
    showStatus(`Importing slide ${current + 1}/${slides.length}…`, "info");

    // Send slide data as-is — dataUrl strings (plain text) survive
    // Penpot's message relay without serialization issues
    parent.postMessage({
        kind: "importSlide",
        slide: slides[current],
        slideNum: current + 1,
        totalSlides: slides.length,
        offsetIndex: current,
        options,
    }, "*");
}

// Handle slideImported response from plugin — triggers next slide
function handleSlideImported(msg: { slideNum: number; totalSlides: number; elementCount: number; success: boolean; error?: string }) {
    if (!importQueue) return; // cancelled

    if (msg.success) {
        importQueue.totalElements += msg.elementCount;
    } else {
        console.warn(`[Penpot IO] Slide ${msg.slideNum} failed: ${msg.error}`);
    }

    importQueue.current++;
    // Delay 200ms to let Penpot flush/render
    setTimeout(() => sendNextSlide(), 200);
}

// ─── Export ───────────────────────────────────────────────

btnExport?.addEventListener("click", () => {
    showStatus("Reading boards from Penpot…", "info");
    btnExport.disabled = true;
    parent.postMessage({ kind: "export" }, "*");
});

async function handleExportData(msg: { slides: SlideData[]; fileName: string }) {
    if (!msg.slides || msg.slides.length === 0) {
        showStatus("No boards selected. Select boards to export.", "error");
        if (btnExport) btnExport.disabled = false;
        return;
    }

    try {
        showProgress("Generating PPTX…", 30);
        await exportToPptx(msg.slides, msg.fileName, (text) => {
            progressText.textContent = text;
        });
        showProgress("Done!", 100);
        setTimeout(() => hideProgress(), 500);
        showStatus(`✓ Exported ${msg.slides.length} slides to ${msg.fileName}`, "success");
    } catch (err: any) {
        hideProgress();
        showStatus(`Export error: ${err.message || err}`, "error");
    } finally {
        if (btnExport) btnExport.disabled = false;
    }
}

// ─── Scale slider ─────────────────────────────────────────

inputScale.addEventListener("input", () => {
    scaleVal.textContent = `${Math.round(parseFloat(inputScale.value) * 100)}%`;
});

// ─── Frames toggle ────────────────────────────────────────

const updateBoardSizeState = () => {
    selectBoardSize.disabled = !checkFrames.checked;
};
checkFrames.addEventListener("change", updateBoardSizeState);
updateBoardSizeState();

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
    if (!text) { statusEl.classList.remove("visible"); return; }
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
