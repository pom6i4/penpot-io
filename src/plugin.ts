/**
 * plugin.ts — Penpot sandbox executor for penpot-io.
 *
 * Runs inside Penpot's SES sandbox. Receives parsed slide data from the UI,
 * calls Penpot API to create native shapes on the canvas.
 */

import type { PluginMessage, SlideData, SlideElement } from "./types";

// Open the plugin UI panel
const pluginBase = "/plugins/io/";
penpot.ui.open("Penpot IO", `${pluginBase}index.html?theme=${penpot.theme}`, {
    width: 380,
    height: 600,
});

// Sync theme when Penpot switches light/dark
penpot.on("themechange", (newTheme: string) => {
    penpot.ui.sendMessage({ kind: "themechange", theme: newTheme });
});

// ─── Listen for messages from the UI ──────────────────────

penpot.ui.onMessage<PluginMessage>((message) => {
    if (message.kind === "import") {
        let undoBlockId: symbol | undefined;
        try {
            undoBlockId = penpot.history.undoBlockBegin();
        } catch (_) { }

        try {
            const { slides, options } = message;
            const totalElements = importSlides(slides, options);

            penpot.ui.sendMessage({
                kind: "result",
                success: true,
                slideCount: slides.length,
                elementCount: totalElements,
            });
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error("[penpot-io] Import error:", msg);
            penpot.ui.sendMessage({
                kind: "result",
                success: false,
                slideCount: 0,
                elementCount: 0,
                error: msg,
            });
        } finally {
            if (undoBlockId) {
                try { penpot.history.undoBlockFinish(undoBlockId); } catch (_) { }
            }
        }
    }
});

/**
 * Import slides onto the Penpot canvas.
 * Returns total element count.
 */
function importSlides(
    slides: SlideData[],
    options: { slideSpacing: number; layout: string; createFrames: boolean; scale: number }
): number {
    const page = penpot.currentPage;
    if (!page) return 0;

    // Find starting position — center of viewport
    let startX = 0;
    let startY = 0;
    try {
        const vc = penpot.viewport.center;
        startX = vc.x - (slides[0]?.width || 960) * options.scale / 2;
        startY = vc.y - (slides[0]?.height || 540) * options.scale / 2;
    } catch (_) { }

    let totalElements = 0;

    for (let i = 0; i < slides.length; i++) {
        const slide = slides[i];
        const s = options.scale;

        // Calculate slide offset based on layout
        let slideX = startX;
        let slideY = startY;

        if (options.layout === "horizontal") {
            slideX += i * (slide.width * s + options.slideSpacing);
        } else if (options.layout === "vertical") {
            slideY += i * (slide.height * s + options.slideSpacing);
        } else {
            // grid — 3 columns
            const col = i % 3;
            const row = Math.floor(i / 3);
            slideX += col * (slide.width * s + options.slideSpacing);
            slideY += row * (slide.height * s + options.slideSpacing);
        }

        const slideShapes: any[] = [];

        // Background frame/rect
        if (options.createFrames) {
            try {
                const bg = penpot.createRectangle();
                if (bg) {
                    bg.name = `Slide ${i + 1} Background`;
                    bg.x = slideX;
                    bg.y = slideY;
                    bg.resize(slide.width * s, slide.height * s);
                    bg.fills = [{
                        fillColor: slide.background || "#FFFFFF",
                        fillOpacity: 1,
                    }];
                    slideShapes.push(bg);
                    totalElements++;
                }
            } catch (_) { }
        }

        // Create elements
        for (const el of slide.elements) {
            try {
                const shape = createElement(el, slideX, slideY, s);
                if (shape) {
                    slideShapes.push(shape);
                    totalElements++;
                }
            } catch (err) {
                console.warn(`[penpot-io] Element failed:`, el.name, err);
            }
        }

        // Group all shapes into a slide group
        if (slideShapes.length > 0) {
            try {
                const group = penpot.group(slideShapes);
                if (group) {
                    group.name = `Slide ${i + 1}`;
                }
            } catch (_) {
                // Grouping may fail — shapes still exist on canvas
            }
        }
    }

    // Center viewport on the first slide
    if (slides.length > 0) {
        try {
            const s = options.scale;
            penpot.viewport.center = {
                x: startX + slides[0].width * s / 2,
                y: startY + slides[0].height * s / 2,
            };
        } catch (_) { }
    }

    console.log(`[penpot-io] Imported ${slides.length} slides, ${totalElements} elements`);
    return totalElements;
}

/**
 * Create a single Penpot shape from a slide element.
 */
function createElement(el: SlideElement, offsetX: number, offsetY: number, scale: number): any {
    const x = offsetX + el.x * scale;
    const y = offsetY + el.y * scale;
    const w = el.width * scale;
    const h = el.height * scale;

    switch (el.type) {
        case "rect": {
            const rect = penpot.createRectangle();
            if (!rect) return null;
            rect.name = el.name;
            rect.x = x;
            rect.y = y;
            rect.resize(Math.max(w, 1), Math.max(h, 1));
            rect.fills = [{ fillColor: el.fill, fillOpacity: 1 }];
            if (el.cornerRadius) rect.borderRadius = el.cornerRadius * scale;
            if (el.rotation) rect.rotation = el.rotation;
            if (el.stroke && el.strokeWidth) {
                try {
                    rect.strokes = [{
                        strokeColor: el.stroke,
                        strokeOpacity: 1,
                        strokeWidth: el.strokeWidth * scale,
                        strokeAlignment: "center" as any,
                    }];
                } catch (_) { }
            }
            return rect;
        }

        case "text": {
            if (!el.text.trim()) return null;
            const text = penpot.createText(el.text);
            if (!text) return null;
            text.name = el.name;
            text.x = x;
            text.y = y;
            text.growType = "fixed";
            text.resize(Math.max(w, 10), Math.max(h, 10));

            try {
                const range = text.getRange(0, el.text.length);
                if (range) {
                    (range as any).fontSize = Math.round(el.fontSize * scale);
                    (range as any).fontWeight = el.fontWeight;
                    range.fills = [{ fillColor: el.color, fillOpacity: 1 }];
                    if (el.align) {
                        try { (range as any).textAlign = el.align; } catch (_) { }
                    }
                }
            } catch (_) {
                try { text.fills = [{ fillColor: el.color, fillOpacity: 1 }]; } catch (__) { }
            }

            if (el.rotation) text.rotation = el.rotation;
            return text;
        }

        case "image": {
            // Create image via SVG embedding (Penpot API supports createShapeFromSvg)
            try {
                const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w)}" height="${Math.round(h)}">
                    <image href="${el.dataUrl}" width="${Math.round(w)}" height="${Math.round(h)}" />
                </svg>`;
                const shape = penpot.createShapeFromSvg(svgStr);
                if (shape) {
                    shape.name = el.name;
                    shape.x = x;
                    shape.y = y;
                    if (el.rotation) shape.rotation = el.rotation;
                    return shape;
                }
            } catch (err) {
                console.warn("[penpot-io] Image SVG embed failed:", err);
            }

            // Fallback: placeholder rect
            const placeholder = penpot.createRectangle();
            if (!placeholder) return null;
            placeholder.name = `[IMG] ${el.name}`;
            placeholder.x = x;
            placeholder.y = y;
            placeholder.resize(Math.max(w, 1), Math.max(h, 1));
            placeholder.fills = [{ fillColor: "#E0E0E0", fillOpacity: 1 }];
            return placeholder;
        }

        case "shape": {
            try {
                const shape = penpot.createShapeFromSvg(el.svg);
                if (shape) {
                    shape.name = el.name;
                    shape.x = x;
                    shape.y = y;
                    if (el.rotation) shape.rotation = el.rotation;
                    return shape;
                }
            } catch (_) { }
            return null;
        }

        case "line": {
            // Lines via SVG
            try {
                const lx2 = el.x2 * scale;
                const ly2 = el.y2 * scale;
                const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(Math.abs(lx2 - el.x * scale) + 10)}" height="${Math.round(Math.abs(ly2 - el.y * scale) + 10)}">
                    <line x1="0" y1="0" x2="${Math.round(lx2 - el.x * scale)}" y2="${Math.round(ly2 - el.y * scale)}" stroke="${el.stroke}" stroke-width="${el.strokeWidth * scale}" />
                </svg>`;
                const shape = penpot.createShapeFromSvg(svgStr);
                if (shape) {
                    shape.name = el.name;
                    shape.x = x;
                    shape.y = y;
                    return shape;
                }
            } catch (_) { }
            return null;
        }

        default:
            return null;
    }
}
