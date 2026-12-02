# Penpot IO

> Export Penpot boards to editable PowerPoint (`.pptx`). Import PowerPoint & PDF into Penpot. 100% client-side.

![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/badge/version-0.9.0-green)
![Penpot](https://img.shields.io/badge/Penpot-plugin-0D9488)
![Privacy](https://img.shields.io/badge/processing-100%25%20local-0F172A)

Open-source plugin for **Penpot** providing bidirectional conversion between Penpot boards and **PowerPoint (`.pptx`)** / **PDF (`.pdf`)** directly inside your browser — with zero external servers or file uploads.

## Features (`v0.9.0`)

### Export (Penpot → `.pptx`)
- **Multi-page board picker**: export from **Current Page** or **All Pages** with page grouping headers, individual board checkboxes, and automatic selection sync.
- **Pre-flight Check & Font Policy**: scans boards before export for non-system fonts, masks, blurs, `#notes`, and `#ignore` layers, offering:
  - **Keep Editable** — preserve original font names;
  - **Outline Headings (≥24px)** — render large non-system headings as crisp `2x` PNGs with exact `IHDR` glyph proportions while keeping body text editable;
  - **Outline All Custom** — outline all non-system fonts while keeping system fonts (`Arial`, `Calibri`, `Helvetica`) editable;
  - **Substitute System Font** — automatically map custom fonts to `Arial`, `Calibri`, or `Helvetica`.
- **Layer naming conventions**:
  - Name any text layer `#notes` (or `[notes]`) to export it into **PowerPoint Speaker Notes** (omitted from visual slide);
  - Prefix any helper guide, grid, or annotation with `#ignore` (or `[ignore]`) to exclude it from export.
- **Three export modes**:
  - **Hybrid (Recommended)** — keeps text (including mixed rich-text runs), shapes, rotations, and gradient card child text editable while rasterizing complex paths, cropped photos, and masks at `2x` PNG (opaque gradient slide backgrounds compress to compact JPEG).
  - **Editable** — converts shapes and SVG paths (`customGeometry`) into native PowerPoint elements.
  - **Visual** — renders each board as a pixel-perfect `2x`/`3x` PNG slide.
- **Slide sizing & ordering**: `Original`, `16:9 Wide`, or `4:3 Std`; `Row → Col` reading order, `Canvas Tree`, or `Name (A–Z)`.

### Import (`.pptx` / `.pdf` → Penpot)
- **Editable PowerPoint (`.pptx`) import**: parses OOXML slides, master/layout backgrounds, theme color modifiers (`lumMod`/`tint`/`shade`), linear & radial gradients with exact angles, shadows, glows, native shapes, groups, tables, connectors, mixed rich-text runs (`getRange`), images, and EMF/WMF metafiles (`emf-converter v2`).
- **Pre-import Font Check**: checks `.pptx` fonts against `penpot.fonts` before clicking Import and highlights fonts that will fall back to `Work Sans`.
- **Encrypted file support**: decrypts password-protected `.pptx` (ECMA-376 Standard & Agile via `cfb` + Web Crypto) and password-protected `.pdf` files locally.
- **PDF (`.pdf`) import**:
  - **Raster (`2x`)** — crisp `2x` render without text doubling, plus optional **Overlay editable text layers** toggle.
  - **Vector Curves** — extracts editable SVG paths + standalone raster XObjects + grouped editable text with exact PDF colors (plus optional raster background).
- **Canvas layout**: **Horizontal Row**, **Grid (3 Cols)**, or **Vertical Column**, custom gap, scale (`1x`/`1.5x`/`2x`), board size (`Original`, `1920×1080`, `1280×720`), non-overlapping placement, and mid-import **Cancel**.

### Native Penpot Design System
- Built directly on `@penpot/plugin-styles` tokens (`Work Sans`, native Dark `#18181a` + Mint `#7efff5` and Light `#ffffff` + Violet `#6911d4` themes with live `themechange` sync).
- Zero hardcoded domains: relative `manifest.json` works identically on GitHub Pages, Penpot Plugin Hub, self-hosted Penpot instances, and `localhost`.

## Installation

### From Penpot Plugin Hub / GitHub Pages

1. Open Penpot → **Plugin Manager** (`Ctrl+Alt+P`).
2. Paste the manifest URL:
   ```
   https://pom6i4.github.io/penpot-io/manifest.json
   ```
3. Click **Install** → **Allow** → **Open**.

### Self-Hosted Penpot

1. Build the plugin with your hosting subpath (default is `/`):
   ```bash
   PLUGIN_BASE=/plugins/io/ npm run build
   ```
2. Copy the contents of `dist/` into your Penpot static plugins directory (`/plugins/io/`).
3. Install `https://your-penpot-domain.com/plugins/io/manifest.json` in **Plugin Manager**.

> **Updating:** Penpot caches `manifest.json` and `plugin.js` at install time. After deploying a new version, uninstall and reinstall the plugin in Plugin Manager.

### Local Development

```bash
git clone https://github.com/pom6i4/penpot-io.git
cd penpot-io
npm install
npm run typecheck
npm run serve
```

Install `http://localhost:4402/manifest.json` in Penpot Plugin Manager.

## Architecture & Store Publishing

- Technical architecture: [doc/architecture.md](doc/architecture.md)
- Penpot Plugin Hub submission checklist & assets: [doc/store-submission.md](doc/store-submission.md)

## License

[MIT](LICENSE) © Roman Kuligin
