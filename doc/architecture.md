# Penpot IO Architecture

## 1. Dual-Context Runtime

Penpot plugins run across two isolated contexts communicating via `postMessage`:

1. **Penpot SES Sandbox (`src/plugin.ts` → `dist/plugin.js`)**
   - Full access to the Penpot document tree via the global `penpot` Plugin API (`@penpot/plugin-types`).
   - Launched using a portable relative UI entry (`penpot.ui.open("Penpot IO", `?theme=${penpot.theme}`, { width: 380, height: 610 })`) so one build runs identically on GitHub Pages, Penpot Plugin Hub, self-hosted instances, and localhost.
   - **Live Document Sync**: listens to `themechange`, `selectionchange`, and `pagechange` events.
   - **Export Extraction**:
     - Scans top-level boards across `penpot.currentPage` (`currentPage`) or `penpot.currentFile.pages` (`allPages`).
     - Runs a non-destructive `scanShapesForPreflight` pass detecting non-system vs PowerPoint-safe system fonts (including mixed ranges via `getRange`), masks (`isMask` / `maskedGroup`), blur effects, `#notes`, and `#ignore` layers.
     - Recursively extracts shapes in `Hybrid`, `Editable`, or `Visual` modes:
       - Extracts mixed rich-text runs via `Text.getRange(i, i + 1)` when properties are `'mixed'`.
       - Computes linear gradient angles from `Math.atan2(endY - startY, endX - startX)` and preserves editable child text inside gradient boards.
       - Applies `fontPolicy` (`keep`, `curves_headings`, `curves_custom`, `substitute`); when outlining headings via `shape.export({ type: "png", scale })`, reads exact rendered glyph dimensions from the PNG `IHDR` header (`parsePngDimensions`) to prevent horizontal stretching.
       - Exports masked groups, image fills (preserving exact crop & corner radius), and blur shapes via `shape.export({ type: "png", scale })`.
       - Routes `#notes` / `[notes]` text shapes to `SlideData.notes` and skips `#ignore` / `[ignore]` shapes.
   - **Progressive Import**:
     - Probes font availability synchronously via `penpot.fonts.findByName` (`checkFonts`) before import starts.
     - Creates boards slide-by-slide at a non-overlapping canvas origin clear of existing page shapes (`horizontal` / `vertical` / `grid`, optional `1920×1080` or `1280×720` target board sizes) inside `penpot.history.undoBlockBegin/Finish`.
     - Restores mixed rich-text runs via `txt.getRange(start, end)`, exact gradient angles (`angleToGradientCoords`), shadows, glows, SVG shapes (`createShapeFromSvg`), bitmap images (`uploadMediaUrl`), and focuses the viewport via `penpot.viewport.zoomIntoView`.

2. **UI Iframe (`index.html` + `src/main.ts` + `src/ui.css` → `dist/index.html`, `dist/index.js`, `dist/assets/`)**
   - Built directly on `@penpot/plugin-styles/styles.css` (`Work Sans`, Dark `#18181a` + Mint `#7efff5` and Light `#ffffff` + Violet `#6911d4` tokens) with live `data-theme` synchronization.
   - **PPTX Export (`src/pptx-exporter.ts`)**: generates OOXML `.pptx` archives via `PptxGenJS`, encodes opaque gradient backgrounds as compact `0.92` JPEG (~10–30 KB) and rounded/elliptical gradients as transparent PNG, emits `slide.addNotes` for Speaker Notes, and converts SVG paths to native `customGeometry`.
   - **PPTX / PDF Import**:
     - `src/pptx-parser.ts` — OOXML parser (`JSZip` + XML DOM, masters/layouts, theme color modifiers, per-run rich text, tables, shapes, connectors, groups).
     - `src/office-crypto.ts` — local ECMA-376 Standard & Agile decryption (`cfb` + Web Crypto).
     - `src/emf-parser.ts` — EMF/WMF metafile conversion via `emf-converter v2`.
     - `src/pdf-parser.ts` — `pdfjs-dist v5` with inline Blob Web Worker (`Raster 2x` + optional text overlay, and `Vector Curves` via `canvas2svg` + `MockPath2D` unwrapping + CTM text color tracking).

## 2. Message Protocol (`src/types.ts`)

| Direction | Message `kind` | Purpose |
|-----------|----------------|---------|
| UI → Sandbox | `ready` / `refreshFrames` | Request board list (`currentPage` / `allPages`) and `ExportPreflight` |
| UI → Sandbox | `startExport` | Extract selected boards with `ExportOptions` |
| UI → Sandbox | `checkFonts` | Check `.pptx` font availability via `penpot.fonts` prior to import |
| UI → Sandbox | `startImport` | Compute non-overlapping origin and reset import session |
| UI → Sandbox | `importSlide` | Create one board + child shapes inside a single undo block |
| UI → Sandbox | `finishImport` | Select imported boards, `zoomIntoView`, report substituted fonts |
| Sandbox → UI | `themechange` | Live Dark/Light theme sync |
| Sandbox → UI | `framesList` | Page metadata, board candidates, selection IDs, `ExportPreflight` |
| Sandbox → UI | `exportProgress` / `exportData` / `exportError` | Export progress and extracted `SlideData[]` |
| Sandbox → UI | `fontsChecked` | Pre-import font fallback warning list |
| Sandbox → UI | `importReady` / `slideImported` / `importDone` / `importError` | Progressive per-slide acknowledgements and final report |
