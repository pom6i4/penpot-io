/**
 * types.ts — Shared message protocol and slide data models for Penpot IO.
 */

export type ExportMode = "hybrid" | "editable" | "visual";
export type SlideSizePreset = "original" | "16x9" | "4x3";
export type SortOrder = "reading" | "canvas" | "name";
export type ExportScope = "currentPage" | "allPages";
export type ExportFontPolicy =
  | "keep"
  | "curves_headings"
  | "curves_custom"
  | "substitute";

export interface ExportPreflight {
  customFonts: string[];
  systemFonts: string[];
  maskCount: number;
  blurCount: number;
  notesCount: number;
  ignoredCount: number;
}

export interface FrameCandidate {
  id: string;
  name: string;
  type: string;
  width: number;
  height: number;
  x: number;
  y: number;
  selected: boolean;
  pageId: string;
  pageName: string;
}

export interface ExportOptions {
  frameIds: string[];
  mode: ExportMode;
  slideSize: SlideSizePreset;
  sortOrder: SortOrder;
  rasterScale: number;
  fileName: string;
  scope?: ExportScope;
  fontPolicy?: ExportFontPolicy;
  fallbackFont?: string;
}

export interface ImportOptions {
  slideSpacing: number;
  layout: "horizontal" | "vertical" | "grid";
  createFrames: boolean;
  scale: number;
  boardSize?: "original" | "1920x1080" | "1280x720";
  textAsCurves?: boolean;
  overlayText?: boolean;
  withBackground?: boolean;
}

export interface FontSubstitution {
  requested: string;
  used: string;
}

export interface GradientStop {
  color: string;
  position: number;
  opacity?: number;
}

export interface GradientFill {
  type: "linear" | "radial";
  angle?: number;
  stops: GradientStop[];
}

export interface ShadowEffect {
  color: string;
  opacity: number;
  blurRadius: number;
  offsetX: number;
  offsetY: number;
}

export interface GlowEffect {
  color: string;
  opacity: number;
  radius: number;
}

export interface TextRun {
  text: string;
  fontSize?: number;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  opacity?: number;
  charSpacing?: number;
}

interface BaseElement {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  opacity?: number;
  shadow?: ShadowEffect;
  glow?: GlowEffect;
}

export interface RectElement extends BaseElement {
  type: "rect";
  fill?: string;
  fillOpacity?: number;
  gradient?: GradientFill;
  cornerRadius?: number;
  stroke?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
}

export interface EllipseElement extends BaseElement {
  type: "ellipse";
  fill?: string;
  fillOpacity?: number;
  gradient?: GradientFill;
  stroke?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
}

export interface TextElement extends BaseElement {
  type: "text";
  text: string;
  runs?: TextRun[];
  fontSize: number;
  fontFamily?: string;
  fontWeight?: string;
  color: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "middle" | "bottom";
  lineHeight?: number;
  charSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
}

export interface ImageElement extends BaseElement {
  type: "image";
  dataUrl: string;
  mimeType: string;
}

export interface ShapeElement extends BaseElement {
  type: "shape";
  svg: string;
  fill?: string;
  fillOpacity?: number;
  gradient?: GradientFill;
  stroke?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
  noFill?: boolean;
}

export interface LineElement extends BaseElement {
  type: "line";
  x2: number;
  y2: number;
  stroke: string;
  strokeOpacity?: number;
  strokeWidth: number;
}

export interface GroupElement extends BaseElement {
  type: "group";
  children: SlideElement[];
}

export interface ConnectorElement extends BaseElement {
  type: "connector";
  x2: number;
  y2: number;
  stroke: string;
  strokeOpacity?: number;
  strokeWidth: number;
  headEnd?: "arrow" | "diamond" | "oval" | "none";
  tailEnd?: "arrow" | "diamond" | "oval" | "none";
}

export type SlideElement =
  | RectElement
  | EllipseElement
  | TextElement
  | ImageElement
  | ShapeElement
  | LineElement
  | GroupElement
  | ConnectorElement;

export interface SlideData {
  index: number;
  name?: string;
  width: number;
  height: number;
  elements: SlideElement[];
  background?: string;
  backgroundGradient?: GradientFill;
  backgroundImage?: string;
  notes?: string;
}

// ── UI -> Sandbox Messages ───────────────────────────────────────────────────

export type UIMessage =
  | { kind: "ready"; scope?: ExportScope }
  | { kind: "refreshFrames"; scope?: ExportScope }
  | { kind: "startExport"; options: ExportOptions }
  | { kind: "checkFonts"; families: string[] }
  | {
      kind: "startImport";
      slideWidth: number;
      slideHeight: number;
      options: ImportOptions;
    }
  | {
      kind: "importSlide";
      slide: SlideData;
      slideNum: number;
      totalSlides: number;
      offsetIndex: number;
      options: ImportOptions;
    }
  | { kind: "finishImport" };

// ── Sandbox -> UI Messages ───────────────────────────────────────────────────

export type PluginMessage =
  | { kind: "themechange"; theme: string }
  | {
      kind: "framesList";
      pageName: string;
      pageCount: number;
      scope: ExportScope;
      fileName: string;
      frames: FrameCandidate[];
      selectionIds: string[];
      preflight: ExportPreflight;
    }
  | { kind: "exportProgress"; current: number; total: number; label: string }
  | { kind: "exportData"; slides: SlideData[]; fileName: string }
  | { kind: "exportError"; error: string }
  | { kind: "fontsChecked"; substitutions: FontSubstitution[] }
  | { kind: "importReady" }
  | {
      kind: "slideImported";
      slideNum: number;
      totalSlides: number;
      elementCount: number;
      success: boolean;
      error?: string;
    }
  | {
      kind: "importDone";
      slideCount: number;
      elementCount: number;
      substitutedFonts: FontSubstitution[];
    }
  | { kind: "importError"; error: string };
