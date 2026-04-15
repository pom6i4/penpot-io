/**
 * types.ts — Shared types between UI and plugin sandbox.
 */

/** Message from UI → Plugin: import slides */
export interface ImportMessage {
    kind: "import";
    slides: SlideData[];
    options: ImportOptions;
}

/** Message from UI → Plugin: export boards */
export interface ExportMessage {
    kind: "export";
}

/** Message from Plugin → UI: result */
export interface ResultMessage {
    kind: "result";
    success: boolean;
    slideCount: number;
    elementCount: number;
    error?: string;
}

/** Message from Plugin → UI: export data */
export interface ExportDataMessage {
    kind: "exportData";
    slides: SlideData[];
    fileName: string;
}

/** Message from Plugin → UI: theme change */
export interface ThemeMessage {
    kind: "themechange";
    theme: string;
}

/** Message from UI → Plugin: start progressive import */
export interface StartImportMessage {
    kind: "startImport";
    slideWidth?: number;
    slideHeight?: number;
    scale?: number;
}

/** Message from Plugin → UI: import ready */
export interface ImportReadyMessage {
    kind: "importReady";
}

/** Message from UI → Plugin: import single slide */
export interface ImportSlideMessage {
    kind: "importSlide";
    slide: SlideData;
    slideNum: number;
    totalSlides: number;
    options: ImportOptions;
    offsetIndex?: number;
}

/** Message from Plugin → UI: single slide imported */
export interface SlideImportedMessage {
    kind: "slideImported";
    slideNum: number;
    totalSlides: number;
    elementCount: number;
    success: boolean;
    error?: string;
}

export type PluginMessage =
    | ImportMessage
    | ExportMessage
    | ResultMessage
    | ExportDataMessage
    | ThemeMessage
    | StartImportMessage
    | ImportReadyMessage
    | ImportSlideMessage
    | SlideImportedMessage;

/** A parsed slide ready for Penpot */
export interface SlideData {
    index: number;
    width: number;   // px
    height: number;  // px
    elements: SlideElement[];
    background?: string; // hex color
    backgroundGradient?: GradientFill;
    backgroundImage?: string; // data URL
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

interface BaseElement {
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number; // degrees
    opacity?: number;  // 0-1
    shadow?: ShadowEffect;
    glow?: GlowEffect;
}

export interface GradientStop {
    color: string;
    position: number; // 0-100
    opacity?: number;
}

export interface GradientFill {
    type: "linear" | "radial";
    angle?: number;  // degrees, for linear
    stops: GradientStop[];
}

export interface ShadowEffect {
    color: string;
    opacity: number;   // 0-1
    blurRadius: number; // px
    offsetX: number;    // px
    offsetY: number;    // px
}

export interface GlowEffect {
    color: string;
    opacity: number;  // 0-1
    radius: number;   // px
}

export interface RectElement extends BaseElement {
    type: "rect";
    fill?: string;
    gradient?: GradientFill;
    cornerRadius?: number;
    stroke?: string;
    strokeWidth?: number;
}

export interface EllipseElement extends BaseElement {
    type: "ellipse";
    fill?: string;
    gradient?: GradientFill;
    stroke?: string;
    strokeWidth?: number;
}

export interface TextElement extends BaseElement {
    type: "text";
    text: string;
    fontSize: number;
    fontWeight: string;
    fontFamily?: string;
    color: string;
    align?: "left" | "center" | "right";
    verticalAlign?: "top" | "middle" | "bottom";
    bold?: boolean;
    italic?: boolean;
    lineHeight?: number; // multiplier, e.g. 1.2
    paddingTop?: number;
    paddingRight?: number;
    paddingBottom?: number;
    paddingLeft?: number;
}

export interface ImageElement extends BaseElement {
    type: "image";
    dataUrl: string; // base64 data URL
    mimeType: string;
}

export interface ShapeElement extends BaseElement {
    type: "shape";
    svg: string; // raw SVG string
    fill?: string;
    gradient?: GradientFill;
    stroke?: string;
    strokeWidth?: number;
    noFill?: boolean;  // explicitly no fill (transparent)
}

export interface LineElement extends BaseElement {
    type: "line";
    x2: number;
    y2: number;
    stroke: string;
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
    strokeWidth: number;
    headEnd?: "arrow" | "diamond" | "oval" | "none";
    tailEnd?: "arrow" | "diamond" | "oval" | "none";
}

export interface ImportOptions {
    slideSpacing: number;     // px between slides
    layout: "horizontal" | "vertical" | "grid";
    createFrames: boolean;    // wrap each slide in a frame
    scale: number;            // 1.0 = original size
    textAsCurves?: boolean;   // Convert Text to Paths (PDF)
    boardSize?: string;       // "original" or "1920x1080" etc
}
