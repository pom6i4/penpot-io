# Penpot IO — Architecture

## Overview

Penpot IO is a Penpot plugin for importing PPTX (PowerPoint) and PDF files and exporting Penpot boards to PPTX. All processing happens **client-side** — no server required.

## File Structure

```
src/
├── plugin.ts          # Penpot plugin API bridge (creates Penpot shapes)
├── pptx-parser.ts     # PPTX → SlideData parser (extracts shapes, text, images)
├── pptx-exporter.ts   # Penpot → PPTX export (PptxGenJS)
├── pdf-parser.ts      # PDF → SlideData parser (pdf.js, ?url worker, adaptive scale)
├── office-crypto.ts   # ECMA-376 decryption (password-protected PPTX)
├── emf-parser.ts      # EMF/WMF → SVG (emf-converter + canvas2svg)
├── types.ts           # TypeScript interfaces (SlideData, elements, effects)
└── main.ts            # UI entry point (tabs, dropzone, options)
```

## Data Flow

```
PPTX File → JSZip → pptx-parser.ts → SlideData[] → plugin.ts → Penpot API
                                                                    ↓
                                                              Shapes on canvas
```

### Import Pipeline

1. **Unzip** — JSZip extracts PPTX (which is a ZIP of XML files)
2. **Parse XML** — DOMParser reads slide XML, relationships, themes
3. **Extract elements** — each shape/text/image becomes a `SlideElement`
4. **Create in Penpot** — plugin.ts maps each element to Penpot API calls

### Key Design Decisions

#### API-First Styling (v0.4.1)
Penpot's `createShapeFromSvg()` infers fills/strokes from SVG attributes, often overriding intended styles. Solution: treat SVG shapes as "containers" and apply fills/strokes **programmatically** via Penpot API after creation.

```
SVG string → createShapeFromSvg() → shape object
                                        ↓
                              shape.fills = [...]     ← explicit override
                              shape.strokes = [...]   ← explicit override
```

#### Effect Mapping
OOXML effects don't map 1:1 to Penpot. Current mapping:

| OOXML Effect | SVG Implementation | Penpot Fallback |
|---|---|---|
| `outerShdw` | — | `shadow` property |
| `glow` | `<filter>` with feGaussianBlur+feColorMatrix | `shadow` with zero offset |
| `noFill` | `fill="none"` | `shape.fills = []` |

## OOXML Parsing Details

### Color Resolution

Colors in OOXML come from multiple sources (priority order):
1. **Explicit** — `<a:srgbClr val="FF0000"/>`
2. **Theme** — `<a:schemeClr val="accent1"/>` → resolved via theme XML
3. **Preset** — `<a:prstClr val="white"/>` → built-in color names
4. **Group fill** — `<a:grpFill/>` → inherited from parent group's fill

Color modifiers applied in order: `lumMod` → `lumOff` → `tint` → `shade` → `satMod` → `alpha`

### Custom Geometry (custGeom)

Complex shapes (maps, logos, decorative elements) use `<a:custGeom>` with path commands:
- `moveTo`, `lnTo`, `cubicBezTo`, `quadBezTo`, `arcTo`, `close`
- Path coordinates have their own coordinate system (scaled to shape dimensions)
- Multiple `<a:path>` elements in `<a:pathLst>` are joined into a single SVG `d` attribute

### Group Hierarchy

Groups use a nested coordinate system:
```
grpSpPr/xfrm:
  off/ext  = position/size on slide (or parent group)
  chOff/chExt = child coordinate space

Child shape position = grpPos + (childPos - chOff) × (grpSize / chSize)
```

### Shape Type Priority

```
1. custGeom → SVG path (with fill/stroke/glow)
2. prstGeom → mapped to rect/ellipse/line/connector
3. Text body → extracted with font/color/alignment
4. Image (blipFill) → base64 data URL
5. Table (graphicFrame > tbl) → grid of rect+text elements
```

## Supported Features

### Import (PPTX → Penpot)
- ✅ Shapes: rect, ellipse, custom geometry, freeform
- ✅ Text: font, size, weight, italic, color, alignment, padding
- ✅ Images: PNG, JPEG, WDP (best-effort), TIFF
- ✅ Fills: solid, linear gradient, radial gradient
- ✅ Strokes: color, width
- ✅ Effects: shadow (outerShdw), glow
- ✅ Groups: nested groups with coordinate transformation
- ✅ Tables: cell grid with fills and text
- ✅ Backgrounds: solid and gradient
- ✅ Layout/Master: decorative non-placeholder shapes
- ✅ Color modifiers: lumMod, lumOff, tint, shade, satMod
- ✅ Password-protected files (ECMA-376 Standard & Agile)
- ✅ EMF/WMF: parsed via Pure JS shim to SVG data URLs
- ⚠️ think-cell data: skipped

### Export (Penpot → PPTX)
- ✅ Shapes, text, images, lines, groups
- ✅ Shadows, fills, strokes, rounded corners

## PDF Parser Design

### Worker Setup
pdf.js is configured via Vite `?url` import so the worker is bundled as a hashed static asset — prevents path resolution failures in production with `base: './'`:
```typescript
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
```

### Two Rendering Modes

| Mode | Trigger | Output | Use case |
|------|---------|--------|----------|
| **Raster** | `textAsCurves = false` | PNG image + editable text elements | General PDFs |
| **Vector Curves** | `textAsCurves = true` (experimental) | SVG paths via canvas2svg | Font-heavy designs |

### Adaptive Scale
Both modes use `min(2, 4096 / maxDimension)` to prevent OOM on large formats (A0, architectural drawings) while maintaining 2x quality on standard sizes.

### Text Color Extraction
Text color is read from pdf.js native `TextItem.color [R, G, B]` (0–255). Falls back to `#000000` if not available.

## Future Vector Formats Strategy

To make the plugin more universal while adhering to the **client-side only** architecture, the following vector formats have been categorized by implementation feasibility:

### 🟢 Native / Simple Formats
These formats have standard parsing libraries available for JavaScript, or their structure maps easily to SVG/Canvas.
- **SVG**: Native support in all design tools.
- **PPTX**: Supported (Current). Easy XML structure (`pptx-parser`).
- **Sketch**: ZIP archive of JSON. Very straightforward to parse natively if needed.
- **PDF & AI**: Supported (Current). Through `pdf.js`'s experimental `SVGGraphics` compiler, these files are translated into full raw vector paths (SVG) running fully client-side. Since Adobe Illustrator (`.ai`) files contain an embedded PDF stream when saved with "PDF Compatibility", they can also be fully parsed as vectors without Acrobat or Illustrator installed.

### 🟡 Feasible but Complex (Requires WASM or heavy libraries)
- **DXF**: 2D standard. Feasible using `dxf-parser`. Maps well to paths.
- **DWG**: Proprietary binary format. Requires compiling `libredwg` to WebAssembly (`libredwg-web`). High bundle size cost, but technically runs in-browser.
- **Figma (.fig)**: Custom binary "Kiwi" schema limit extraction. The only stable route is using the exact Figma REST API (which requires an auth token) to fetch the JSON tree.

### 🔴 Impossible Client-Side (Requires Backend)
- **CorelDRAW (.cdr)**: Heavily proprietary. No solid JS library exists. Only `libcdr` (C++) works, making it impossible pure client-side without spinning up a heavy WASM converter or backend service.
- **ArchiCAD (.pln)**: Proprietary 3D BIM database format. Cannot be parsed by simple vector parsers. Often requires full ArchiCAD API or server-side conversion to DXF first.
- **AI (without PDF Compat)**: Raw `.ai` files are proprietary binary blobs completely different from standard PDF. Parsing them directly in pure JS is impossible without reverse-engineering Adobe format undocumented schema.
