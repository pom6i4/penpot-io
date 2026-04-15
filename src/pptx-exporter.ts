/**
 * pptx-exporter.ts — Client-side PPTX exporter.
 *
 * Converts Penpot boards/shapes (SlideData[]) to a downloadable .pptx file
 * using PptxGenJS.
 */

import PptxGenJS from "pptxgenjs";
import { parseSVG, makeAbsolute } from "svg-path-parser";
import type { SlideData, SlideElement, GradientFill, ShadowEffect } from "./types";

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
    // PptxGenJS doesn't support multi-stop gradients natively via ShapeFillProps.
    // For vector primitives that still use this fallback, pick 2 colors.
    const c1 = hexToRGB(g.stops[0]?.color || "FFFFFF");
    const c2 = hexToRGB(g.stops[g.stops.length - 1]?.color || "000000");
    return { color: c1, transparency: 0 };
}

/** Generates a Data URL from a raw SVG string for fallback rasterization */
function svgToDataUrl(svgString: string): string {
    const encoded = encodeURIComponent(svgString)
        .replace(/%([0-9A-F]{2})/g, (match, p1) => String.fromCharCode(parseInt(p1, 16)));
    return `data:image/svg+xml;base64,${btoa(encoded)}`;
}

/** 
 * Computes cubic bezier points to approximate an SVG elliptical arc.
 */
function arcToCubicBeziers(
    x0: number, y0: number,
    rx: number, ry: number,
    angle: number, largeArcFlag: number, sweepFlag: number,
    x: number, y: number
) {
    const mathPi = Math.PI;
    const rad = angle * mathPi / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const x1p = cos * (x0 - x) / 2 + sin * (y0 - y) / 2;
    const y1p = -sin * (x0 - x) / 2 + cos * (y0 - y) / 2;

    rx = Math.abs(rx); ry = Math.abs(ry);
    if (rx === 0 || ry === 0) {
        return [{ c1x: x, c1y: y, c2x: x, c2y: y, ex: x, ey: y }];
    }

    let prx = rx * rx, pry = ry * ry;
    const px1 = x1p * x1p, py1 = y1p * y1p;

    const radiiCheck = px1 / prx + py1 / pry;
    if (radiiCheck > 1) {
        rx = Math.sqrt(radiiCheck) * rx;
        ry = Math.sqrt(radiiCheck) * ry;
        prx = rx * rx; pry = ry * ry;
    }

    let sign = (largeArcFlag === sweepFlag) ? -1 : 1;
    let num = prx * pry - prx * py1 - pry * px1;
    let den = prx * py1 + pry * px1;
    num = Math.max(0, num);
    let coef = sign * Math.sqrt(num / den);

    const cx1 = coef * (rx * y1p / ry);
    const cy1 = coef * -(ry * x1p / rx);

    const cx = cos * cx1 - sin * cy1 + (x0 + x) / 2;
    const cy = sin * cx1 + cos * cy1 + (y0 + y) / 2;

    const vx1 = (x1p - cx1) / rx;
    const vy1 = (y1p - cy1) / ry;
    const vx2 = (-x1p - cx1) / rx;
    const vy2 = (-y1p - cy1) / ry;

    let ang1 = Math.atan2(vy1, vx1);
    let ang2 = Math.atan2(vy2, vx2);

    if (sweepFlag === 0 && ang2 > ang1) ang2 -= 2 * mathPi;
    else if (sweepFlag === 1 && ang2 < ang1) ang2 += 2 * mathPi;

    const segments = Math.max(Math.ceil(Math.abs(ang2 - ang1) / (mathPi / 2)), 1);
    const segmentAngle = (ang2 - ang1) / segments;
    const curvePoints = [];

    const alpha = Math.sin(segmentAngle) * (Math.sqrt(4 + 3 * Math.pow(Math.tan(segmentAngle / 2), 2)) - 1) / 3;

    for (let i = 0; i < segments; i++) {
        const startRad = ang1 + i * segmentAngle;
        const endRad = startRad + segmentAngle;

        const p1x = rx * Math.cos(startRad);
        const p1y = ry * Math.sin(startRad);
        const e1x = -rx * Math.sin(startRad);
        const e1y = ry * Math.cos(startRad);

        const p2x = rx * Math.cos(endRad);
        const p2y = ry * Math.sin(endRad);
        const e2x = -rx * Math.sin(endRad);
        const e2y = ry * Math.cos(endRad);

        const q1x = p1x + alpha * e1x;
        const q1y = p1y + alpha * e1y;
        const q2x = p2x - alpha * e2x;
        const q2y = p2y - alpha * e2y;

        const c1x = cx + cos * q1x - sin * q1y;
        const c1y = cy + sin * q1x + cos * q1y;
        const c2x = cx + cos * q2x - sin * q2y;
        const c2y = cy + sin * q2x + cos * q2y;
        const pt2x = cx + cos * p2x - sin * p2y;
        const pt2y = cy + sin * p2x + cos * p2y;

        curvePoints.push({
            c1x, c1y, c2x, c2y, ex: pt2x, ey: pt2y
        });
    }

    return curvePoints;
}

/** Extracts all possible paths and convert SVG primitives to a single complex path string */
function extractAllPaths(svgStr: string): string | null {
    if (!svgStr.includes("<svg")) return null;
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svgStr, "image/svg+xml");
        const paths: string[] = [];

        const elements = doc.querySelectorAll("path, rect, circle, ellipse, polygon, polyline, line");
        if (elements.length === 0) return null;

        for (const el of Array.from(elements)) {
            const tag = el.tagName.toLowerCase();
            let d = "";

            if (tag === "path") {
                d = el.getAttribute("d") || "";
            } else if (tag === "rect") {
                let x = parseFloat(el.getAttribute("x") || "0");
                let y = parseFloat(el.getAttribute("y") || "0");
                let w = parseFloat(el.getAttribute("width") || "0");
                let h = parseFloat(el.getAttribute("height") || "0");
                let rx = el.getAttribute("rx");
                let ry = el.getAttribute("ry");
                if (rx || ry) {
                    let rnx = parseFloat(rx || ry as string);
                    let rny = parseFloat(ry || rx as string);
                    const k = 0.552284749831;
                    const ox = rnx * k;
                    const oy = rny * k;
                    d = `M ${x+rnx} ${y} 
                         H ${x+w-rnx} 
                         C ${x+w-rnx+ox} ${y} ${x+w} ${y+rny-oy} ${x+w} ${y+rny} 
                         V ${y+h-rny} 
                         C ${x+w} ${y+h-rny+oy} ${x+w-rnx+ox} ${y+h} ${x+w-rnx} ${y+h} 
                         H ${x+rnx} 
                         C ${x+rnx-ox} ${y+h} ${x} ${y+h-rny+oy} ${x} ${y+h-rny} 
                         V ${y+rny} 
                         C ${x} ${y+rny-oy} ${x+rnx-ox} ${y} ${x+rnx} ${y} Z`;
                } else {
                    d = `M ${x} ${y} H ${x+w} V ${y+h} H ${x} Z`;
                }
            } else if (tag === "circle") {
                let cx = parseFloat(el.getAttribute("cx") || "0");
                let cy = parseFloat(el.getAttribute("cy") || "0");
                let r = parseFloat(el.getAttribute("r") || "0");
                const k = r * 0.552284749831;
                d = `M ${cx} ${cy-r} 
                     C ${cx+k} ${cy-r} ${cx+r} ${cy-k} ${cx+r} ${cy} 
                     C ${cx+r} ${cy+k} ${cx+k} ${cy+r} ${cx} ${cy+r} 
                     C ${cx-k} ${cy+r} ${cx-r} ${cy+k} ${cx-r} ${cy} 
                     C ${cx-r} ${cy-k} ${cx-k} ${cy-r} ${cx} ${cy-r} Z`;
            } else if (tag === "ellipse") {
                let cx = parseFloat(el.getAttribute("cx") || "0");
                let cy = parseFloat(el.getAttribute("cy") || "0");
                let rnx = parseFloat(el.getAttribute("rx") || "0");
                let rny = parseFloat(el.getAttribute("ry") || "0");
                const kx = rnx * 0.552284749831;
                const ky = rny * 0.552284749831;
                d = `M ${cx} ${cy-rny} 
                     C ${cx+kx} ${cy-rny} ${cx+rnx} ${cy-ky} ${cx+rnx} ${cy} 
                     C ${cx+rnx} ${cy+ky} ${cx+kx} ${cy+rny} ${cx} ${cy+rny} 
                     C ${cx-kx} ${cy+rny} ${cx-rnx} ${cy+ky} ${cx-rnx} ${cy} 
                     C ${cx-rnx} ${cy-ky} ${cx-kx} ${cy-rny} ${cx} ${cy-rny} Z`;
            } else if (tag === "line") {
                let x1 = parseFloat(el.getAttribute("x1") || "0");
                let y1 = parseFloat(el.getAttribute("y1") || "0");
                let x2 = parseFloat(el.getAttribute("x2") || "0");
                let y2 = parseFloat(el.getAttribute("y2") || "0");
                d = `M ${x1} ${y1} L ${x2} ${y2}`;
            } else if (tag === "polyline" || tag === "polygon") {
                let pts = el.getAttribute("points") || "";
                let pairs = pts.trim().split(/[\s,]+/);
                let coords = pairs.map(p => parseFloat(p)).filter(v => !isNaN(v));
                if (coords.length >= 2) {
                    d = `M ${coords[0]} ${coords[1]} `;
                    for (let i = 2; i < coords.length; i+=2) {
                        d += `L ${coords[i]} ${coords[i+1]} `;
                    }
                    if (tag === "polygon") d += "Z";
                }
            }
            if (d && d.trim().length > 0) {
                paths.push(d);
            }
        }
        if (paths.length === 0) return null;
        return paths.join(" ");
    } catch (e) {
        return null;
    }
}

/** Converts SVG path to PptxGenJS custom geometry points */
function svgPathToPptxPoints(d: string): any[] {
    const commands = makeAbsolute(parseSVG(d));
    const points: any[] = [];
    
    let currentX = 0;
    let currentY = 0;

    for (const cmd of commands as any[]) {
        switch (cmd.code) {
            case 'M':
                points.push({ x: pxToIn(cmd.x), y: pxToIn(cmd.y), moveTo: true });
                currentX = cmd.x; currentY = cmd.y;
                break;
            case 'L':
            case 'H':
            case 'V':
                points.push({ x: pxToIn(cmd.x), y: pxToIn(cmd.y) });
                currentX = cmd.x; currentY = cmd.y;
                break;
            case 'C':
                points.push({
                    x: pxToIn(cmd.x), y: pxToIn(cmd.y),
                    curve: { type: 'cubic', x1: pxToIn(cmd.x1), y1: pxToIn(cmd.y1), x2: pxToIn(cmd.x2), y2: pxToIn(cmd.y2) }
                });
                currentX = cmd.x; currentY = cmd.y;
                break;
            case 'Q':
                points.push({
                    x: pxToIn(cmd.x), y: pxToIn(cmd.y),
                    curve: { type: 'quadratic', x1: pxToIn(cmd.x1), y1: pxToIn(cmd.y1) }
                });
                currentX = cmd.x; currentY = cmd.y;
                break;
            case 'A': {
                const arr = arcToCubicBeziers(
                    currentX, currentY,
                    cmd.rx, cmd.ry,
                    cmd.xAxisRotation, cmd.largeArc ? 1 : 0, cmd.sweep ? 1 : 0,
                    cmd.x, cmd.y
                );
                for (const bez of arr) {
                    points.push({
                        x: pxToIn(bez.ex), y: pxToIn(bez.ey),
                        curve: { type: 'cubic', x1: pxToIn(bez.c1x), y1: pxToIn(bez.c1y), x2: pxToIn(bez.c2x), y2: pxToIn(bez.c2y) }
                    });
                }
                currentX = cmd.x; currentY = cmd.y;
                break;
            }
            case 'Z':
                points.push({ close: true });
                break;
            default:
                throw new Error(`Unsupported SVG command: ${cmd.code}`);
        }
    }
    return points;
}

/** Converts Penpot Shadow to PptxGenJS Shadow */
function getShadow(shadow: ShadowEffect): PptxGenJS.ShadowProps {
    return {
        type: "outer",
        color: hexToRGB(shadow.color),
        opacity: shadow.opacity,
        blur: shadow.blurRadius,
        offset: Math.max(Math.abs(shadow.offsetX), Math.abs(shadow.offsetY)),
        angle: Math.round(Math.atan2(shadow.offsetY, shadow.offsetX) * 180 / Math.PI),
    };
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
            // PPTX natively doesn't support gradients well. Fallback to image.
            if (el.gradient) {
                const svgFallback = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${el.width} ${el.height}" width="${el.width}" height="${el.height}">
                    <defs>
                        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
                            ${el.gradient.stops.map(s => `<stop offset="${s.position}%" stop-color="${s.color}" stop-opacity="${s.opacity ?? 1}" />`).join("")}
                        </linearGradient>
                    </defs>
                    <rect width="${el.width}" height="${el.height}" rx="${el.cornerRadius || 0}" fill="url(#g)" stroke="${el.stroke || "none"}" stroke-width="${el.strokeWidth || 0}" />
                </svg>`;
                try {
                    slide.addImage({ data: svgToDataUrl(svgFallback), x, y, w, h, rotate: el.rotation || 0 });
                } catch(e) {}
                break;
            }

            const shapeType = el.cornerRadius
                ? pptx.ShapeType.roundRect
                : pptx.ShapeType.rect;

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
                opts.shadow = getShadow(el.shadow);
            }

            slide.addShape(shapeType, opts);
            break;
        }

        case "ellipse": {
            // PPTX natively doesn't support gradients well. Fallback to image.
            if (el.gradient) {
                const svgFallback = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${el.width} ${el.height}" width="${el.width}" height="${el.height}">
                    <defs>
                        <radialGradient id="g">
                            ${el.gradient.stops.map(s => `<stop offset="${s.position}%" stop-color="${s.color}" stop-opacity="${s.opacity ?? 1}" />`).join("")}
                        </radialGradient>
                    </defs>
                    <ellipse cx="${el.width/2}" cy="${el.height/2}" rx="${el.width/2}" ry="${el.height/2}" fill="url(#g)" stroke="${el.stroke || "none"}" stroke-width="${el.strokeWidth || 0}" />
                </svg>`;
                try {
                    slide.addImage({ data: svgToDataUrl(svgFallback), x, y, w, h, rotate: el.rotation || 0 });
                } catch(e) {}
                break;
            }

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
            if (el.shadow) {
                opts.shadow = getShadow(el.shadow);
            }
            slide.addShape(pptx.ShapeType.ellipse, opts);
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
                textOpts.shadow = getShadow(el.shadow);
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
            slide.addShape(pptx.ShapeType.line, {
                x, y, w: lw || 0.01, h: lh || 0.01,
                line: {
                    color: hexToRGB(el.stroke),
                    width: el.strokeWidth,
                },
            });
            break;
        }

        case "shape": {
            // Complex Vector rendering or Image Fallback
            let usedFallback = false;
            if (!el.gradient) {
                const complexPathData = extractAllPaths(el.svg);
                if (complexPathData) {
                    try {
                        const pptxPoints = svgPathToPptxPoints(complexPathData);
                        const opts: PptxGenJS.ShapeProps = {
                            x, y, w, h,
                            rotate: el.rotation || 0,
                            points: pptxPoints,
                        };
                        if (el.fill && !el.noFill) {
                            opts.fill = { color: hexToRGB(el.fill) };
                        }
                        if (el.stroke && el.strokeWidth) {
                            opts.line = { color: hexToRGB(el.stroke), width: el.strokeWidth };
                        }
                        if (el.shadow) {
                            opts.shadow = getShadow(el.shadow);
                        }
                        slide.addShape("customGeometry" as any, opts);
                        usedFallback = true; // Not an error, just used geometry
                    } catch (err) {
                        console.warn("[penpot-io] Vector path conversion failed, attempting SVG image fallback.", err);
                        usedFallback = false;
                    }
                }
            }
            
            // If we didn't render it natively (complex paths, gradient, or parsing error), use raster fallback
            if (!usedFallback) {
                try {
                    slide.addImage({
                        data: svgToDataUrl(el.svg),
                        x, y, w, h,
                        rotate: el.rotation || 0,
                    });
                } catch (err) {
                    console.warn("[penpot-io] Shape SVG image fallback failed:", err);
                }
            }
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
