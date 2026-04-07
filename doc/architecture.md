# Penpot IO — Architecture

## Overview

Penpot IO is a Penpot plugin for importing PPTX (PowerPoint) and PDF files and exporting Penpot boards to PPTX. All processing happens **client-side** — no server required.

## File Structure

```
src/
├── plugin.ts         # Penpot plugin API bridge (creates Penpot shapes)
├── pptx-parser.ts    # PPTX → SlideData parser (extracts shapes, text, images)
├── pdf-parser.ts     # PDF → SlideData parser (pdf.js)
├── crypto.ts         # ECMA-376 decryption (password-protected PPTX)
├── export-pptx.ts    # Penpot → PPTX export (PptxGenJS)
├── types.ts          # TypeScript interfaces (SlideData, elements, effects)
└── main.ts           # UI entry point (tabs, dropzone, options)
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
- ⚠️ EMF/WMF: skipped (no browser parser)
- ⚠️ think-cell data: skipped

### Export (Penpot → PPTX)
- ✅ Shapes, text, images, lines, groups
- ✅ Shadows, fills, strokes, rounded corners
