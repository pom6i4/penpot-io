# Changelog

All notable changes to **Penpot IO** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.9.0] - 2026-12-03

### Added
- **Multi-page Export (`Current Page` / `All Pages`)**: board selector with page grouping headers, individual checkboxes, selection sync (`selectionchange` / `pagechange`), and sorting (`Row → Col`, `Canvas Tree`, `Name`).
- **Three Export Modes**: `Hybrid` (editable text + `2x` PNG for complex paths/masks/crops), `Editable` (native shapes + SVG `customGeometry`), and `Visual` (pixel-perfect PNG slides), plus `Original` / `16:9 Wide` / `4:3 Std` slide sizing.
- **Export Pre-flight Check & Font Policy**: scans boards for non-system fonts, masks, blurs, `#notes`, and `#ignore` layers; offers `Keep Editable`, `Outline Headings (≥24px)` (with exact PNG `IHDR` glyph dimensions), `Outline All Custom`, and `Substitute System Font` (`Arial` / `Calibri` / `Helvetica`).
- **Designer Layer Conventions**: `#notes` / `[notes]` text layers export to PowerPoint Speaker Notes; `#ignore` / `[ignore]` layers are skipped automatically.
- **Mixed Rich-Text Runs**: extracts multi-style runs via `Text.getRange(i, i + 1)` on export and restores per-run styles via `getRange(start, end)` on `.pptx` import.
- **Pre-import Font Check**: verifies parsed `.pptx` font families against `penpot.fonts` before clicking Import.
- **Penpot Plugin Hub Assets & CI**: added Matte Clay 3D `400×400` icon (`assets/icon-400.png`), `1390×724` Hub cover (`assets/cover-1390x724.png`), `public/icon.png`, GitHub Pages workflow (`.github/workflows/pages.yml`), and `doc/store-submission.md`.

### Changed
- **Native Penpot Design System UI**: rebuilt interface on `@penpot/plugin-styles` tokens (`Work Sans`, Dark `#18181a` + Mint `#7efff5` / Light `#ffffff` + Violet `#6911d4`), single `38px` tab bar (`Export` | `Import`), `28px` inspector controls with custom SVG chevrons, and sticky `Pre-flight` footer strip.
- **Portable Relative Manifest**: replaced hardcoded URLs in `public/manifest.json` and `src/plugin.ts` with relative paths (`plugin.js`, `icon.png`, `?theme=`) so one build works identically on GitHub Pages, Penpot Plugin Hub, self-hosted instances, and localhost.
- **Compact Gradient Export**: linear/radial gradients render cleanly via Canvas (compact `0.92` JPEG for opaque slide backgrounds, transparent PNG for rounded/elliptical shapes) while keeping child text inside gradient boards editable.
- **Upgraded `emf-converter` to `v2.0.4`** and removed unused `jsdom` runtime dependency.

### Fixed
- **PDF Vector Curves & Raster**: unified English UI, clean `Raster (2x)` without text doubling (plus optional text overlay), `MockPath2D` unwrapping fix, and exact CTM color tracking for grouped PDF text.
- **Non-overlapping Canvas Import**: imported boards now place cleanly to the right of existing page content and auto-focus via `penpot.viewport.zoomIntoView`.

## [0.8.0] - 2026-04-15

### Fixed
- **PDF/AI white rectangle overlay**: prevented `background: "#FFFFFF"` from covering PDF layers; refactored `bgShape` stacking order.
- **PDF vector mode canvas stubs**: added `roundRect`, `createConicGradient`, `drawFocusIfNeeded`, `getContextAttributes`, `strokeText`, and `globalCompositeOperation` stubs for `pdfjs-dist 5.x`.
- **Raster text column merging**: tightened horizontal merge threshold from `2.5×` to `0.8×` font size.

## [0.7.3] - 2026-04-15

### Changed
- **PDF pure vector mode** and embedded raster XObject interception (`drawImage`).

## [0.7.2] - 2026-04-15

### Fixed
- **PDF re-parse detached ArrayBuffer crash**: pass `buffer.slice(0)` to `pdf.js` `getDocument()`.

## [0.7.1] - 2026-04-15

### Fixed
- Bundled `pdf.js` worker cleanly, native PDF text color extraction, and adaptive render scale cap (`min(2, 4096/maxDim)`).

## [0.7.0] - 2026-04-11

### Added
- Complex multi-path SVG `customGeometry` export to PPTX including cubic Bezier arc approximation.

## [0.6.0] - 2026-04-11

### Added
- Pure-JS EMF/WMF metafile conversion and PDF text-to-curves mode.

## [0.5.0] - 2026-04-10

### Fixed
- Template placeholder filtering, dynamic slide number substitution, and ECMA-376 Agile AES-CBC decryption fallback.

## [0.4.0] - 2026-04-07

### Added
- OOXML table parsing, Master/Layout decorative shape inheritance, glow effects, and explicit `noFill` transparency handling.
