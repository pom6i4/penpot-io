# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] — Known Issues & Roadmap

### 🐛 Known Issues (discovered during testing with complex PPTX)

#### P1 — Hidden layout/master elements rendered visibly
- **Problem**: Shapes in Slide Layout with `cNvPr hidden="1"` are imported instead of being skipped
- **Example**: "TRACKER", "Unit of measure" labels from slideLayout23 appear on Slide 2
- **Root cause**: `parseSpTreeElements()` and `parseShapeElement()` do not check the `hidden` attribute on `cNvPr`
- **Fix**: Add `if (cNvPr?.getAttribute("hidden") === "1") continue;` filter

#### P2 — Template placeholder text from Layout/Master
- **Problem**: Non-placeholder shapes in Slide Layout (Footnote, Source, AutoShape with "Title Unit of measure") are imported as visible content, but in PowerPoint they serve as template hints that are typically overridden or invisible
- **Example**: "1 Сноска", "Источник: Анализ...", "Title Unit of measure" appear on Slide 2
- **Root cause**: These shapes have no `<p:ph>` placeholder tag but contain template text (e.g., "Click to edit Master title style", "Сноска") that PowerPoint hides by default
- **Fix**: Filter layout shapes that contain known template patterns ("Click to edit", "Сноска", "Источник:") OR that have names matching common template naming conventions ("Footnote", "Source", "On-page tracker")

#### P3 — Slide number placeholder text
- **Problem**: `<p:ph type="sldNum">` renders as "‹#›" literal text instead of actual page number
- **Fix**: Detect `sldNum` placeholder type and substitute with actual slide index

#### P4 — EMF/WMF vector graphics not supported
- **Problem**: Logos and vector graphics embedded as EMF/WMF (Windows Metafile) are skipped
- **Status**: Requires compiling `libemf2svg` (C library) to WebAssembly via Emscripten
- **Workaround**: Users should manually add logos as PNG/SVG

#### P5 — custGeom shapes with incorrect fill/opacity
- **Problem**: Some custom geometry shapes from master/layout render with incorrect fill colors or missing transparency (gray artifacts on Slide 1 background)
- **Root cause**: Master shapes may inherit fill from theme (`schemeClr`) which is not fully resolved
- **Fix**: Implement theme color resolution chain (scheme → theme → layout → slide override)

#### P6 — Compound vector letters broken (ТЕХНОДИНАМИКА)
- **Problem**: Letters with holes (О, Д, А) are composed of 2+ custGeom shapes in a sub-group. Inner cutout shape renders as separate stroke, breaking the letter appearance
- **Example**: "ТЕХНОДИНАМИКА" on Slide 1 — each letter is a `Полилиния: фигура` with `noFill` + stroke (`schemeClr bg1 lumMod 75%`) + glow (`#3F8DA6` 40%). Letters with holes are `grpSp` containing 2 shapes
- **Root cause**: Sub-groups flatten each child into independent SVG shapes. The inner shape (cutout) should form a compound path with the outer shape using `fill-rule: evenodd` or should be combined into a single `<path>` element
- **Fix**: When a group contains only custGeom shapes that are all noFill+stroke, combine their paths into a single SVG with compound path (M...Z M...Z) and apply `fill-rule: evenodd`

### 🗺️ Roadmap (next priorities)

1. **v0.4.2** — Filter hidden elements & template placeholders (P1, P2, P3) + compound vector letters (P6)
2. **v0.4.3** — Theme color resolution for master/layout shapes (P5)
3. **v0.5.0** — EMF/WMF → SVG via WASM (P4)
4. **v0.5.x** — Export improvements: custGeom round-trip, gradient export
5. **v0.6.0** — Animation metadata preservation (slide transitions)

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

