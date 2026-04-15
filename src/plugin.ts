/**
 * plugin.ts — Penpot sandbox executor for penpot-io.
 *
 * Runs inside Penpot's SES sandbox. Receives parsed slide data from the UI,
 * calls Penpot API to create native shapes on the canvas.
 * Also handles export: reads selected boards and sends data back to UI.
 */

import type { PluginMessage, SlideData, SlideElement, GradientFill } from "./types";

// Open the plugin UI panel
const pluginBase = "/plugins/io/";
penpot.ui.open("Penpot IO", `${pluginBase}index.html?theme=${penpot.theme}`, {
    width: 380,
    height: 640,
});

// Sync theme
penpot.on("themechange", (newTheme: string) => {
    penpot.ui.sendMessage({ kind: "themechange", theme: newTheme });
});

// ─── Listen for messages from the UI ──────────────────────

let importOrigin: { x: number; y: number } | null = null;

penpot.ui.onMessage<PluginMessage>((message) => {
    if (message.kind === "startImport") {
        // Capture viewport center ONCE before any slides
        const { slideWidth, slideHeight, scale } = message as any;
        const s = scale || 1;
        try {
            const vc = penpot.viewport.center;
            importOrigin = {
                x: vc.x - (slideWidth || 960) * s / 2,
                y: vc.y - (slideHeight || 540) * s / 2,
            };
        } catch (_) {
            importOrigin = { x: 0, y: 0 };
        }
        penpot.ui.sendMessage({ kind: "importReady" });
    }

    if (message.kind === "importSlide") {
        // Import a SINGLE slide — called repeatedly by UI one-at-a-time
        const { slide, slideNum, totalSlides, options, offsetIndex } = message as any;
        let undoBlockId: symbol | undefined;
        try { undoBlockId = penpot.history.undoBlockBegin() as unknown as symbol; } catch (_) { }

        (async () => {
            try {
                // Diagnostic: check if image dataUrls survived the message relay
                const imgEls = (slide.elements || []).filter((e: any) => e.type === "image");
                const withData = imgEls.filter((e: any) => e.dataUrl && e.dataUrl.length > 0);
                console.log(`[penpot-io] Received slide ${slideNum}: ${slide.elements?.length || 0} elements, ${imgEls.length} images, ${withData.length} with dataUrl`);
                if (imgEls.length > 0 && withData.length === 0) {
                    console.error("[penpot-io] BUG: Images have no dataUrl! PostMessage relay may strip large strings.");
                }
                
                const elementCount = await importSingleSlide(slide, offsetIndex ?? slideNum - 1, options);
                penpot.ui.sendMessage({
                    kind: "slideImported",
                    slideNum,
                    totalSlides,
                    elementCount,
                    success: true,
                });
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                console.error(`[penpot-io] Slide ${slideNum} import error:`, msg);
                penpot.ui.sendMessage({
                    kind: "slideImported",
                    slideNum,
                    totalSlides,
                    elementCount: 0,
                    success: false,
                    error: msg,
                });
            } finally {
                if (undoBlockId) {
                    try { penpot.history.undoBlockFinish(undoBlockId); } catch (_) { }
                }
            }
        })();
    }

    if (message.kind === "export") {
        try {
            const slides = exportBoards();
            const fileName = penpot.currentFile?.name || "presentation";
            penpot.ui.sendMessage({
                kind: "exportData",
                slides,
                fileName: `${fileName}.pptx`,
            });
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error("[penpot-io] Export error:", msg);
            penpot.ui.sendMessage({
                kind: "result", success: false,
                slideCount: 0, elementCount: 0, error: msg,
            });
        }
    }
});

// ─── IMPORT ───────────────────────────────────────────────

async function importSingleSlide(
    slide: SlideData,
    positionIndex: number,
    options: { slideSpacing: number; layout: string; createFrames: boolean; scale: number; boardSize?: string }
): Promise<number> {
    const page = penpot.currentPage;
    if (!page) return 0;

    const s = options.scale;
    let boardWidth = (slide.width || 960) * s;
    let boardHeight = (slide.height || 540) * s;
    let offsetX = 0;
    let offsetY = 0;

    if (options.boardSize && options.boardSize !== "original") {
        const parts = options.boardSize.split("x");
        if (parts.length === 2) {
            const bw = parseInt(parts[0], 10);
            const bh = parseInt(parts[1], 10);
            if (!isNaN(bw) && !isNaN(bh)) {
                boardWidth = bw;
                boardHeight = bh;
                offsetX = (boardWidth - (slide.width || 960) * s) / 2;
                offsetY = (boardHeight - (slide.height || 540) * s) / 2;
            }
        }
    }

    // Use stored origin (fixed from startImport), fallback to viewport
    let startX = 0, startY = 0;
    if (importOrigin) {
        startX = importOrigin.x;
        startY = importOrigin.y;
    } else {
        try {
            const vc = penpot.viewport.center;
            startX = vc.x - boardWidth / 2;
            startY = vc.y - boardHeight / 2;
        } catch (_) { }
    }

    let slideX = startX, slideY = startY;
    if (options.layout === "horizontal") {
        slideX += positionIndex * (boardWidth + options.slideSpacing);
    } else if (options.layout === "vertical") {
        slideY += positionIndex * (boardHeight + options.slideSpacing);
    } else {
        const col = positionIndex % 3;
        const row = Math.floor(positionIndex / 3);
        slideX += col * (boardWidth + options.slideSpacing);
        slideY += row * (boardHeight + options.slideSpacing);
    }

    console.log(`[penpot-io] Slide ${positionIndex + 1}: elements=${slide.elements.length}, images=${slide.elements.filter((e: any) => e.type === "image").length}`);

    // 1. Create background rectangle if slide has background
    const slideShapes: any[] = [];
    let totalElements = 0;

    const hasBg = slide.background || slide.backgroundGradient || slide.backgroundImage;
    if (hasBg) {
        try {
            if (slide.backgroundImage) {
                // Image background — upload and create image fill rect
                const bgRect = penpot.createRectangle();
                if (bgRect) {
                    bgRect.name = "Background";
                    bgRect.x = slideX + offsetX;
                    bgRect.y = slideY + offsetY;
                    bgRect.resize((slide.width || 960) * s, (slide.height || 540) * s);
                    // Upload image and use as fill
                    try {
                        const imgData = await penpot.uploadMediaUrl("bg", slide.backgroundImage);
                        if (imgData) {
                            bgRect.fills = [{
                                fillOpacity: 1,
                                fillImage: imgData,
                            } as any];
                        }
                    } catch (_) {
                        bgRect.fills = [{ fillColor: "#1a1a1a", fillOpacity: 1 }];
                    }
                    slideShapes.push(bgRect);
                    totalElements++;
                }
            } else {
                const bgRect = penpot.createRectangle();
                if (bgRect) {
                    bgRect.name = "Background";
                    bgRect.x = slideX + offsetX;
                    bgRect.y = slideY + offsetY;
                    bgRect.resize((slide.width || 960) * s, (slide.height || 540) * s);

                    if (slide.backgroundGradient) {
                        const g = slide.backgroundGradient;
                        bgRect.fills = [{
                            fillOpacity: 1,
                            fillColorGradient: {
                                type: g.type === "radial" ? "radial" : "linear",
                                startX: 0, startY: 0,
                                endX: g.type === "radial" ? 0.5 : 1,
                                endY: g.type === "radial" ? 0.5 : 1,
                                width: 1,
                                stops: g.stops.map((st: any) => ({
                                    color: st.color,
                                    offset: st.position / 100,
                                    opacity: st.opacity ?? 1,
                                })),
                            },
                        } as any];
                    } else if (slide.background) {
                        bgRect.fills = [{ fillColor: slide.background, fillOpacity: 1 }];
                    }
                    slideShapes.push(bgRect);
                    totalElements++;
                }
            }
        } catch (err) {
            console.warn(`[penpot-io] Background creation failed:`, err);
        }
    }

    // 2. Create all PPTX elements at absolute coordinates using offset
    for (const el of slide.elements) {
        try {
            const created = await createElement(el, slideX + offsetX, slideY + offsetY, s);
            if (created) {
                const shapes = Array.isArray(created) ? created : [created];
                for (const shape of shapes) {
                    slideShapes.push(shape);
                    totalElements++;
                }
            }
        } catch (err) {
            console.warn(`[penpot-io] Element failed:`, el.name, err);
        }
    }

    // 3. Group or Board all slide elements together
    if (slideShapes.length > 0) {
        if (options.createFrames) {
            try {
                const board = penpot.createBoard();
                if (board) {
                    board.name = `Slide ${positionIndex + 1}`;
                    board.x = slideX;
                    board.y = slideY;
                    board.resize(boardWidth, boardHeight);
                    board.clipContent = true;
                    // Append elements to board
                    for (const shape of slideShapes) {
                        board.appendChild(shape);
                    }
                }
            } catch (err) {
                console.warn(`[penpot-io] Board creation failed for slide ${positionIndex + 1}:`, err);
            }
        } else {
            try {
                const slideGroup = penpot.group(slideShapes);
                if (slideGroup) {
                    slideGroup.name = `Slide ${positionIndex + 1}`;
                }
            } catch (err) {
                console.warn(`[penpot-io] Group failed for slide ${positionIndex + 1}:`, err);
            }
        }
    }

    console.log(`[penpot-io] Slide ${positionIndex + 1}: ${totalElements} elements`);
    return totalElements;
}

// ─── Create element ───────────────────────────────────────

function buildFills(el: { fill?: string; gradient?: GradientFill; opacity?: number }): any[] {
    if (el.gradient) {
        const g = el.gradient;
        return [{
            fillOpacity: el.opacity ?? 1,
            fillColorGradient: {
                type: g.type === "radial" ? "radial" : "linear",
                startX: 0, startY: 0,
                endX: g.type === "radial" ? 0.5 : 1,
                endY: g.type === "radial" ? 0.5 : 1,
                width: 1,
                stops: g.stops.map((st: any) => ({
                    color: st.color,
                    offset: st.position / 100,
                    opacity: st.opacity ?? 1,
                })),
            },
        }];
    }
    if (el.fill) {
        return [{
            fillColor: el.fill,
            fillOpacity: el.opacity ?? 1,
        }];
    }
    return [];
}

async function createElement(el: SlideElement, offsetX: number, offsetY: number, scale: number): Promise<any> {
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

            const fills = buildFills(el);
            if (fills.length > 0) rect.fills = fills as any;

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

            if (el.opacity !== undefined && el.opacity < 1) {
                try { (rect as any).opacity = el.opacity; } catch (_) { }
            }

            return rect;
        }

        case "ellipse": {
            const ellipse = penpot.createEllipse();
            if (!ellipse) return null;
            ellipse.name = el.name;
            ellipse.x = x;
            ellipse.y = y;
            ellipse.resize(Math.max(w, 1), Math.max(h, 1));

            const fills = buildFills(el);
            if (fills.length > 0) ellipse.fills = fills as any;

            if (el.rotation) ellipse.rotation = el.rotation;

            if (el.stroke && el.strokeWidth) {
                try {
                    ellipse.strokes = [{
                        strokeColor: el.stroke,
                        strokeOpacity: 1,
                        strokeWidth: el.strokeWidth * scale,
                        strokeAlignment: "center" as any,
                    }];
                } catch (_) { }
            }

            return ellipse;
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
                    if (el.fontFamily) {
                        try { (range as any).fontFamily = el.fontFamily; } catch (_) { }
                    }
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
            try {
                if (!el.dataUrl) throw new Error("No image data URL");

                const imgName = el.name || "Image";
                console.log(`[penpot-io] Image "${imgName}": len=${el.dataUrl.length}`);

                // Extract base64 and mime from data URL
                const base64Match = el.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
                if (!base64Match) throw new Error("Invalid data URL format");
                
                const mimeType = base64Match[1];
                const base64Data = base64Match[2];

                // Decode base64 to Uint8Array WITHOUT atob (SES-safe)
                const lookup = new Uint8Array(256);
                const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
                for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;

                const len = base64Data.length;
                let padding = 0;
                if (base64Data[len - 1] === "=") padding++;
                if (base64Data[len - 2] === "=") padding++;
                const byteLen = (len * 3 / 4) - padding;
                const bytes = new Uint8Array(byteLen);

                let p = 0;
                for (let i = 0; i < len; i += 4) {
                    const a = lookup[base64Data.charCodeAt(i)];
                    const b = lookup[base64Data.charCodeAt(i + 1)];
                    const c = lookup[base64Data.charCodeAt(i + 2)];
                    const d = lookup[base64Data.charCodeAt(i + 3)];
                    bytes[p++] = (a << 2) | (b >> 4);
                    if (p < byteLen) bytes[p++] = ((b & 15) << 4) | (c >> 2);
                    if (p < byteLen) bytes[p++] = ((c & 3) << 6) | d;
                }

                console.log(`[penpot-io] Image "${imgName}": decoded ${bytes.length} bytes, mime=${mimeType}`);

                const uploaded = await penpot.uploadMediaData(imgName, bytes, mimeType);
                console.log(`[penpot-io] Image "${imgName}": uploadMediaData OK, id=${uploaded?.id}`);

                const rect = penpot.createRectangle();
                if (!rect) return null;
                rect.name = imgName;
                rect.x = x;
                rect.y = y;
                rect.resize(Math.max(w, 1), Math.max(h, 1));
                rect.fills = [{
                    fillOpacity: 1,
                    fillImage: uploaded,
                }];
                if (el.rotation) rect.rotation = el.rotation;
                return rect;
            } catch (err) {
                console.warn("[penpot-io] Image failed:", el.name, err);
                const placeholder = penpot.createRectangle();
                if (!placeholder) return null;
                placeholder.name = `[IMG] ${el.name}`;
                placeholder.x = x;
                placeholder.y = y;
                placeholder.resize(Math.max(w, 1), Math.max(h, 1));
                placeholder.fills = [{ fillColor: "#E0E0E0", fillOpacity: 1 }];
                return placeholder;
            }
        }

        case "shape": {
            try {
                const shape = penpot.createShapeFromSvg(el.svg);
                if (shape) {
                    shape.name = el.name;
                    // createShapeFromSvg returns a shape (or group) with intrinsic top-left coordinates.
                    // To accurately place the SVG page context, we MUST preserve this intrinsic offset!
                    shape.x = x + (shape.x || 0);
                    shape.y = y + (shape.y || 0);
                    if (el.rotation) shape.rotation = el.rotation;

                    // Override Penpot's SVG-inferred fills/strokes
                    try {
                        if (el.noFill) {
                            // Transparent fill — must set to empty array
                            shape.fills = [] as any;
                        } else if (el.fill || el.gradient) {
                            const fills = buildFills(el);
                            if (fills.length > 0) shape.fills = fills as any;
                        }

                        if (el.stroke && el.strokeWidth) {
                            shape.strokes = [{
                                strokeColor: el.stroke,
                                strokeOpacity: 1,
                                strokeWidth: el.strokeWidth * scale,
                                strokeAlignment: "center" as any,
                            }] as any;
                        }

                        if (el.opacity !== undefined && el.opacity < 1) {
                            (shape as any).opacity = el.opacity;
                        }

                        // Apply glow as Penpot shadow (zero offset + blur)
                        if (el.glow) {
                            try {
                                (shape as any).shadows = [{
                                    style: "drop-shadow",
                                    offsetX: 0,
                                    offsetY: 0,
                                    blur: el.glow.radius,
                                    spread: el.glow.radius * 0.3,
                                    color: {
                                        color: el.glow.color,
                                        opacity: el.glow.opacity,
                                    },
                                }] as any;
                            } catch (_) { }
                        }
                    } catch (_) { }

                    // If shape is a group (createShapeFromSvg returns group for complex SVG),
                    // try to apply fills to children
                    try {
                        const children = (shape as any).children;
                        if (children && Array.isArray(children)) {
                            for (const child of children) {
                                try {
                                    if (el.noFill) {
                                        child.fills = [] as any;
                                    } else if (el.fill || el.gradient) {
                                        const fills = buildFills(el);
                                        if (fills.length > 0) child.fills = fills as any;
                                    }
                                    if (el.stroke && el.strokeWidth) {
                                        child.strokes = [{
                                            strokeColor: el.stroke,
                                            strokeOpacity: 1,
                                            strokeWidth: el.strokeWidth * scale,
                                            strokeAlignment: "center" as any,
                                        }] as any;
                                    }
                                } catch (_) { }
                            }
                        }
                    } catch (_) { }

                    return shape;
                }
            } catch (_) { }
            return null;
        }

        case "line": {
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

        case "group": {
            // Children already have slide-space coordinates from parser transform
            // Use original offset (slide position), not group position
            const children: any[] = [];
            for (const child of el.children) {
                const created = await createElement(child, offsetX, offsetY, scale);
                if (created) {
                    if (Array.isArray(created)) children.push(...created);
                    else children.push(created);
                }
            }
            if (children.length > 0) {
                try {
                    const group = penpot.group(children);
                    if (group) {
                        group.name = el.name;
                        return group;
                    }
                } catch (_) { }
            }
            return children.length > 0 ? children : null;
        }

        default:
            return null;
    }
}

// ─── EXPORT ───────────────────────────────────────────────

function exportBoards(): SlideData[] {
    const page = penpot.currentPage;
    if (!page) return [];

    // Get selected shapes, or all top-level shapes if none selected
    let shapes = penpot.selection;
    if (!shapes || shapes.length === 0) {
        // Use page children (boards)
        shapes = (page as any).children || [];
    }

    if (!shapes || shapes.length === 0) return [];

    const slides: SlideData[] = [];

    for (let i = 0; i < shapes.length; i++) {
        const shape = shapes[i];
        const elements: SlideElement[] = [];

        // Get shape bounds
        const sw = (shape as any).width || 960;
        const sh = (shape as any).height || 540;

        // Extract fill color as background
        let background = "#FFFFFF";
        try {
            const fills = (shape as any).fills;
            if (fills && fills.length > 0 && fills[0].fillColor) {
                background = fills[0].fillColor;
            }
        } catch (_) { }

        // If shape has children (board/group), extract them
        const children = (shape as any).children || [];
        for (const child of children) {
            try {
                const el = shapeToElement(child, (shape as any).x || 0, (shape as any).y || 0);
                if (el) elements.push(el);
            } catch (_) { }
        }

        // If no children, add the shape itself as an element
        if (elements.length === 0) {
            const el = shapeToElement(shape, 0, 0);
            if (el) elements.push(el);
        }

        slides.push({
            index: i,
            width: sw,
            height: sh,
            elements,
            background,
        });
    }

    return slides;
}

/** Convert a Penpot shape to a SlideElement */
function shapeToElement(shape: any, offsetX: number, offsetY: number): SlideElement | null {
    const name = shape.name || "Element";
    const x = (shape.x || 0) - offsetX;
    const y = (shape.y || 0) - offsetY;
    const width = shape.width || 0;
    const height = shape.height || 0;
    const rotation = shape.rotation || 0;

    if (width < 1 || height < 1) return null;

    const type = shape.type;

    // Get fill
    let fill: string | undefined;
    try {
        const fills = shape.fills;
        if (fills && fills.length > 0 && fills[0].fillColor) {
            fill = fills[0].fillColor;
        }
    } catch (_) { }

    // Get stroke
    let stroke: string | undefined;
    let strokeWidth: number | undefined;
    try {
        const strokes = shape.strokes;
        if (strokes && strokes.length > 0) {
            stroke = strokes[0].strokeColor;
            strokeWidth = strokes[0].strokeWidth;
        }
    } catch (_) { }

    if (type === "text" || shape.characters) {
        const characters = shape.characters || "";
        let fontSize = 14;
        let fontWeight = "400";
        let color = "#333333";

        try {
            const range = shape.getRange?.(0, characters.length);
            if (range) {
                fontSize = (range as any).fontSize || 14;
                fontWeight = (range as any).fontWeight || "400";
                const fills = range.fills;
                if (fills && fills.length > 0) color = fills[0].fillColor || "#333333";
            }
        } catch (_) { }

        return {
            type: "text",
            name, x, y, width, height, rotation: rotation || undefined,
            text: characters,
            fontSize, fontWeight, color,
        };
    }

    if (type === "circle" || type === "ellipse") {
        return {
            type: "ellipse",
            name, x, y, width, height,
            fill, stroke, strokeWidth,
            rotation: rotation || undefined,
        };
    }

    // Default: rect
    if (fill || stroke) {
        return {
            type: "rect",
            name, x, y, width, height,
            fill, stroke, strokeWidth,
            cornerRadius: shape.borderRadius || undefined,
            rotation: rotation || undefined,
        };
    }

    return null;
}
