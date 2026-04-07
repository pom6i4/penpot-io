/**
 * pptx-exporter.ts — Client-side PPTX exporter.
 *
 * Converts Penpot boards/shapes (SlideData[]) to a downloadable .pptx file
 * using PptxGenJS.
 */

import PptxGenJS from "pptxgenjs";
import type { SlideData, SlideElement, GradientFill } from "./types";

// Pixels to inches (Penpot uses px, PPTX uses inches at 96 DPI)
const PX_PER_INCH = 96;
function pxToIn(px: number): number {
    return Math.round((px / PX_PER_INCH) * 100) / 100;
}

/** Convert hex color #RRGGBB → RRGGBB (PptxGenJS format) */
function hexToRGB(hex: string): string {
    return hex.replace(/^#/, "").toUpperCase();
}

/** Convert GradientFill to PptxGenJS fill */
function gradientToFill(g: GradientFill): PptxGenJS.ShapeFillProps {
    // PptxGenJS doesn't support multi-stop gradients as shape fills easily;
    // use first and last stop for a simple 2-color gradient
    const c1 = hexToRGB(g.stops[0]?.color || "FFFFFF");
    const c2 = hexToRGB(g.stops[g.stops.length - 1]?.color || "000000");
    return { color: c1, transparency: 0 };
}

/** Export slides to .pptx blob */
export async function exportToPptx(
    slides: SlideData[],
    fileName: string,
    onProgress?: (msg: string) => void
): Promise<void> {
    const log = onProgress || (() => {});

    if (slides.length === 0) {
        throw new Error("No slides to export");
    }

    log("Creating presentation…");

    const pptx = new PptxGenJS();

    // Set slide dimensions from first slide
    const firstSlide = slides[0];
    pptx.defineLayout({
        name: "CUSTOM",
        width: pxToIn(firstSlide.width),
        height: pxToIn(firstSlide.height),
    });
    pptx.layout = "CUSTOM";

    pptx.author = "Penpot IO";
    pptx.title = fileName.replace(/\.pptx$/i, "");

    for (let i = 0; i < slides.length; i++) {
        const slideData = slides[i];
        log(`Building slide ${i + 1}/${slides.length}…`);

        const slide = pptx.addSlide();

        // Background
        if (slideData.background) {
            slide.background = { color: hexToRGB(slideData.background) };
        } else if (slideData.backgroundGradient) {
            const g = slideData.backgroundGradient;
            if (g.stops.length >= 2) {
                slide.background = { color: hexToRGB(g.stops[0].color) };
            }
        }

        // Elements
        for (const el of slideData.elements) {
            try {
                addElementToSlide(slide, el, pptx);
            } catch (err) {
                console.warn(`[penpot-io] Export element failed:`, el.name, err);
            }
        }
    }

    log("Generating PPTX file…");

    // Write to blob and trigger download
    const blob = await pptx.write({ outputType: "blob" }) as Blob;

    // Trigger browser download
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName.endsWith(".pptx") ? fileName : `${fileName}.pptx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    log("Done!");
}

/** Add a single element to a PptxGenJS slide */
function addElementToSlide(slide: PptxGenJS.Slide, el: SlideElement, pptx: PptxGenJS): void {
    const x = pxToIn(el.x);
    const y = pxToIn(el.y);
    const w = pxToIn(el.width);
    const h = pxToIn(el.height);

    switch (el.type) {
        case "rect": {
            const shapeType = el.cornerRadius
                ? pptx.shapes.ROUNDED_RECTANGLE
                : pptx.shapes.RECTANGLE;

            const opts: PptxGenJS.ShapeProps = {
                x, y, w, h,
                rotate: el.rotation || 0,
            };

            if (el.fill) {
                opts.fill = { color: hexToRGB(el.fill) };
            }
            if (el.stroke && el.strokeWidth) {
                opts.line = {
                    color: hexToRGB(el.stroke),
                    width: el.strokeWidth,
                };
            }
            if (el.cornerRadius) {
                opts.rectRadius = pxToIn(el.cornerRadius);
            }
            if (el.shadow) {
                opts.shadow = {
                    type: "outer",
                    color: hexToRGB(el.shadow.color),
                    opacity: el.shadow.opacity,
                    blur: el.shadow.blurRadius,
                    offset: Math.max(Math.abs(el.shadow.offsetX), Math.abs(el.shadow.offsetY)),
                    angle: Math.round(Math.atan2(el.shadow.offsetY, el.shadow.offsetX) * 180 / Math.PI),
                };
            }

            slide.addShape(shapeType, opts);
            break;
        }

        case "ellipse": {
            const opts: PptxGenJS.ShapeProps = {
                x, y, w, h,
                rotate: el.rotation || 0,
            };
            if (el.fill) {
                opts.fill = { color: hexToRGB(el.fill) };
            }
            if (el.stroke && el.strokeWidth) {
                opts.line = {
                    color: hexToRGB(el.stroke),
                    width: el.strokeWidth,
                };
            }
            slide.addShape(pptx.shapes.OVAL, opts);
            break;
        }

        case "text": {
            const textOpts: PptxGenJS.TextPropsOptions = {
                x, y, w, h,
                fontSize: Math.round(el.fontSize * 0.75), // px → pt
                color: hexToRGB(el.color),
                fontFace: el.fontFamily || "Arial",
                bold: el.fontWeight === "700" || el.bold,
                italic: el.italic,
                align: el.align || "left",
                valign: "top",
                rotate: el.rotation || 0,
                wrap: true,
            };

            if (el.shadow) {
                textOpts.shadow = {
                    type: "outer",
                    color: hexToRGB(el.shadow.color),
                    opacity: el.shadow.opacity,
                    blur: el.shadow.blurRadius,
                    offset: Math.max(Math.abs(el.shadow.offsetX), Math.abs(el.shadow.offsetY)),
                    angle: Math.round(Math.atan2(el.shadow.offsetY, el.shadow.offsetX) * 180 / Math.PI),
                };
            }

            slide.addText(el.text, textOpts);
            break;
        }

        case "image": {
            try {
                slide.addImage({
                    data: el.dataUrl,
                    x, y, w, h,
                    rotate: el.rotation || 0,
                });
            } catch (err) {
                console.warn("[penpot-io] Image export failed:", err);
            }
            break;
        }

        case "line": {
            const lw = pxToIn(Math.abs(el.x2 - el.x));
            const lh = pxToIn(Math.abs(el.y2 - el.y));
            slide.addShape(pptx.shapes.LINE, {
                x, y, w: lw || 0.01, h: lh || 0.01,
                line: {
                    color: hexToRGB(el.stroke),
                    width: el.strokeWidth,
                },
            });
            break;
        }

        case "group": {
            // Flatten group children onto the slide
            for (const child of el.children) {
                try {
                    // Offset children by group position
                    const offsetChild = {
                        ...child,
                        x: child.x + el.x,
                        y: child.y + el.y,
                    };
                    addElementToSlide(slide, offsetChild, pptx);
                } catch (_) { }
            }
            break;
        }
    }
}
