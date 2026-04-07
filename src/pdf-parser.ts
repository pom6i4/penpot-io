/**
 * pdf-parser.ts — Client-side PDF parser using pdf.js.
 *
 * Renders each page to a canvas and extracts text with positions.
 * Each PDF page becomes a SlideData with image + text elements.
 */

import * as pdfjsLib from "pdfjs-dist";
import type { SlideData, SlideElement, TextElement, ImageElement } from "./types";

// Set up pdf.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
).toString();

/** Scale factor for rendering PDF pages to canvas */
const RENDER_SCALE = 2; // 2x for crisp images

/** Main parser: ArrayBuffer → SlideData[] */
export async function parsePdf(
    buffer: ArrayBuffer,
    onProgress?: (msg: string) => void,
    password?: string,
): Promise<SlideData[]> {
    const log = onProgress || (() => {});

    log("Loading PDF…");
    const docParams: any = { data: buffer };
    if (password) docParams.password = password;

    const pdf = await pdfjsLib.getDocument(docParams).promise;
    const numPages = pdf.numPages;

    log(`Found ${numPages} pages`);

    const slides: SlideData[] = [];

    for (let i = 1; i <= numPages; i++) {
        log(`Rendering page ${i}/${numPages}…`);
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 1 });

        // Page dimensions in CSS px
        const pageW = Math.round(viewport.width);
        const pageH = Math.round(viewport.height);

        const elements: SlideElement[] = [];

        // ─── Render page to canvas → image ────────────────────

        const renderViewport = page.getViewport({ scale: RENDER_SCALE });
        const canvas = document.createElement("canvas");
        canvas.width = renderViewport.width;
        canvas.height = renderViewport.height;
        const ctx = canvas.getContext("2d")!;

        await page.render({
            canvasContext: ctx,
            viewport: renderViewport,
        }).promise;

        // Convert canvas to data URL
        const dataUrl = canvas.toDataURL("image/png");

        elements.push({
            type: "image",
            name: `Page ${i} render`,
            x: 0,
            y: 0,
            width: pageW,
            height: pageH,
            dataUrl,
            mimeType: "image/png",
        } as ImageElement);

        // ─── Extract text content with positions ──────────────

        try {
            const textContent = await page.getTextContent();
            let textIdx = 0;

            for (const item of textContent.items) {
                // Skip items without str property (markers, etc.)
                if (!("str" in item) || !item.str.trim()) continue;
                textIdx++;

                const str = item.str;
                const tx = item.transform;
                // transform is [scaleX, skewX, skewY, scaleY, offsetX, offsetY]
                const fontSize = Math.round(Math.abs(tx[3]) || 12);

                // PDF coordinate system: origin bottom-left, Y goes up
                // Convert to top-left origin
                const x = Math.round(tx[4]);
                const y = Math.round(pageH - tx[5] - fontSize);
                const w = Math.round(item.width || str.length * fontSize * 0.6);
                const h = Math.round(fontSize * 1.4);

                // Skip if too small or out of bounds
                if (w < 2 || h < 2) continue;

                elements.push({
                    type: "text",
                    name: `Text ${textIdx}`,
                    x,
                    y,
                    width: w,
                    height: h,
                    text: str,
                    fontSize,
                    fontWeight: "400",
                    color: "#000000",
                    align: "left",
                } as TextElement);
            }
        } catch (_) {
            // Text extraction can fail on some PDFs — OK, we still have the rendered image
            console.warn(`[penpot-io] Text extraction failed for page ${i}`);
        }

        slides.push({
            index: i - 1,
            width: pageW,
            height: pageH,
            elements,
            background: "#FFFFFF",
        });

        // Clean up
        canvas.width = 0;
        canvas.height = 0;
    }

    log(`Done: ${slides.length} pages, ${slides.reduce((s, sl) => s + sl.elements.length, 0)} elements`);
    return slides;
}
