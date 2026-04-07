/**
 * pptx-parser.ts — Client-side PPTX parser.
 *
 * Parses .pptx files (OpenXML ZIP) in the browser using JSZip.
 * Extracts slides with shapes, text, images, and backgrounds.
 */

import JSZip from "jszip";
import type { SlideData, SlideElement, TextElement, RectElement, ImageElement } from "./types";

// EMU (English Metric Units) → pixels conversion
// 1 inch = 914400 EMU, 1 inch = 96 px (screen)
const EMU_PER_PX = 914400 / 96;

function emuToPx(emu: number): number {
    return Math.round(emu / EMU_PER_PX);
}

/** Parse color from OOXML — handles srgbClr, schemeClr fallback */
function parseColor(node: Element | null, defaultColor = "#333333"): string {
    if (!node) return defaultColor;

    // Direct sRGB color
    const srgb = node.querySelector("srgbClr");
    if (srgb) {
        const val = srgb.getAttribute("val");
        return val ? `#${val}` : defaultColor;
    }

    // Scheme color — map common scheme names to reasonable defaults
    const scheme = node.querySelector("schemeClr");
    if (scheme) {
        const schemeMap: Record<string, string> = {
            "tx1": "#000000", "tx2": "#333333",
            "bg1": "#FFFFFF", "bg2": "#F2F2F2",
            "dk1": "#000000", "dk2": "#1F1F1F",
            "lt1": "#FFFFFF", "lt2": "#E7E7E7",
            "accent1": "#4472C4", "accent2": "#ED7D31",
            "accent3": "#A5A5A5", "accent4": "#FFC000",
            "accent5": "#5B9BD5", "accent6": "#70AD47",
            "hlink": "#0563C1", "folHlink": "#954F72",
        };
        const val = scheme.getAttribute("val") || "";
        return schemeMap[val] || defaultColor;
    }

    return defaultColor;
}

/** Parse font size from OOXML (hundredths of a point → px) */
function parseFontSize(val: string | null): number {
    if (!val) return 14;
    const hundredths = parseInt(val, 10);
    if (isNaN(hundredths)) return 14;
    // hundredths of a point → points → px (1pt = 1.333px)
    return Math.round((hundredths / 100) * 1.333);
}

/** Extract text runs from a shape's txBody */
function extractText(txBody: Element): { text: string; fontSize: number; fontWeight: string; color: string; align: "left" | "center" | "right" } {
    const paragraphs: string[] = [];
    let fontSize = 14;
    let fontWeight = "400";
    let color = "#333333";
    let align: "left" | "center" | "right" = "left";

    const pEls = txBody.querySelectorAll("p");
    for (const p of pEls) {
        // Paragraph alignment
        const pPr = p.querySelector("pPr");
        if (pPr) {
            const algn = pPr.getAttribute("algn");
            if (algn === "ctr") align = "center";
            else if (algn === "r") align = "right";
        }

        const runs = p.querySelectorAll("r");
        const parts: string[] = [];
        for (const r of runs) {
            const t = r.querySelector("t");
            if (t && t.textContent) {
                parts.push(t.textContent);
            }

            // Get run properties
            const rPr = r.querySelector("rPr");
            if (rPr) {
                const sz = rPr.getAttribute("sz");
                if (sz) fontSize = parseFontSize(sz);

                const b = rPr.getAttribute("b");
                if (b === "1" || b === "true") fontWeight = "700";

                // Text color from solidFill
                const solidFill = rPr.querySelector("solidFill");
                if (solidFill) {
                    color = parseColor(solidFill);
                }
            }
        }
        if (parts.length > 0) {
            paragraphs.push(parts.join(""));
        }
    }

    return {
        text: paragraphs.join("\n"),
        fontSize,
        fontWeight,
        color,
        align,
    };
}

/** Parse a shape's position and size from spPr */
function parseTransform(spPr: Element): { x: number; y: number; w: number; h: number; rotation: number } {
    let x = 0, y = 0, w = 100, h = 100, rotation = 0;

    const xfrm = spPr.querySelector("xfrm");
    if (xfrm) {
        const rot = xfrm.getAttribute("rot");
        if (rot) rotation = parseInt(rot, 10) / 60000; // 60000ths of a degree

        const off = xfrm.querySelector("off");
        if (off) {
            x = emuToPx(parseInt(off.getAttribute("x") || "0", 10));
            y = emuToPx(parseInt(off.getAttribute("y") || "0", 10));
        }

        const ext = xfrm.querySelector("ext");
        if (ext) {
            w = emuToPx(parseInt(ext.getAttribute("cx") || "0", 10));
            h = emuToPx(parseInt(ext.getAttribute("cy") || "0", 10));
        }
    }

    return { x, y, w, h, rotation };
}

/** Parse background color from slide XML */
function parseBackground(slideXml: Document): string | undefined {
    // Try cSld > bg > bgPr > solidFill
    const bgPr = slideXml.querySelector("bg bgPr solidFill");
    if (bgPr) return parseColor(bgPr);

    // Try bgRef
    const bgRef = slideXml.querySelector("bg bgRef");
    if (bgRef) {
        const fill = bgRef.querySelector("srgbClr");
        if (fill) {
            const val = fill.getAttribute("val");
            if (val) return `#${val}`;
        }
    }

    return undefined;
}

/** Main parser: ArrayBuffer → SlideData[] */
export async function parsePptx(buffer: ArrayBuffer, onProgress?: (msg: string) => void): Promise<SlideData[]> {
    const log = onProgress || (() => {});

    log("Unpacking PPTX…");
    console.log("[penpot-io] Buffer size:", buffer.byteLength, "bytes");

    // Convert to Uint8Array — JSZip works more reliably with typed arrays in iframe contexts
    const data = new Uint8Array(buffer);

    // Validate ZIP signature (PK\x03\x04)
    if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4B) {
        // Check for OLE2 compound document (password-protected Office files)
        if (data[0] === 0xD0 && data[1] === 0xCF && data[2] === 0x11 && data[3] === 0xE0) {
            throw new Error("File is password-protected. Remove the password in PowerPoint first, then re-export.");
        }
        throw new Error("File is not a valid ZIP/PPTX (wrong magic bytes)");
    }

    const zip = await JSZip.loadAsync(data);

    // Read presentation.xml to get slide order
    const presFile = zip.file("ppt/presentation.xml");
    if (!presFile) throw new Error("Invalid PPTX: no presentation.xml");

    const presXml = new DOMParser().parseFromString(await presFile.async("string"), "application/xml");

    // Get slide layout from presentation
    const slideSize = presXml.querySelector("sldSz");
    const defaultW = slideSize ? emuToPx(parseInt(slideSize.getAttribute("cx") || "9144000", 10)) : 960;
    const defaultH = slideSize ? emuToPx(parseInt(slideSize.getAttribute("cy") || "6858000", 10)) : 540;

    // Enumerate slides from relationships
    const relsFile = zip.file("ppt/_rels/presentation.xml.rels");
    const relsXml = relsFile
        ? new DOMParser().parseFromString(await relsFile.async("string"), "application/xml")
        : null;

    // Build rId → target map
    const relMap = new Map<string, string>();
    if (relsXml) {
        const rels = relsXml.querySelectorAll("Relationship");
        for (const rel of rels) {
            const id = rel.getAttribute("Id") || "";
            const target = rel.getAttribute("Target") || "";
            relMap.set(id, target);
        }
    }

    // Get slide order from sldIdLst
    const slideIds = presXml.querySelectorAll("sldIdLst sldId");
    const slideTargets: string[] = [];
    for (const sid of slideIds) {
        const rId = sid.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id")
            || sid.getAttribute("r:id") || "";
        const target = relMap.get(rId);
        if (target) slideTargets.push(target.replace(/^\.\//, ""));
    }

    // Fallback: just find slide files
    if (slideTargets.length === 0) {
        const slideFiles = Object.keys(zip.files)
            .filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))
            .sort((a, b) => {
                const na = parseInt(a.match(/slide(\d+)/)?.[1] || "0");
                const nb = parseInt(b.match(/slide(\d+)/)?.[1] || "0");
                return na - nb;
            });
        slideTargets.push(...slideFiles.map(f => f.replace("ppt/", "")));
    }

    log(`Found ${slideTargets.length} slides`);

    // Preload media files
    const mediaCache = new Map<string, string>();
    const mediaFiles = Object.keys(zip.files).filter(f => f.startsWith("ppt/media/"));
    for (const mf of mediaFiles) {
        try {
            const data = await zip.file(mf)!.async("base64");
            const ext = mf.split(".").pop()?.toLowerCase() || "png";
            const mimeMap: Record<string, string> = {
                png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
                gif: "image/gif", svg: "image/svg+xml", bmp: "image/bmp",
                emf: "image/emf", wmf: "image/wmf", tiff: "image/tiff",
            };
            const mime = mimeMap[ext] || "image/png";
            mediaCache.set(mf.replace("ppt/", ""), `data:${mime};base64,${data}`);
        } catch (_) { }
    }

    const slides: SlideData[] = [];

    for (let i = 0; i < slideTargets.length; i++) {
        const target = slideTargets[i];
        const slidePath = target.startsWith("ppt/") ? target : `ppt/${target}`;
        const file = zip.file(slidePath);
        if (!file) {
            log(`Skip: ${slidePath} not found`);
            continue;
        }

        log(`Parsing slide ${i + 1}/${slideTargets.length}…`);
        const xml = new DOMParser().parseFromString(await file.async("string"), "application/xml");

        const background = parseBackground(xml);
        const elements: SlideElement[] = [];

        // Get slide relationships for images
        const slideRelsPath = slidePath.replace("slides/", "slides/_rels/") + ".rels";
        const slideRelsFile = zip.file(slideRelsPath);
        const slideRelMap = new Map<string, string>();
        if (slideRelsFile) {
            const slideRelsXml = new DOMParser().parseFromString(await slideRelsFile.async("string"), "application/xml");
            for (const rel of slideRelsXml.querySelectorAll("Relationship")) {
                const id = rel.getAttribute("Id") || "";
                const t = rel.getAttribute("Target") || "";
                slideRelMap.set(id, t.replace(/^\.\.\//, ""));
            }
        }

        // Parse shapes (sp elements)
        const shapes = xml.querySelectorAll("spTree sp");
        let shapeIdx = 0;
        for (const sp of shapes) {
            shapeIdx++;
            try {
                const spPr = sp.querySelector("spPr");
                if (!spPr) continue;

                const { x, y, w, h, rotation } = parseTransform(spPr);

                // Check for text
                const txBody = sp.querySelector("txBody");
                const hasText = txBody && txBody.querySelector("r");

                // Check for fill
                const solidFill = spPr.querySelector("solidFill");
                const hasFill = !!solidFill;

                // Shape name
                const nvSpPr = sp.querySelector("nvSpPr cNvPr");
                const shapeName = nvSpPr?.getAttribute("name") || `Shape ${shapeIdx}`;

                // If has fill, create a rect
                if (hasFill && w > 2 && h > 2) {
                    const fill = parseColor(solidFill!);
                    elements.push({
                        type: "rect",
                        name: shapeName,
                        x, y, width: w, height: h,
                        fill,
                        rotation: rotation || undefined,
                    } as RectElement);
                }

                // If has text, create text element
                if (hasText && txBody) {
                    const textData = extractText(txBody);
                    if (textData.text.trim()) {
                        elements.push({
                            type: "text",
                            name: `Text: ${shapeName}`,
                            x, y, width: w, height: h,
                            text: textData.text,
                            fontSize: textData.fontSize,
                            fontWeight: textData.fontWeight,
                            color: textData.color,
                            align: textData.align,
                            rotation: rotation || undefined,
                        } as TextElement);
                    }
                }
            } catch (err) {
                console.warn(`[penpot-io] Shape parse error:`, err);
            }
        }

        // Parse picture elements (pic)
        const pics = xml.querySelectorAll("spTree pic");
        let picIdx = 0;
        for (const pic of pics) {
            picIdx++;
            try {
                const spPr = pic.querySelector("spPr");
                if (!spPr) continue;

                const { x, y, w, h, rotation } = parseTransform(spPr);

                // Get image reference
                const blipFill = pic.querySelector("blipFill blip");
                if (!blipFill) continue;

                const rEmbed = blipFill.getAttributeNS(
                    "http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed"
                ) || blipFill.getAttribute("r:embed") || "";

                const mediaRef = slideRelMap.get(rEmbed);
                if (!mediaRef) continue;

                const dataUrl = mediaCache.get(mediaRef);
                if (!dataUrl) continue;

                const nvPicPr = pic.querySelector("nvPicPr cNvPr");
                const picName = nvPicPr?.getAttribute("name") || `Image ${picIdx}`;

                elements.push({
                    type: "image",
                    name: picName,
                    x, y, width: w, height: h,
                    dataUrl,
                    mimeType: dataUrl.split(";")[0].split(":")[1] || "image/png",
                    rotation: rotation || undefined,
                } as ImageElement);
            } catch (err) {
                console.warn(`[penpot-io] Picture parse error:`, err);
            }
        }

        slides.push({
            index: i,
            width: defaultW,
            height: defaultH,
            elements,
            background,
        });
    }

    log(`Done: ${slides.length} slides, ${slides.reduce((s, sl) => s + sl.elements.length, 0)} elements`);
    return slides;
}
