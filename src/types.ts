/**
 * types.ts — Shared types between UI and plugin sandbox.
 */

/** Message from UI → Plugin: import slides */
export interface ImportMessage {
    kind: "import";
    slides: SlideData[];
    options: ImportOptions;
}

/** Message from Plugin → UI: result */
export interface ResultMessage {
    kind: "result";
    success: boolean;
    slideCount: number;
    elementCount: number;
    error?: string;
}

/** Message from Plugin → UI: theme change */
export interface ThemeMessage {
    kind: "themechange";
    theme: string;
}

export type PluginMessage = ImportMessage | ResultMessage | ThemeMessage;

/** A parsed slide ready for Penpot */
export interface SlideData {
    index: number;
    width: number;   // px
    height: number;  // px
    elements: SlideElement[];
    background?: string; // hex color
}

export type SlideElement =
    | RectElement
    | TextElement
    | ImageElement
    | ShapeElement
    | LineElement;

interface BaseElement {
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number; // degrees
}

export interface RectElement extends BaseElement {
    type: "rect";
    fill: string;
    cornerRadius?: number;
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
    bold?: boolean;
    italic?: boolean;
}

export interface ImageElement extends BaseElement {
    type: "image";
    dataUrl: string; // base64 data URL
    mimeType: string;
}

export interface ShapeElement extends BaseElement {
    type: "shape";
    svg: string; // raw SVG string
}

export interface LineElement extends BaseElement {
    type: "line";
    x2: number;
    y2: number;
    stroke: string;
    strokeWidth: number;
}

export interface ImportOptions {
    slideSpacing: number;     // px between slides
    layout: "horizontal" | "vertical" | "grid";
    createFrames: boolean;    // wrap each slide in a frame
    scale: number;            // 1.0 = original size
}
