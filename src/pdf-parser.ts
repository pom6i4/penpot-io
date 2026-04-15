/**
 * pdf-parser.ts — Client-side PDF parser using pdf.js.
 *
 * Renders each page to a canvas and extracts text with positions.
 * Each PDF page becomes a SlideData with image + text elements.
 */

import * as pdfjsLib from "pdfjs-dist";
// WORKAROUND: Vite ?url import ensures the worker file is bundled as a static
// asset with a hashed path, preventing path resolution issues in production
// when base is './'. This is the recommended pattern for pdfjs-dist 5.x + Vite.
// See: https://vitejs.dev/guide/assets#importing-asset-as-url
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { SlideData, SlideElement, TextElement, ImageElement } from "./types";
import C2S from "canvas2svg";

// Set up pdf.js worker using Vite-resolved static asset URL
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;


/** Main parser: ArrayBuffer → SlideData[] */
export async function parsePdf(
    buffer: ArrayBuffer,
    onProgress?: (msg: string) => void,
    password?: string,
    textAsCurves?: boolean,
): Promise<SlideData[]> {
    const log = onProgress || (() => {});

    log("Loading PDF…");
    // IMPORTANT: pdf.js transfers the ArrayBuffer to its Web Worker, which detaches
    // the original reference. We pass a *copy* so the caller (main.ts) can safely
    // re-parse the same fileBuffer when the user toggles options (e.g. textAsCurves).
    const docParams: any = {
        data: buffer.slice(0),
        disableFontFace: textAsCurves === true
    };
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

        // ─── Extract Editable Text (Raster mode) or Vector Curves (Experimental) ────────────

        if (!textAsCurves) {
            // ─── Raster Mode ────────────────────
            // Cap scale at 2 to control memory; reduce for very large pages
            const RASTER_SCALE = Math.min(2, 4096 / Math.max(pageW, pageH, 1));
            const renderViewport = page.getViewport({ scale: RASTER_SCALE });
            const canvas = document.createElement("canvas");
            canvas.width = renderViewport.width;
            canvas.height = renderViewport.height;
            const ctx = canvas.getContext("2d")!;

            await page.render({
                canvasContext: ctx,
                canvas: canvas,
                viewport: renderViewport,
            }).promise;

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

            try {
                const textContent = await page.getTextContent();
                let textIdx = 0;

                for (const item of textContent.items) {
                    if (!("str" in item) || !item.str.trim()) continue;
                    textIdx++;

                    const str = item.str;
                    const tx = item.transform;
                    const fontSize = Math.round(Math.abs(tx[3]) || 12);
                    const x = Math.round(tx[4]);
                    const y = Math.round(pageH - tx[5] - fontSize);
                    const w = Math.round(item.width || str.length * fontSize * 0.6);
                    const h = Math.round(fontSize * 1.4);

                    if (w < 2 || h < 2) continue;

                    // Extract native text color from pdf.js TextItem.color [R, G, B] (0-255)
                    const colorArr = (item as any).color as [number, number, number] | undefined;
                    const color = colorArr
                        ? `#${colorArr[0].toString(16).padStart(2, "0")}${colorArr[1].toString(16).padStart(2, "0")}${colorArr[2].toString(16).padStart(2, "0")}`
                        : "#000000";

                    let fontFamily: string | undefined = undefined;
                    try {
                        const fontObj = await new Promise<any>(resolve => {
                            try {
                                if (page.commonObjs.has(item.fontName)) page.commonObjs.get(item.fontName, resolve);
                                else resolve(null);
                            } catch (_) { resolve(null); }
                        });
                        if (fontObj) {
                            let rawName = fontObj.name || fontObj.fallbackName || fontObj.loadedName;
                            if (rawName && typeof rawName === "string") {
                                if (rawName.includes('+')) rawName = rawName.split('+')[1];
                                fontFamily = rawName.replace(/MT$/, ' MT').replace(/PSMT$/, ' MT').replace(/-(Bold|Italic|Regular|Oblique)/ig, '');
                            }
                        }
                    } catch (_) {}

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
                        fontFamily,
                        color,
                        align: "left",
                    } as TextElement);
                }
            } catch (err) {
                console.warn(`[penpot-io] Editable text extraction failed for page ${i}:`, err);
            }
            
            canvas.width = 0;
            canvas.height = 0;
        } else {
            // ─── Experimental Vector Curves Mode ────────────────────
            // Uses canvas2svg to capture drawing calls as SVG paths
            const VECTOR_SCALE = Math.min(2, 4096 / Math.max(pageW, pageH, 1));
            const renderViewport = page.getViewport({ scale: VECTOR_SCALE });
            const ctx = new C2S(renderViewport.width, renderViewport.height);

            // WORKAROUND: canvas2svg v1.x doesn't implement the full CanvasRenderingContext2D
            // interface that pdf.js expects. We attach a synthetic canvas descriptor so pdf.js
            // doesn't throw when accessing ctx.canvas. No native API exists for this in C2S v1.
            // Track: https://github.com/gliffy/canvas2svg/issues — Remove if C2S adds full typings.
            (ctx as any).canvas = { width: renderViewport.width, height: renderViewport.height };

            try {
                // Map internal font codes (g_d0_f1) to actual font names to enforce correctly in C2S paths
                const fontMap = new Map<string, string>();
                try {
                    const textContent = await page.getTextContent();
                    for (const item of textContent.items) {
                        if (item.fontName && !fontMap.has(item.fontName)) {
                            const fontObj = await new Promise<any>(resolve => {
                                try {
                                    if (page.commonObjs.has(item.fontName)) page.commonObjs.get(item.fontName, resolve);
                                    else resolve(null);
                                } catch (_) { resolve(null); }
                            });
                            if (fontObj) {
                                let rawName = fontObj.name || fontObj.fallbackName || fontObj.loadedName;
                                if (rawName && typeof rawName === "string") {
                                    if (rawName.includes('+')) rawName = rawName.split('+')[1];
                                    rawName = rawName.replace(/MT$/, ' MT').replace(/PSMT$/, ' MT').replace(/-(Bold|Italic|Regular|Oblique)/ig, '');
                                    fontMap.set(item.fontName, rawName);
                                }
                            }
                        }
                    }
                } catch (_) {}

                await page.render({
                    // WORKAROUND: same C2S interface mismatch — cast to any required
                    canvasContext: ctx as any,
                    canvas: (ctx as any).canvas,
                    viewport: renderViewport,
                }).promise;

                let svgString = ctx.getSerializedSvg(true);

                if (fontMap.size > 0) {
                    svgString = svgString.replace(/font-family="([^"]+)"/g, (match, p1) => {
                        const key = p1.split(',')[0].trim().replace(/['"]/g, '');
                        if (fontMap.has(key)) {
                            return `font-family="${fontMap.get(key)}"`;
                        }
                        return match;
                    });
                }

                elements.push({
                    type: "shape",
                    name: `Page ${i} Vector Curves`,
                    x: 0,
                    y: 0,
                    width: pageW,
                    height: pageH,
                    svg: svgString,
                } as any);
            } catch (err) {
                console.warn(`[penpot-io] Vector curves extraction failed for page ${i}:`, err);
            }
        }

        slides.push({
            index: i - 1,
            width: pageW,
            height: pageH,
            elements,
            background: "#FFFFFF",
        });
    }

    log(`Done: ${slides.length} pages, ${slides.reduce((s, sl) => s + sl.elements.length, 0)} elements`);
    return slides;
}
