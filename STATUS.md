# Penpot IO — Project Status

## Current State

- **Latest Release**: `v0.9.0` (2026-12-03)
- **Status**: Production-ready, native Penpot Design System UI (`@penpot/plugin-styles`), prepared for GitHub Pages and Penpot Plugin Hub (`penpot.app/plugins`)
- **Public Manifest URL (GitHub Pages)**: `https://pom6i4.github.io/penpot-io/manifest.json`
- **Store Assets**: `assets/icon-400.png` (`400×400`), `assets/cover-1390x724.png` (`1390×724`), `public/icon.png` (`128×128`)

## Completed Milestones

- `v0.4.0`–`v0.7.x` — OOXML `.pptx` parser (tables, masters/layouts, gradients, shadows, glows, color modifiers, ECMA-376 encryption), EMF/WMF converter, PDF `Raster` & `Vector Curves`, `customGeometry` SVG export
- `v0.8.0` — Layer z-order fixes, `pdfjs-dist 5.x` canvas compatibility stubs, tighter column text merging
- `v0.9.0` — Full Export overhaul (`Current Page` / `All Pages`, `Hybrid` / `Editable` / `Visual`, `Pre-flight` + 4 font policies + `IHDR` outlined headings, `#notes` Speaker Notes & `#ignore` layers, mixed rich-text runs, compact JPEG gradient backgrounds), Pre-import `checkFonts`, native `@penpot/plugin-styles` Dark/Light UI, portable relative manifest, GitHub Pages workflow, and Penpot Plugin Hub store assets

## Backlog / Next Ideas

- Optional selective page range input for large `.pdf` imports (e.g., `1-5, 10`)
- Table export from Penpot Flex/Grid auto-layout boards
- Automated unit tests for OOXML run parsing and gradient angle math
