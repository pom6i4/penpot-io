/**
 * plugin.ts — Penpot SES sandbox controller for Penpot IO.
 *
 * Bidirectional bridge between Penpot canvas and the UI iframe:
 *  - Export: multi-page board discovery, pre-flight font/layer analysis,
 *    recursive Hybrid / Editable / Visual slide extraction (mixed rich text,
 *    gradients, rotations, cropped/masked media, #notes, #ignore, IHDR outlined headings)
 *  - Import: pre-import font availability checks, progressive slide-by-slide
 *    board creation with mixed rich-text runs, exact gradient angles, shadows,
 *    glows, SVG paths, connectors, and non-overlapping viewport placement.
 */

import type {
  ExportFontPolicy,
  ExportMode,
  ExportOptions,
  ExportPreflight,
  ExportScope,
  FontSubstitution,
  FrameCandidate,
  GradientFill,
  ImportOptions,
  PluginMessage,
  ShadowEffect,
  SlideData,
  SlideElement,
  SortOrder,
  TextRun,
  UIMessage,
} from "./types";

const SAFE_SYSTEM_FONTS = new Set([
  "arial",
  "calibri",
  "cambria",
  "consolas",
  "courier new",
  "georgia",
  "helvetica",
  "segoe ui",
  "tahoma",
  "times new roman",
  "trebuchet ms",
  "verdana",
]);

function isSystemFont(family: string | undefined): boolean {
  if (!family) return true;
  return SAFE_SYSTEM_FONTS.has(family.trim().toLowerCase());
}

function isIgnoredLayerName(name: string | undefined): boolean {
  if (!name) return false;
  return /^(#ignore|\[ignore\])/i.test(name.trim());
}

function isNotesLayerName(name: string | undefined): boolean {
  if (!name) return false;
  return /^(#notes?|\[notes?\])/i.test(name.trim());
}

// ── Pure-JS Base64 & UTF-8 Codecs (SES-sandbox safe) ─────────────────────────

const B64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function uint8ToBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triple >> 18) & 63];
    out += B64_CHARS[(triple >> 12) & 63];
    out += i + 1 < len ? B64_CHARS[(triple >> 6) & 63] : "=";
    out += i + 2 < len ? B64_CHARS[triple & 63] : "=";
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const c = bytes[i++];
    if (c < 128) {
      out += String.fromCharCode(c);
    } else if (c >= 192 && c < 224) {
      out += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
    } else if (c >= 224 && c < 240) {
      out += String.fromCharCode(
        ((c & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)
      );
    } else {
      const cp =
        (((c & 7) << 18) |
          ((bytes[i++] & 63) << 12) |
          ((bytes[i++] & 63) << 6) |
          (bytes[i++] & 63)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function parsePngDimensions(
  bytes: Uint8Array
): { width: number; height: number } | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  const width =
    ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
  const height =
    ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function normalizeHex(color: string | undefined, fallback = "#000000"): string {
  if (!color || typeof color !== "string") return fallback;
  const c = color.trim();
  if (c.startsWith("#") && (c.length === 7 || c.length === 4)) {
    return c.toUpperCase();
  }
  return fallback;
}

function sendToUI(msg: PluginMessage): void {
  penpot.ui.sendMessage(msg);
}

// ── Paint, Gradient, Shadow & Text Helpers ───────────────────────────────────

function extractSolidFill(
  fills: any
): { color: string; opacity: number } | null {
  if (!Array.isArray(fills)) return null;
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i];
    if (f && f.fillColor) {
      return {
        color: normalizeHex(f.fillColor),
        opacity: f.fillOpacity ?? 1,
      };
    }
  }
  return null;
}

function extractGradientFill(fills: any): GradientFill | null {
  if (!Array.isArray(fills)) return null;
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i];
    const g = f?.fillColorGradient;
    if (g && Array.isArray(g.stops) && g.stops.length >= 2) {
      const dx = (g.endX ?? 1) - (g.startX ?? 0);
      const dy = (g.endY ?? 0) - (g.startY ?? 0);
      const angle =
        g.type === "radial"
          ? undefined
          : ((Math.round((Math.atan2(dy, dx) * 180) / Math.PI) % 360) + 360) %
            360;
      const fillOp = f.fillOpacity ?? 1;
      return {
        type: g.type === "radial" ? "radial" : "linear",
        angle,
        stops: g.stops.map((s: any) => ({
          color: normalizeHex(s.color),
          position: Math.round((s.offset ?? 0) * 100),
          opacity: (s.opacity ?? 1) * fillOp,
        })),
      };
    }
  }
  return null;
}

function hasImageFill(fills: any): boolean {
  if (!Array.isArray(fills)) return false;
  return fills.some((f: any) => f && f.fillImage);
}

function extractPrimaryStroke(
  strokes: any
): { color: string; opacity: number; width: number } | null {
  if (!Array.isArray(strokes) || strokes.length === 0) return null;
  const s = strokes[0];
  if (!s || !s.strokeColor) return null;
  return {
    color: normalizeHex(s.strokeColor),
    opacity: s.strokeOpacity ?? 1,
    width: typeof s.strokeWidth === "number" ? s.strokeWidth : 1,
  };
}

function extractDropShadow(shape: any): ShadowEffect | undefined {
  if (!Array.isArray(shape.shadows)) return undefined;
  const sh = shape.shadows.find(
    (s: any) => s && !s.hidden && s.style === "drop-shadow"
  );
  if (!sh) return undefined;
  return {
    color: normalizeHex(sh.color?.color, "#000000"),
    opacity: sh.color?.opacity ?? 0.25,
    blurRadius: sh.blur ?? 4,
    offsetX: sh.offsetX ?? 0,
    offsetY: sh.offsetY ?? 2,
  };
}

function hasBlurEffect(shape: any): boolean {
  return Boolean(shape?.blur && !shape.blur.hidden && (shape.blur.value ?? 0) > 0);
}

function getCornerRadius(shape: any): number | undefined {
  if (typeof shape.borderRadius === "number" && shape.borderRadius > 0) {
    return shape.borderRadius;
  }
  const corners = [
    shape.borderRadiusTopLeft,
    shape.borderRadiusTopRight,
    shape.borderRadiusBottomRight,
    shape.borderRadiusBottomLeft,
  ].filter((v) => typeof v === "number" && v > 0);
  if (corners.length > 0) {
    return Math.round(corners.reduce((a, b) => a + b, 0) / corners.length);
  }
  return undefined;
}

function isBoldWeight(weight: string | number | undefined): boolean {
  if (typeof weight === "number") return weight >= 600;
  const s = String(weight || "").toLowerCase();
  const num = parseInt(s, 10);
  if (!isNaN(num)) return num >= 600;
  return /bold|black|heavy|semibold|demibold|extrabold|medium/.test(s);
}

function applyTextTransform(
  text: string,
  transform: string | undefined
): string {
  if (transform === "uppercase") return text.toUpperCase();
  if (transform === "lowercase") return text.toLowerCase();
  return text;
}

async function exportShapeAsPngWithDims(
  shape: any,
  scale: number
): Promise<{
  dataUrl: string;
  logicalWidth?: number;
  logicalHeight?: number;
} | null> {
  try {
    if (typeof shape.export !== "function") return null;
    const bytes: Uint8Array = await shape.export({ type: "png", scale });
    if (!bytes || bytes.length === 0) return null;
    const dims = parsePngDimensions(bytes);
    return {
      dataUrl: `data:image/png;base64,${uint8ToBase64(bytes)}`,
      logicalWidth: dims ? dims.width / scale : undefined,
      logicalHeight: dims ? dims.height / scale : undefined,
    };
  } catch (err) {
    console.warn("[penpot-io] shape.export PNG failed for", shape?.name, err);
    return null;
  }
}

async function exportShapeAsSvgString(shape: any): Promise<string | null> {
  try {
    if (typeof shape.export !== "function") return null;
    const bytes: Uint8Array = await shape.export({ type: "svg" });
    if (!bytes || bytes.length === 0) return null;
    return decodeUtf8(bytes);
  } catch (err) {
    console.warn("[penpot-io] shape.export SVG failed for", shape?.name, err);
    return null;
  }
}

// ── Board Discovery & Pre-flight Scan ────────────────────────────────────────

function sortFrameList(
  frames: FrameCandidate[],
  order: SortOrder
): FrameCandidate[] {
  const copy = [...frames];
  if (order === "name") {
    return copy.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true })
    );
  }
  if (order === "reading") {
    return copy.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 120) return a.y - b.y;
      return a.x - b.x;
    });
  }
  return copy;
}

function getTopLevelPageShapes(page: any): any[] {
  try {
    const root = page?.root;
    if (root && Array.isArray(root.children)) {
      return root.children;
    }
    if (Array.isArray(page?.children)) {
      return page.children;
    }
  } catch {
    // ignore
  }
  return [];
}

function collectPageCandidates(
  page: any,
  selSet: Set<string>
): { candidates: FrameCandidate[]; rawNodes: any[] } {
  const topShapes = getTopLevelPageShapes(page).filter(
    (s: any) => s && !s.hidden && (s.width || 0) >= 10 && (s.height || 0) >= 10
  );
  // Prefer boards if present; otherwise allow top-level groups/shapes
  const boards = topShapes.filter((s: any) => s.type === "board");
  const chosen = boards.length > 0 ? boards : topShapes;

  const candidates: FrameCandidate[] = chosen.map((s: any) => ({
    id: s.id,
    name: s.name || "Untitled Board",
    type: s.type || "board",
    width: Math.round(s.width || 0),
    height: Math.round(s.height || 0),
    x: Math.round(s.x || 0),
    y: Math.round(s.y || 0),
    selected: selSet.has(s.id),
    pageId: page.id,
    pageName: page.name || "Page",
  }));

  return {
    candidates: sortFrameList(candidates, "reading"),
    rawNodes: chosen,
  };
}

function scanShapesForPreflight(roots: any[]): ExportPreflight {
  const customFonts = new Set<string>();
  const systemFonts = new Set<string>();
  let maskCount = 0;
  let blurCount = 0;
  let notesCount = 0;
  let ignoredCount = 0;

  const recordFont = (fam: string | undefined) => {
    if (!fam || fam === "mixed") return;
    if (isSystemFont(fam)) systemFonts.add(fam);
    else customFonts.add(fam);
  };

  const walk = (n: any) => {
    if (!n || n.hidden) return;
    if (isIgnoredLayerName(n.name)) {
      ignoredCount++;
      return;
    }
    if (n.type === "text" && isNotesLayerName(n.name)) {
      notesCount++;
      return;
    }
    if (n.isMask === true || n.maskedGroup === true) maskCount++;
    if (hasBlurEffect(n)) blurCount++;

    if (n.type === "text") {
      try {
        if (n.fontFamily && n.fontFamily !== "mixed") {
          recordFont(n.fontFamily);
        } else if (
          typeof n.getRange === "function" &&
          typeof n.characters === "string"
        ) {
          const len = Math.min(n.characters.length, 400);
          for (let i = 0; i < len; i++) {
            const r = n.getRange(i, i + 1);
            if (r?.fontFamily && r.fontFamily !== "mixed") {
              recordFont(r.fontFamily);
            }
          }
        }
      } catch {
        // ignore font read error
      }
      return;
    }

    if (Array.isArray(n.children)) {
      for (const ch of n.children) walk(ch);
    }
  };

  for (const r of roots) walk(r);

  return {
    customFonts: Array.from(customFonts).sort(),
    systemFonts: Array.from(systemFonts).sort(),
    maskCount,
    blurCount,
    notesCount,
    ignoredCount,
  };
}

function buildFramesPayload(scope: ExportScope): PluginMessage {
  const currentPage = penpot.currentPage;
  const allPages = penpot.currentFile?.pages || (currentPage ? [currentPage] : []);
  const selSet = new Set<string>((penpot.selection || []).map((s: any) => s.id));

  let frames: FrameCandidate[] = [];
  const rawNodes: any[] = [];

  if (scope === "allPages") {
    for (const pg of allPages) {
      const { candidates, rawNodes: nodes } = collectPageCandidates(pg, selSet);
      frames.push(...candidates);
      rawNodes.push(...nodes);
    }
  } else if (currentPage) {
    const { candidates, rawNodes: nodes } = collectPageCandidates(
      currentPage,
      selSet
    );
    frames = candidates;
    rawNodes.push(...nodes);
  }

  return {
    kind: "framesList",
    pageName: currentPage?.name || "Page 1",
    pageCount: allPages.length,
    scope,
    fileName: penpot.currentFile?.name || currentPage?.name || "Presentation",
    frames,
    selectionIds: Array.from(selSet),
    preflight: scanShapesForPreflight(rawNodes),
  };
}

// ── Export: Penpot Shapes -> SlideData[] ─────────────────────────────────────

function extractTextRuns(shape: any, rawText: string): TextRun[] | undefined {
  const len = rawText.length;
  if (len === 0 || len > 5000 || typeof shape.getRange !== "function") {
    return undefined;
  }

  const isMixed =
    shape.fontFamily === "mixed" ||
    shape.fontSize === "mixed" ||
    shape.fontWeight === "mixed" ||
    shape.fontStyle === "mixed" ||
    shape.textDecoration === "mixed" ||
    shape.textTransform === "mixed" ||
    shape.fills === "mixed";

  if (!isMixed) return undefined;

  const runs: TextRun[] = [];
  let prevKey = "";

  for (let i = 0; i < len; i++) {
    let r: any = null;
    try {
      r = shape.getRange(i, i + 1);
    } catch {
      continue;
    }
    if (!r) continue;
    const family =
      typeof r.fontFamily === "string" && r.fontFamily !== "mixed"
        ? r.fontFamily
        : typeof shape.fontFamily === "string" && shape.fontFamily !== "mixed"
          ? shape.fontFamily
          : "Work Sans";
    const fontSize =
      Number(r.fontSize) ||
      (typeof shape.fontSize === "number" ? shape.fontSize : Number(shape.fontSize) || 14);
    const weight =
      r.fontWeight && r.fontWeight !== "mixed" ? r.fontWeight : shape.fontWeight;
    const bold = isBoldWeight(weight);
    const italic =
      (r.fontStyle && r.fontStyle !== "mixed" ? r.fontStyle : shape.fontStyle) ===
      "italic";
    const deco =
      r.textDecoration && r.textDecoration !== "mixed"
        ? r.textDecoration
        : shape.textDecoration;
    const underline = deco === "underline";
    const strike = deco === "line-through";
    const transform =
      r.textTransform && r.textTransform !== "mixed"
        ? r.textTransform
        : shape.textTransform;
    const fill = extractSolidFill(r.fills) || extractSolidFill(shape.fills);
    const color = fill?.color || "#000000";
    const opacity = fill?.opacity ?? 1;
    const ch = applyTextTransform(rawText[i], transform);

    const key = `${family}|${fontSize}|${bold}|${italic}|${underline}|${strike}|${color}|${opacity}`;
    if (runs.length > 0 && key === prevKey) {
      runs[runs.length - 1].text += ch;
    } else {
      runs.push({
        text: ch,
        fontSize,
        fontFamily: family,
        bold,
        italic,
        underline,
        strike,
        color,
        opacity,
      });
      prevKey = key;
    }
  }

  return runs.length > 0 ? runs : undefined;
}

function extractTextElement(
  shape: any,
  relX: number,
  relY: number,
  width: number,
  height: number,
  inheritedOpacity: number
): SlideElement | null {
  const rawText = String(shape.characters || "");
  if (!rawText.trim()) return null;

  const runs = extractTextRuns(shape, rawText);
  const firstRange =
    typeof shape.getRange === "function"
      ? (() => {
          try {
            return shape.getRange(0, Math.min(rawText.length, 1));
          } catch {
            return null;
          }
        })()
      : null;

  const baseFill =
    extractSolidFill(shape.fills) || extractSolidFill(firstRange?.fills);
  const fontSize =
    runs?.[0]?.fontSize ||
    Number(shape.fontSize) ||
    Number(firstRange?.fontSize) ||
    14;
  const fontFamily =
    runs?.[0]?.fontFamily ||
    (shape.fontFamily && shape.fontFamily !== "mixed"
      ? shape.fontFamily
      : firstRange?.fontFamily && firstRange.fontFamily !== "mixed"
        ? firstRange.fontFamily
        : "Work Sans");
  const weight =
    shape.fontWeight && shape.fontWeight !== "mixed"
      ? shape.fontWeight
      : firstRange?.fontWeight;
  const bold = runs?.[0]?.bold ?? isBoldWeight(weight);
  const italic =
    runs?.[0]?.italic ??
    ((shape.fontStyle && shape.fontStyle !== "mixed"
      ? shape.fontStyle
      : firstRange?.fontStyle) === "italic");
  const underline =
    (shape.textDecoration && shape.textDecoration !== "mixed"
      ? shape.textDecoration
      : firstRange?.textDecoration) === "underline";

  const alignMap: Record<string, "left" | "center" | "right" | "justify"> = {
    left: "left",
    center: "center",
    right: "right",
    justify: "justify",
  };
  const vAlignMap: Record<string, "top" | "middle" | "bottom"> = {
    top: "top",
    center: "middle",
    bottom: "bottom",
  };

  let lineHeightPx: number | undefined;
  const lhNum = Number(shape.lineHeight);
  if (!isNaN(lhNum) && lhNum > 0) {
    lineHeightPx = lhNum <= 4 ? lhNum * fontSize : lhNum;
  }

  const finalText =
    typeof shape.textTransform === "string" && shape.textTransform !== "mixed"
      ? applyTextTransform(rawText, shape.textTransform)
      : rawText;

  const effectiveW =
    shape.growType === "auto-width" ? Math.ceil(width * 1.15) : width;

  return {
    type: "text",
    name: shape.name || "Text",
    x: relX,
    y: relY,
    width: effectiveW,
    height,
    rotation: shape.rotation || 0,
    opacity: inheritedOpacity * (baseFill?.opacity ?? 1),
    shadow: extractDropShadow(shape),
    text: finalText,
    runs,
    fontSize,
    fontFamily,
    bold,
    italic,
    underline,
    color: baseFill?.color || runs?.[0]?.color || "#000000",
    align: alignMap[String(shape.align || "").toLowerCase()] || "left",
    verticalAlign:
      vAlignMap[String(shape.verticalAlign || "").toLowerCase()] || "top",
    lineHeight: lineHeightPx,
  };
}

function shouldOutlineText(
  txt: SlideElement,
  fontPolicy: ExportFontPolicy
): boolean {
  if (fontPolicy !== "curves_custom" && fontPolicy !== "curves_headings") {
    return false;
  }
  if (txt.type !== "text") return false;
  const families: string[] = [];
  if (txt.runs && txt.runs.length > 0) {
    for (const r of txt.runs) if (r.fontFamily) families.push(r.fontFamily);
  } else if (txt.fontFamily) {
    families.push(txt.fontFamily);
  }
  if (!families.some((f) => !isSystemFont(f))) return false;
  if (fontPolicy === "curves_custom") return true;
  const maxSize =
    txt.runs && txt.runs.length > 0
      ? Math.max(...txt.runs.map((r) => r.fontSize || txt.fontSize))
      : txt.fontSize;
  return maxSize >= 24;
}

function hasTextDescendant(shape: any): boolean {
  if (!shape || shape.hidden) return false;
  if (shape.type === "text") return true;
  if (Array.isArray(shape.children)) {
    return shape.children.some((c: any) => hasTextDescendant(c));
  }
  return false;
}

async function collectShapeElements(
  shape: any,
  boardOrigin: { x: number; y: number },
  inheritedOpacity: number,
  mode: ExportMode,
  rasterScale: number,
  fontPolicy: ExportFontPolicy,
  out: SlideElement[],
  notesOut: string[]
): Promise<void> {
  if (!shape || shape.hidden) return;
  if (isIgnoredLayerName(shape.name)) return;

  const opacity = inheritedOpacity * (shape.opacity ?? 1);
  if (opacity <= 0.001) return;

  const relX = (shape.x ?? 0) - boardOrigin.x;
  const relY = (shape.y ?? 0) - boardOrigin.y;
  const w = shape.width ?? 0;
  const h = shape.height ?? 0;
  const rot = shape.rotation ?? 0;

  if (w < 0.5 || h < 0.5) return;

  // 1. Text shapes
  if (shape.type === "text") {
    if (isNotesLayerName(shape.name)) {
      const t = String(shape.characters || "").trim();
      if (t) notesOut.push(t);
      return;
    }
    const txt = extractTextElement(shape, relX, relY, w, h, opacity);
    if (!txt) return;
    if (shouldOutlineText(txt, fontPolicy)) {
      const effScale = Math.max(2, rasterScale);
      const pngRes = await exportShapeAsPngWithDims(shape, effScale);
      if (pngRes) {
        const outW =
          pngRes.logicalWidth && pngRes.logicalWidth > 1
            ? pngRes.logicalWidth
            : w;
        const outH =
          pngRes.logicalHeight && pngRes.logicalHeight > 1
            ? pngRes.logicalHeight
            : h;
        let outX = relX;
        let outY = relY;
        const al = String(shape.align || "left").toLowerCase();
        if (al === "center") outX += (w - outW) / 2;
        else if (al === "right") outX += w - outW;
        const val = String(shape.verticalAlign || "top").toLowerCase();
        if (val === "center") outY += (h - outH) / 2;
        else if (val === "bottom") outY += h - outH;
        out.push({
          type: "image",
          name: `${shape.name || "Text"} (Outlined)`,
          x: outX,
          y: outY,
          width: outW,
          height: outH,
          opacity,
          dataUrl: pngRes.dataUrl,
          mimeType: "image/png",
        });
        return;
      }
    }
    out.push(txt);
    return;
  }

  // 2. Masked groups (without text children) — export as raster PNG to preserve clip mask
  if (
    (shape.type === "group" || shape.type === "boolean") &&
    (shape.maskedGroup === true || shape.type === "boolean") &&
    !hasTextDescendant(shape)
  ) {
    const pngRes = await exportShapeAsPngWithDims(shape, rasterScale);
    if (pngRes) {
      out.push({
        type: "image",
        name: shape.name || "Masked Group",
        x: relX,
        y: relY,
        width: w,
        height: h,
        opacity,
        dataUrl: pngRes.dataUrl,
        mimeType: "image/png",
      });
      return;
    }
  }

  // 3. Shapes with image fills or blur effects — raster PNG preserves exact crop/radius/blur
  if (hasImageFill(shape.fills) || (mode === "hybrid" && hasBlurEffect(shape))) {
    const pngRes = await exportShapeAsPngWithDims(shape, rasterScale);
    if (pngRes) {
      out.push({
        type: "image",
        name: shape.name || "Image",
        x: relX,
        y: relY,
        width: w,
        height: h,
        opacity,
        dataUrl: pngRes.dataUrl,
        mimeType: "image/png",
      });
      return;
    }
  }

  // 4. Rectangles & Nested Boards (keep children editable even when board has gradient fill!)
  if (shape.type === "rectangle" || shape.type === "board") {
    const solid = extractSolidFill(shape.fills);
    const grad = extractGradientFill(shape.fills);
    const stroke = extractPrimaryStroke(shape.strokes);
    const cornerRadius = getCornerRadius(shape);

    if (solid || grad || stroke) {
      out.push({
        type: "rect",
        name: shape.name || "Rectangle",
        x: relX,
        y: relY,
        width: w,
        height: h,
        rotation: rot || undefined,
        opacity,
        fill: solid?.color,
        fillOpacity: solid?.opacity,
        gradient: grad || undefined,
        cornerRadius,
        stroke: stroke?.color,
        strokeOpacity: stroke?.opacity,
        strokeWidth: stroke?.width,
        shadow: extractDropShadow(shape),
      });
    }

    if (shape.type === "board" && Array.isArray(shape.children)) {
      // Penpot children are ordered [bottom -> top] or [top -> bottom] depending on version;
      // iterate bottom-to-top for OOXML painter's order (parentIndex 0 = bottom).
      const kids = [...shape.children];
      for (const ch of kids) {
        await collectShapeElements(
          ch,
          boardOrigin,
          opacity,
          mode,
          rasterScale,
          fontPolicy,
          out,
          notesOut
        );
      }
    }
    return;
  }

  // 5. Ellipses
  if (shape.type === "ellipse") {
    const solid = extractSolidFill(shape.fills);
    const grad = extractGradientFill(shape.fills);
    const stroke = extractPrimaryStroke(shape.strokes);
    if (solid || grad || stroke) {
      out.push({
        type: "ellipse",
        name: shape.name || "Ellipse",
        x: relX,
        y: relY,
        width: w,
        height: h,
        rotation: rot || undefined,
        opacity,
        fill: solid?.color,
        fillOpacity: solid?.opacity,
        gradient: grad || undefined,
        stroke: stroke?.color,
        strokeOpacity: stroke?.opacity,
        strokeWidth: stroke?.width,
        shadow: extractDropShadow(shape),
      });
    }
    return;
  }

  // 6. Paths & SVG Raw Vectors
  if (shape.type === "path" || shape.type === "svg-raw") {
    if (mode === "hybrid") {
      const pngRes = await exportShapeAsPngWithDims(shape, rasterScale);
      if (pngRes) {
        out.push({
          type: "image",
          name: shape.name || "Vector",
          x: relX,
          y: relY,
          width: w,
          height: h,
          opacity,
          dataUrl: pngRes.dataUrl,
          mimeType: "image/png",
        });
        return;
      }
    }
    const svg = await exportShapeAsSvgString(shape);
    if (svg) {
      const solid = extractSolidFill(shape.fills);
      const stroke = extractPrimaryStroke(shape.strokes);
      out.push({
        type: "shape",
        name: shape.name || "Vector",
        x: relX,
        y: relY,
        width: w,
        height: h,
        rotation: rot || undefined,
        opacity,
        svg,
        fill: solid?.color,
        fillOpacity: solid?.opacity,
        stroke: stroke?.color,
        strokeOpacity: stroke?.opacity,
        strokeWidth: stroke?.width,
        noFill: !solid,
        shadow: extractDropShadow(shape),
      });
    }
    return;
  }

  // 7. Generic Groups / Containers — recurse into children
  if (Array.isArray(shape.children) && shape.children.length > 0) {
    for (const ch of shape.children) {
      await collectShapeElements(
        ch,
        boardOrigin,
        opacity,
        mode,
        rasterScale,
        fontPolicy,
        out,
        notesOut
      );
    }
  }
}

async function extractSlideFromBoard(
  board: any,
  index: number,
  options: ExportOptions
): Promise<SlideData> {
  const width = Math.max(1, board.width || 960);
  const height = Math.max(1, board.height || 540);
  const origin = { x: board.x || 0, y: board.y || 0 };

  // Visual mode: whole board as crisp PNG
  if (options.mode === "visual") {
    const pngRes = await exportShapeAsPngWithDims(
      board,
      options.rasterScale || 2
    );
    return {
      index,
      name: board.name || `Slide ${index + 1}`,
      width,
      height,
      background: "#FFFFFF",
      elements: pngRes
        ? [
            {
              type: "image",
              name: board.name || `Slide ${index + 1}`,
              x: 0,
              y: 0,
              width,
              height,
              dataUrl: pngRes.dataUrl,
              mimeType: "image/png",
            },
          ]
        : [],
    };
  }

  const bgSolid = extractSolidFill(board.fills);
  const bgGrad = extractGradientFill(board.fills);
  const elements: SlideElement[] = [];
  const notesList: string[] = [];

  if (Array.isArray(board.children) && board.children.length > 0) {
    for (const child of board.children) {
      await collectShapeElements(
        child,
        origin,
        1,
        options.mode,
        options.rasterScale || 2,
        options.fontPolicy || "keep",
        elements,
        notesList
      );
    }
  } else {
    // Standalone top-level shape (not a board with children)
    await collectShapeElements(
      board,
      origin,
      1,
      options.mode,
      options.rasterScale || 2,
      options.fontPolicy || "keep",
      elements,
      notesList
    );
  }

  return {
    index,
    name: board.name || `Slide ${index + 1}`,
    width,
    height,
    background: bgSolid?.color || "#FFFFFF",
    backgroundGradient: bgGrad || undefined,
    elements,
    notes: notesList.length > 0 ? notesList.join("\n\n") : undefined,
  };
}

// ── Import: SlideData -> Native Penpot Boards & Shapes ───────────────────────

let importOrigin: { x: number; y: number } | null = null;
let importedBoards: any[] = [];
let importedSubstitutions = new Map<string, string>();
let importedElementTotal = 0;

function resolvePenpotFont(family: string | undefined): {
  fontFamily: string;
  substitutedFrom?: string;
} {
  const clean = (family || "Work Sans").trim();
  const genericMap: Record<string, string> = {
    "sans-serif": "Work Sans",
    serif: "Georgia",
    monospace: "JetBrains Mono",
  };
  const mapped = genericMap[clean.toLowerCase()] || clean;
  try {
    const found =
      penpot.fonts?.findByName?.(mapped) ||
      penpot.fonts?.findByName?.(clean);
    if (found) {
      return { fontFamily: found.name || mapped };
    }
  } catch {
    // ignore
  }
  if (mapped.toLowerCase() === "work sans" || mapped.toLowerCase() === "inter") {
    return { fontFamily: mapped };
  }
  return { fontFamily: "Work Sans", substitutedFrom: clean };
}

function checkFontAvailability(families: string[]): FontSubstitution[] {
  const subs: FontSubstitution[] = [];
  const seen = new Set<string>();
  for (const raw of families) {
    const clean = (raw || "").trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    const res = resolvePenpotFont(clean);
    if (res.substitutedFrom) {
      subs.push({ requested: res.substitutedFrom, used: res.fontFamily });
    }
  }
  return subs;
}

function angleToGradientCoords(angleDeg = 0): {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
} {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * 0.5;
  const dy = Math.sin(rad) * 0.5;
  return {
    startX: 0.5 - dx,
    startY: 0.5 - dy,
    endX: 0.5 + dx,
    endY: 0.5 + dy,
  };
}

function buildFills(el: {
  fill?: string;
  fillOpacity?: number;
  gradient?: GradientFill;
  opacity?: number;
}): any[] {
  if (el.gradient && el.gradient.stops.length >= 2) {
    const g = el.gradient;
    const coords =
      g.type === "radial"
        ? { startX: 0.5, startY: 0.5, endX: 1, endY: 0.5 }
        : angleToGradientCoords(g.angle ?? 0);
    return [
      {
        fillOpacity: el.opacity ?? 1,
        fillColorGradient: {
          type: g.type === "radial" ? "radial" : "linear",
          ...coords,
          width: 1,
          stops: g.stops.map((st) => ({
            color: st.color,
            offset: Math.max(0, Math.min(1, st.position / 100)),
            opacity: st.opacity ?? 1,
          })),
        },
      },
    ];
  }
  if (el.fill) {
    return [
      {
        fillColor: el.fill,
        fillOpacity: (el.fillOpacity ?? 1) * (el.opacity ?? 1),
      },
    ];
  }
  return [];
}

function applyShadow(shape: any, shadow?: ShadowEffect, scale = 1): void {
  if (!shadow) return;
  try {
    shape.shadows = [
      {
        style: "drop-shadow",
        offsetX: shadow.offsetX * scale,
        offsetY: shadow.offsetY * scale,
        blur: shadow.blurRadius * scale,
        spread: 0,
        color: { color: shadow.color, opacity: shadow.opacity },
      },
    ];
  } catch {
    // ignore
  }
}

async function createElement(
  el: SlideElement,
  offsetX: number,
  offsetY: number,
  scale: number
): Promise<any> {
  const x = offsetX + el.x * scale;
  const y = offsetY + el.y * scale;
  const w = Math.max(1, el.width * scale);
  const h = Math.max(1, el.height * scale);

  switch (el.type) {
    case "rect": {
      const rect = penpot.createRectangle();
      if (!rect) return null;
      rect.name = el.name || "Rectangle";
      rect.x = x;
      rect.y = y;
      rect.resize(w, h);
      const fills = buildFills(el);
      if (fills.length > 0) rect.fills = fills as any;
      if (el.cornerRadius) rect.borderRadius = el.cornerRadius * scale;
      if (el.rotation) rect.rotation = el.rotation;
      if (el.stroke && el.strokeWidth) {
        try {
          rect.strokes = [
            {
              strokeColor: el.stroke,
              strokeOpacity: el.strokeOpacity ?? 1,
              strokeWidth: el.strokeWidth * scale,
              strokeAlignment: "center" as any,
            },
          ];
        } catch {
          // ignore
        }
      }
      if (el.opacity !== undefined && el.opacity < 1) {
        try {
          (rect as any).opacity = el.opacity;
        } catch {
          // ignore
        }
      }
      applyShadow(rect, el.shadow, scale);
      return rect;
    }

    case "ellipse": {
      const ell = penpot.createEllipse();
      if (!ell) return null;
      ell.name = el.name || "Ellipse";
      ell.x = x;
      ell.y = y;
      ell.resize(w, h);
      const fills = buildFills(el);
      if (fills.length > 0) ell.fills = fills as any;
      if (el.rotation) ell.rotation = el.rotation;
      if (el.stroke && el.strokeWidth) {
        try {
          ell.strokes = [
            {
              strokeColor: el.stroke,
              strokeOpacity: el.strokeOpacity ?? 1,
              strokeWidth: el.strokeWidth * scale,
              strokeAlignment: "center" as any,
            },
          ];
        } catch {
          // ignore
        }
      }
      if (el.opacity !== undefined && el.opacity < 1) {
        try {
          (ell as any).opacity = el.opacity;
        } catch {
          // ignore
        }
      }
      applyShadow(ell, el.shadow, scale);
      return ell;
    }

    case "text": {
      const fullText =
        el.runs && el.runs.length > 0
          ? el.runs.map((r) => r.text).join("")
          : el.text;
      if (!fullText) return null;

      const txt = penpot.createText(fullText);
      if (!txt) return null;
      txt.name = el.name || "Text";
      txt.x = x + (el.paddingLeft || 0) * scale;
      txt.y = y + (el.paddingTop || 0) * scale;
      try {
        txt.growType = "fixed";
        txt.resize(
          Math.max(10, w - ((el.paddingLeft || 0) + (el.paddingRight || 0)) * scale),
          Math.max(10, h - ((el.paddingTop || 0) + (el.paddingBottom || 0)) * scale)
        );
      } catch {
        // ignore
      }
      if (el.rotation) txt.rotation = el.rotation;

      const baseFont = resolvePenpotFont(el.fontFamily);
      if (baseFont.substitutedFrom) {
        importedSubstitutions.set(baseFont.substitutedFrom, baseFont.fontFamily);
      }

      try {
        txt.fontFamily = baseFont.fontFamily;
        txt.fontSize = String(Math.max(6, Math.round(el.fontSize * scale * 10) / 10));
        txt.fontWeight = el.bold ? "700" : el.fontWeight || "400";
        if (el.italic) txt.fontStyle = "italic";
        if (el.underline) txt.textDecoration = "underline";
        if (el.align) txt.align = el.align as any;
        if (el.verticalAlign) {
          txt.verticalAlign =
            el.verticalAlign === "middle" ? "center" : (el.verticalAlign as any);
        }
        if (el.lineHeight && el.lineHeight > 0) {
          const mult =
            el.lineHeight > 4
              ? Math.round((el.lineHeight / Math.max(6, el.fontSize)) * 100) / 100
              : el.lineHeight;
          txt.lineHeight = String(mult);
        }
        txt.fills = [{ fillColor: el.color || "#000000", fillOpacity: el.opacity ?? 1 }];
      } catch {
        // ignore base style error
      }

      // Apply mixed rich-text runs via getRange(start, end)
      if (el.runs && el.runs.length > 1 && typeof txt.getRange === "function") {
        let cursor = 0;
        for (const run of el.runs) {
          const len = run.text.length;
          if (len > 0) {
            try {
              const range = txt.getRange(cursor, cursor + len);
              if (range) {
                if (run.fontFamily) {
                  const rf = resolvePenpotFont(run.fontFamily);
                  if (rf.substitutedFrom) {
                    importedSubstitutions.set(rf.substitutedFrom, rf.fontFamily);
                  }
                  range.fontFamily = rf.fontFamily;
                }
                if (run.fontSize) {
                  range.fontSize = String(
                    Math.max(6, Math.round(run.fontSize * scale * 10) / 10)
                  );
                }
                if (run.bold !== undefined) {
                  range.fontWeight = run.bold ? "700" : "400";
                }
                if (run.italic !== undefined) {
                  range.fontStyle = run.italic ? "italic" : "normal";
                }
                if (run.underline) range.textDecoration = "underline";
                else if (run.strike) range.textDecoration = "line-through";
                if (run.color) {
                  range.fills = [
                    {
                      fillColor: run.color,
                      fillOpacity: (run.opacity ?? 1) * (el.opacity ?? 1),
                    },
                  ];
                }
              }
            } catch {
              // ignore range error
            }
          }
          cursor += len;
        }
      }

      applyShadow(txt, el.shadow, scale);
      return txt;
    }

    case "image": {
      if (!el.dataUrl) return null;
      try {
        const imgData = await penpot.uploadMediaUrl(
          el.name || "image",
          el.dataUrl
        );
        if (imgData) {
          const rect = penpot.createRectangle();
          if (!rect) return null;
          rect.name = el.name || "Image";
          rect.x = x;
          rect.y = y;
          rect.resize(w, h);
          rect.fills = [{ fillOpacity: el.opacity ?? 1, fillImage: imgData } as any];
          if (el.rotation) rect.rotation = el.rotation;
          applyShadow(rect, el.shadow, scale);
          return rect;
        }
      } catch (err) {
        console.warn("[penpot-io] uploadMediaUrl failed:", el.name, err);
      }
      return null;
    }

    case "shape": {
      try {
        const shape = penpot.createShapeFromSvg(el.svg);
        if (!shape) return null;
        shape.name = el.name || "Shape";
        shape.x = x + (shape.x || 0);
        shape.y = y + (shape.y || 0);
        if (el.rotation) shape.rotation = el.rotation;

        const applyStyle = (target: any) => {
          try {
            if (el.noFill) {
              target.fills = [];
            } else if (el.fill || el.gradient) {
              const fills = buildFills(el);
              if (fills.length > 0) target.fills = fills;
            }
            if (el.stroke && el.strokeWidth) {
              target.strokes = [
                {
                  strokeColor: el.stroke,
                  strokeOpacity: el.strokeOpacity ?? 1,
                  strokeWidth: el.strokeWidth * scale,
                  strokeAlignment: "center",
                },
              ];
            }
            if (el.opacity !== undefined && el.opacity < 1) {
              target.opacity = el.opacity;
            }
            if (el.glow) {
              target.shadows = [
                {
                  style: "drop-shadow",
                  offsetX: 0,
                  offsetY: 0,
                  blur: el.glow.radius,
                  spread: el.glow.radius * 0.3,
                  color: { color: el.glow.color, opacity: el.glow.opacity },
                },
              ];
            }
          } catch {
            // ignore
          }
        };

        applyStyle(shape);
        if (Array.isArray((shape as any).children)) {
          for (const ch of (shape as any).children) applyStyle(ch);
        }
        return shape;
      } catch (err) {
        console.warn("[penpot-io] createShapeFromSvg failed:", el.name, err);
        return null;
      }
    }

    case "line":
    case "connector": {
      try {
        const lx1 = el.x * scale;
        const ly1 = el.y * scale;
        const lx2 = el.x2 * scale;
        const ly2 = el.y2 * scale;
        const minX = Math.min(lx1, lx2);
        const minY = Math.min(ly1, ly2);
        const sw = Math.max(2, Math.abs(lx2 - lx1) + 4);
        const sh = Math.max(2, Math.abs(ly2 - ly1) + 4);
        const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(sw)}" height="${Math.round(sh)}"><line x1="${Math.round(lx1 - minX + 2)}" y1="${Math.round(ly1 - minY + 2)}" x2="${Math.round(lx2 - minX + 2)}" y2="${Math.round(ly2 - minY + 2)}" stroke="${el.stroke}" stroke-width="${Math.max(1, el.strokeWidth * scale)}" /></svg>`;
        const shape = penpot.createShapeFromSvg(svgStr);
        if (shape) {
          shape.name = el.name || "Line";
          shape.x = offsetX + minX - 2;
          shape.y = offsetY + minY - 2;
          return shape;
        }
      } catch {
        // ignore
      }
      return null;
    }

    case "group": {
      const kids: any[] = [];
      for (const child of el.children) {
        const created = await createElement(child, offsetX, offsetY, scale);
        if (created) {
          if (Array.isArray(created)) kids.push(...created);
          else kids.push(created);
        }
      }
      if (kids.length > 0) {
        try {
          const grp = penpot.group(kids);
          if (grp) {
            grp.name = el.name || "Group";
            return grp;
          }
        } catch {
          // ignore
        }
        return kids;
      }
      return null;
    }

    default:
      return null;
  }
}

async function importSingleSlide(
  slide: SlideData,
  positionIndex: number,
  options: ImportOptions
): Promise<number> {
  const page = penpot.currentPage;
  if (!page) return 0;

  const s = options.scale || 1;
  let boardWidth = (slide.width || 960) * s;
  let boardHeight = (slide.height || 540) * s;
  let innerOffsetX = 0;
  let innerOffsetY = 0;

  if (options.boardSize && options.boardSize !== "original") {
    const [bwStr, bhStr] = options.boardSize.split("x");
    const bw = parseInt(bwStr, 10);
    const bh = parseInt(bhStr, 10);
    if (!isNaN(bw) && !isNaN(bh)) {
      boardWidth = bw;
      boardHeight = bh;
      innerOffsetX = (boardWidth - (slide.width || 960) * s) / 2;
      innerOffsetY = (boardHeight - (slide.height || 540) * s) / 2;
    }
  }

  const startX = importOrigin?.x ?? 0;
  const startY = importOrigin?.y ?? 0;
  let slideX = startX;
  let slideY = startY;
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

  const createdShapes: any[] = [];
  let totalElements = 0;

  // Create elements in OOXML order (bottom -> top)
  for (const el of slide.elements) {
    try {
      const created = await createElement(
        el,
        slideX + innerOffsetX,
        slideY + innerOffsetY,
        s
      );
      if (created) {
        const list = Array.isArray(created) ? created : [created];
        for (const item of list) {
          createdShapes.push(item);
          totalElements++;
        }
      }
    } catch (err) {
      console.warn("[penpot-io] Element creation failed:", el.name, err);
    }
  }

  // Create background rect if image or gradient (solid color goes directly onto board fill)
  let bgShape: any = null;
  if (slide.backgroundImage) {
    try {
      const imgData = await penpot.uploadMediaUrl("bg", slide.backgroundImage);
      if (imgData) {
        const r = penpot.createRectangle();
        if (r) {
          r.name = "Background";
          r.x = slideX + innerOffsetX;
          r.y = slideY + innerOffsetY;
          r.resize((slide.width || 960) * s, (slide.height || 540) * s);
          r.fills = [{ fillOpacity: 1, fillImage: imgData } as any];
          bgShape = r;
          totalElements++;
        }
      }
    } catch {
      // ignore
    }
  }

  if (options.createFrames !== false) {
    const board = penpot.createBoard();
    if (board) {
      board.name = slide.name || `Slide ${positionIndex + 1}`;
      board.x = slideX;
      board.y = slideY;
      board.resize(boardWidth, boardHeight);
      board.clipContent = true;

      if (slide.backgroundGradient) {
        board.fills = buildFills({ gradient: slide.backgroundGradient }) as any;
      } else if (slide.background) {
        board.fills = [{ fillColor: slide.background, fillOpacity: 1 }];
      } else {
        board.fills = [{ fillColor: "#FFFFFF", fillOpacity: 1 }];
      }

      // Append children to board (background image first if present, then elements)
      if (bgShape) board.appendChild(bgShape);
      for (const sh of createdShapes) {
        board.appendChild(sh);
      }
      importedBoards.push(board);
    }
  } else if (createdShapes.length > 0) {
    const all = bgShape ? [bgShape, ...createdShapes] : createdShapes;
    const grp = penpot.group(all);
    if (grp) {
      grp.name = slide.name || `Slide ${positionIndex + 1}`;
      importedBoards.push(grp);
    }
  }

  importedElementTotal += totalElements;
  return totalElements;
}

function computeNonOverlappingOrigin(
  slideW: number,
  slideH: number
): { x: number; y: number } {
  const existing = getTopLevelPageShapes(penpot.currentPage);
  if (existing.length > 0) {
    let maxX = -Infinity;
    let minY = Infinity;
    for (const s of existing) {
      const sx = s.x || 0;
      const sy = s.y || 0;
      const sw = s.width || 0;
      if (sx + sw > maxX) maxX = sx + sw;
      if (sy < minY) minY = sy;
    }
    if (isFinite(maxX) && isFinite(minY)) {
      return { x: Math.round(maxX + 160), y: Math.round(minY) };
    }
  }
  try {
    const vc = penpot.viewport.center;
    return {
      x: Math.round(vc.x - slideW / 2),
      y: Math.round(vc.y - slideH / 2),
    };
  } catch {
    return { x: 0, y: 0 };
  }
}

// ── Plugin Bootstrap & Event Listeners ───────────────────────────────────────

declare const __PLUGIN_BASE__: string;
const PLUGIN_BASE = typeof __PLUGIN_BASE__ === "string" ? __PLUGIN_BASE__ : "/";

let activeScope: ExportScope = "currentPage";

// Base prefix is injected at build time via PLUGIN_BASE (e.g. "/", "/penpot-io/", "/plugins/io/")
// because Penpot resolves plugin UI/code/icon paths relative to the manifest host origin.
penpot.ui.open("Penpot IO", `${PLUGIN_BASE}index.html?theme=${penpot.theme}`, {
  width: 380,
  height: 610,
});

penpot.on("themechange", (newTheme: string) => {
  sendToUI({ kind: "themechange", theme: newTheme });
});

penpot.on("selectionchange", () => {
  sendToUI(buildFramesPayload(activeScope));
});

penpot.on("pagechange", () => {
  sendToUI(buildFramesPayload(activeScope));
});

penpot.ui.onMessage<UIMessage>((message) => {
  if (!message || typeof message !== "object") return;

  if (message.kind === "ready" || message.kind === "refreshFrames") {
    if (message.scope) activeScope = message.scope;
    sendToUI(buildFramesPayload(activeScope));
    return;
  }

  if (message.kind === "checkFonts") {
    const subs = checkFontAvailability(message.families || []);
    sendToUI({ kind: "fontsChecked", substitutions: subs });
    return;
  }

  if (message.kind === "startExport") {
    (async () => {
      try {
        const opts = message.options;
        const allPages =
          penpot.currentFile?.pages ||
          (penpot.currentPage ? [penpot.currentPage] : []);
        const idSet = new Set(opts.frameIds);

        const targetBoards: any[] = [];
        for (const pg of allPages) {
          for (const sh of getTopLevelPageShapes(pg)) {
            if (idSet.has(sh.id)) targetBoards.push(sh);
          }
        }

        if (targetBoards.length === 0) {
          sendToUI({
            kind: "exportError",
            error: "No matching boards selected for export.",
          });
          return;
        }

        // Preserve requested order
        const orderIndex = new Map<string, number>();
        opts.frameIds.forEach((id, idx) => orderIndex.set(id, idx));
        targetBoards.sort(
          (a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0)
        );

        const slides: SlideData[] = [];
        for (let i = 0; i < targetBoards.length; i++) {
          const b = targetBoards[i];
          sendToUI({
            kind: "exportProgress",
            current: i + 1,
            total: targetBoards.length,
            label: `Extracting ${b.name || `Slide ${i + 1}`}…`,
          });
          const slide = await extractSlideFromBoard(b, i, opts);
          slides.push(slide);
        }

        sendToUI({
          kind: "exportData",
          slides,
          fileName: opts.fileName || "presentation.pptx",
        });
      } catch (err) {
        sendToUI({
          kind: "exportError",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return;
  }

  if (message.kind === "startImport") {
    importedBoards = [];
    importedSubstitutions = new Map();
    importedElementTotal = 0;
    const s = message.options?.scale || 1;
    importOrigin = computeNonOverlappingOrigin(
      (message.slideWidth || 960) * s,
      (message.slideHeight || 540) * s
    );
    sendToUI({ kind: "importReady" });
    return;
  }

  if (message.kind === "importSlide") {
    const { slide, slideNum, totalSlides, offsetIndex, options } = message;
    let undoId: any;
    try {
      undoId = penpot.history.undoBlockBegin();
    } catch {
      // ignore
    }
    (async () => {
      try {
        const count = await importSingleSlide(slide, offsetIndex, options);
        sendToUI({
          kind: "slideImported",
          slideNum,
          totalSlides,
          elementCount: count,
          success: true,
        });
      } catch (err) {
        sendToUI({
          kind: "slideImported",
          slideNum,
          totalSlides,
          elementCount: 0,
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (undoId) {
          try {
            penpot.history.undoBlockFinish(undoId);
          } catch {
            // ignore
          }
        }
      }
    })();
    return;
  }

  if (message.kind === "finishImport") {
    try {
      if (importedBoards.length > 0) {
        penpot.selection = importedBoards;
        penpot.viewport.zoomIntoView(importedBoards);
      }
    } catch {
      // ignore
    }
    const subs: FontSubstitution[] = Array.from(
      importedSubstitutions.entries()
    ).map(([requested, used]) => ({ requested, used }));
    sendToUI({
      kind: "importDone",
      slideCount: importedBoards.length,
      elementCount: importedElementTotal,
      substitutedFonts: subs,
    });
    sendToUI(buildFramesPayload(activeScope));
  }
});
