## [0.7.2] - 2026-04-15
### Fixed
- **PDF re-parse crash (detached ArrayBuffer)**: Switching the "Import text as curves" toggle after initial load caused a fatal `Cannot perform 'Construct' on a detached ArrayBuffer` error. Root cause: pdf.js transfers the raw `ArrayBuffer` to its Web Worker thread (detaching the original). Fix: `parsePdf` now calls `buffer.slice(0)` to pass a copy to `getDocument()`, leaving the caller's `fileBuffer` intact for subsequent re-parses.

## [0.7.1] - 2026-04-15
### Fixed
- **PDF worker setup**: Switched from `new URL(..., import.meta.url)` to Vite `?url` import for `pdfjs-dist/build/pdf.worker.min.mjs`. Worker is now bundled as a hashed static asset — fixes potential path resolution failures in production with `base: './'`.
- **Text color extraction**: PDF text elements now read native color from `TextItem.color [R, G, B]` (pdf.js API) instead of hardcoded `#000000`. Colored text in PDFs is preserved correctly.
- **Adaptive render scale**: Raster and Vector modes now cap scale at `min(2, 4096/maxDimension)` — prevents OOM on very large page formats (A0, architectural drawings).
- **Vector mode scale consistency**: Vector Curves mode now uses the same adaptive scale formula as Raster mode (was hardcoded `scale: 1`).
- **TypeScript**: Added `/// <reference types="vite/client" />` to `env.d.ts` for proper `?url` import typing.
- **Code quality**: Added WORKAROUND comments on `canvas2svg` any-casts per project coding standards.


### Added
- **Complex Custom Geometry Export to PPTX (v0.7.0)**: Overhauled the PPTX export pipeline to support complex multi-path SVG geometries natively!
- Replaced basic `extractSinglePath` extraction with robust `DOMParser`-based `extractAllPaths`.
- Supports SVG primitive mapping (`<rect>`, `<circle>`, `<ellipse>`, `<line>`, `<polygon>`, `<polyline>`) directly into native PowerPoint continuous paths.
- Developed a mathematical approximation utility to convert SVG `A/a` elliptical arcs into native PptxGenJS `<C>` Cubic Bezier sequences, allowing accurate translation of rounded borders, donut charts, and sophisticated vector shapes.

## [0.6.1] - 2026-04-11
### Added
- **Text-to-Curves for PDF & AI**: Added a UI toggle option to intercept PDF vector rendering paths, compiling text natively to scalable raw string geometries instead of image-rasterized overlays using `canvas2svg`!

## [0.6.0] - 2026-04-11
- **EMF/WMF Vectors**: Added 100% client-side Pure JS engine (`emf-converter` + `canvas2svg`) to perfectly extract embedded EMF/WMF metafiles from PPTX files into infinitely scalable native SVG objects.


## [0.5.1] - 2026-04-10
### Fixed
- Fixed Agile Encryption decryption (`AES-CBC` NoPadding fallback logic in Web Crypto API) to properly support password-protected PPTX files.

# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] — Known Issues & Roadmap

### 🐛 Known Issues (discovered during testing with complex PPTX)

#### P4 — EMF/WMF vector graphics not supported
- **Problem**: Logos and vector graphics embedded as EMF/WMF (Windows Metafile) are skipped
- **Status**: Requires compiling `libemf2svg` (C library) to WebAssembly via Emscripten
- **Workaround**: Users should manually add logos as PNG/SVG

### 🗺️ Roadmap (next priorities)

1. **v0.6.0** — EMF/WMF → SVG via WASM (P4)
2. **v0.7.0** — Export improvements: custGeom round-trip, gradient export
3. **v0.8.0** — Animation metadata preservation (slide transitions)

---

## [0.5.0] - 2026-04-10

### Fixed
- **Template placeholders (P2)** — Enhanced detection and filtering of layout helper blocks ("Сноска", "Источник", dates). This fixes an issue where the text segments were split across elements by joining text nodes reliably before pattern matching.
- **Slide numbers enumeration (P3)** — Dynamic substitution logic now robustly matches both `‹#›` and `<#>` XML permutations, reliably stripping the raw tags and inserting the corresponding slide index.

---

## [0.4.3] - 2026-04-10

### Fixed
- **Hidden elements (P1)** — Elements with `cNvPr hidden="1"` on layouts, masters, and slides are now correctly skipped during import.
- **Theme Color Resolution (P5)** — master/layout/slide elements without explicit fills/strokes will now correctly fallback to the document `<p:style>` references (e.g., `schemeClr`).
- **SVG Gradient Artifacts (P5)** — When parsing custom `SVG` output that resolves to a generic `Group` in Penpot, `solidFills` and `gradients` are now correctly propagated to all parsed child elements.
- **Compound vector letters (P6)** — Addressed compound letters (e.g., "О", "Д", "А" containing nested subpaths) by processing `grpSp` and calculating `evenodd` `fill-rule` to subtract center holes.

---

## [0.4.1] - 2026-04-07

### Fixed
- **SVG rendering override** — Penpot's `createShapeFromSvg` was inferring fills/strokes from SVG attributes, causing `noFill` shapes to render as white. Now fills/strokes are explicitly applied via the Penpot API after shape creation
- **Transparent shapes** — shapes with `noFill` now have `shape.fills = []` to ensure full transparency in Penpot (map outlines, decorative borders)

### Added
- **Glow effect support** — `effectLst > glow` is now parsed from PPTX shapes (radius, color, opacity). Applied as:
  - SVG `<filter>` with `feGaussianBlur + feColorMatrix + feMerge` for accurate rendering
  - Penpot shadow with zero offset + blur as fallback
  - Automatic SVG viewport padding to prevent glow clipping
- **GlowEffect type** — new interface in `types.ts` with `color`, `opacity`, `radius` properties
- **parseGlow()** — new parser function extracting glow data from OOXML `effectLst` elements
- **ShapeElement metadata** — extended with `fill`, `gradient`, `stroke`, `strokeWidth`, `noFill`, `opacity`, `glow` for explicit API-driven styling

## [0.4.0] - 2026-04-07

### Added
- **Table parsing** — `graphicFrame` elements containing `<a:tbl>` are now parsed into cell rects + text, with proper column widths, row heights, cell fills, gridSpan support, and text alignment
- **Layout/Master shape inheritance** — decorative non-placeholder shapes from Slide Layouts and Slide Masters are now imported behind slide content (fixes missing backgrounds, logos, and decorative elements from templates)
- **graphicFrame handling** — graphicFrame elements are now processed in the main parsing loop; think-cell metadata is explicitly skipped
- **parseSpTreeElements helper** — reusable function to parse shapes from any spTree (slide, layout, master) with proper relationship resolution

## [0.3.1] - 2026-04-07

### Fixed
- **noFill detection** — shapes with `<a:noFill/>` are now correctly skipped instead of rendering as white artifacts
- **grpFill inheritance** — freeform shapes using `<a:grpFill/>` now inherit fill color from parent group (fixes Russia map rendering)
- **parseFill scoping** — fill detection now checks only direct children of `spPr`, preventing false matches from nested `ln` elements
- **Color modifiers** — full support for OOXML color transforms: `lumMod`, `lumOff`, `tint`, `shade`, `satMod` (fixes incorrect stroke/fill colors)

### Added
- **WDP/TIFF image support** — `.wdp` (JPEG XR) and `.tiff` images now loaded as best-effort (478 media files in test PPTX)
- **Text body padding** — `bodyPr` margins (`lIns/tIns/rIns/bIns`) now applied to text positioning
- **Stroke-only custom geometry** — shapes with noFill but visible stroke now rendered correctly
- **Skipped format summary** — aggregated log message for unsupported media formats (EMF, GLB) instead of per-file spam
- **HSL/RGB color utilities** — `hexToRgb`, `rgbToHex`, `rgbToHsl`, `hslToRgb` for accurate color manipulation

## [0.3.0] - 2026-04-07

### Added
- **PPTX Export** — export Penpot boards to PowerPoint (.pptx) via PptxGenJS
  - Rectangles, ellipses, text, images, lines, groups
  - Shadows, fills, strokes, rounded corners
  - Automatic slide sizing from board dimensions
- **Improved PPTX parser** — significantly enhanced import fidelity:
  - Gradient fills (linear and radial with multi-stop support)
  - Shadow effects (outer shadows with blur, offset, direction)
  - Ellipse/oval shapes (parsed as native Penpot ellipses)
  - Group shapes (grpSp) with child element flattening
  - Font family extraction from text runs
  - Italic text detection
  - Stroke parsing (color, width) for outlined shapes
  - Rounded rectangle corner radius
  - Shape opacity/transparency
  - Background gradient support
- **Tab-based UI** — Import and Export on separate tabs
- **Export workflow** — select boards → click Export → download .pptx
- Dependency: `pptxgenjs` for PPTX generation

### Changed
- UI refactored with tab navigation (Import / Export)
- Version bumped to 0.3.0


## [0.2.0] - 2026-04-07

### Added
- PDF import — client-side parsing via pdf.js (page rendering + text extraction)
- Password-protected file support:
  - PPTX: ECMA-376 Standard & Agile Encryption decryption via Web Crypto API
  - PDF: native pdf.js password support
- Password input UI with unlock button (Enter key support)
- Dependency: `cfb` for OLE2/CFB container parsing

### Changed
- Unified file validation with magic byte checks (ZIP for PPTX, OLE2 for encrypted)
- Dropzone now accepts `.pptx` and `.pdf` formats
- Version bumped to 0.2.0

## [0.1.0] - 2026-04-07

### Added
- Initial release
- PPTX import — client-side parsing via JSZip
- Shapes: rectangles with fills, strokes
- Text: font size, weight, color, alignment
- Images: embedded via base64
- Slide backgrounds
- Layout options: horizontal, vertical, grid
- Scale and spacing controls
- Dark/light theme support
- Penpot plugin manifest

