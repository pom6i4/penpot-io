# Penpot IO

> Import PowerPoint & PDF into Penpot. Export Penpot boards to PowerPoint. All client-side.

![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/badge/version-0.7.1-green)
![Penpot](https://img.shields.io/badge/Penpot-plugin-teal)

## Features

### Import

- **PPTX** — full client-side PowerPoint parser (no server needed)
  - Shapes: rectangles, ellipses, custom geometry (custGeom), freeform paths
  - Text: font family, size, weight, italic, color, alignment, padding
  - Images: PNG, JPEG, WDP (best-effort), TIFF
  - Fills: solid, linear gradient, radial gradient
  - Strokes: color, width
  - Effects: shadow (outerShdw), glow (effectLst)
  - Groups: nested groups with coordinate transformation
  - Tables: cell grid with fills and text
  - Backgrounds: solid and gradient
  - Layout/Master inheritance: decorative shapes from slide templates
  - Color modifiers: lumMod, lumOff, tint, shade, satMod, alpha
  - Group fill: grpFill inheritance from parent
- **PDF** — rendered via pdf.js
  - High-quality page rendering (adaptive scale, up to 2x)
  - Text extraction with position and color mapping
  - Text-as-Curves mode (vector SVG paths via canvas2svg)
- **Password-protected files** — both PPTX and PDF
  - PPTX: ECMA-376 Standard & Agile Encryption (Web Crypto API)
  - PDF: native pdf.js password support

### Export

- **PPTX Export** — Penpot boards → PowerPoint (.pptx)
  - Rectangles, ellipses, text, images, lines, groups
  - Shadows, fills, strokes, rounded corners
  - Automatic slide sizing from board dimensions

### UI

- Tab-based interface (Import / Export)
- Layout options: horizontal / vertical / grid
- Configurable scale and spacing
- Dark / light theme (follows Penpot)
- Drag & drop file upload

## Installation

### Self-hosted Penpot

If you run your own Penpot instance, host the plugin on the same server:

1. Build the plugin: `npm run build`
2. Copy `dist/` contents to a directory served by your web server (e.g. `/var/www/plugins/io/`)
3. In Penpot → **Plugin Manager** (🧩) → paste your manifest URL:
   ```
   https://your-server.com/plugins/io/manifest.json
   ```
4. Click **Install** → **Allow** → **Open**

> **Updating:** After deploying a new version, users must uninstall the plugin (🗑️) in Plugin Manager and reinstall. Manifest and sandbox code are cached at install time.

### Local development

```bash
git clone https://github.com/pom6i4/penpot-io.git
cd penpot-io
npm install
npm run serve
```

In Penpot → **Plugin Manager** → paste `http://localhost:4402/manifest.json` → **Install** → **Allow** → **Open**

## Quick Start

### Import PPTX / PDF

1. Open the plugin from Plugin Manager
2. Go to the **Import** tab
3. Drag & drop a `.pptx` or `.pdf` file (or click to browse)
4. Wait for processing — slides appear on canvas as native Penpot shapes
5. Adjust layout, scale, and spacing as needed

### Export to PPTX

1. Create boards (frames) in Penpot — each board becomes a slide
2. Open the plugin → **Export** tab
3. Select boards to export
4. Click **Export** → download `.pptx` file

## What gets imported

| Element | Support | Notes |
|---------|---------|-------|
| Shapes (rect, ellipse, custom) | ✅ | Full geometry including custGeom paths |
| Text | ✅ | Font, size, weight, italic, color, alignment, padding |
| Images | ✅ | PNG, JPEG, WDP, TIFF |
| Fills | ✅ | Solid, linear/radial gradient |
| Strokes | ✅ | Color and width |
| Shadows | ✅ | outerShdw with blur, offset, color |
| Glow | ✅ | effectLst glow with color, radius, opacity |
| Groups | ✅ | Nested hierarchy with coordinate transforms |
| Tables | ✅ | Cell grid with fills, text, gridSpan |
| Slide backgrounds | ✅ | Solid and gradient |
| Layout/Master shapes | ✅ | Decorative non-placeholder elements |
| Color modifiers | ✅ | lumMod, lumOff, tint, shade, satMod |
| Password protection | ✅ | ECMA-376 Standard & Agile |
| EMF/WMF | ⚠️ | Skipped (no browser parser) |
| Animations | ❌ | Not supported by Penpot |
| Video/Audio | ❌ | Not imported |

## Output structure

Each slide is created as a Penpot group with native shapes:

```
Slide 1
├── Background
├── Layout shapes     (from slide template)
├── Group 135         (nested shape groups)
│   ├── Shape 1       (SVG path)
│   └── Shape 2
├── TextBox 148       (text with font styling)
└── Image 1           (embedded bitmap)
```

All elements are standard Penpot objects — move, resize, recolor, export.

## Architecture

```
src/
├── plugin.ts          # Penpot sandbox — shape creation, board export
├── main.ts            # UI — file handling, tabs, password flow
├── pptx-parser.ts     # PPTX parser (JSZip + XML DOM → SlideData)
├── pptx-exporter.ts   # PPTX generator (PptxGenJS)
├── pdf-parser.ts      # PDF parser (pdf.js, ?url worker, adaptive scale)
├── office-crypto.ts   # ECMA-376 decryption (cfb + Web Crypto)
├── emf-parser.ts      # EMF/WMF → SVG via emf-converter + canvas2svg
├── types.ts           # TypeScript interfaces
└── ui.css             # Styles (dark/light theme)
```

See [doc/architecture.md](doc/architecture.md) for detailed data flow and design decisions.

## Tech Stack

- TypeScript
- Vite (dual build: UI bundle + IIFE sandbox plugin)
- Penpot Plugin API
- JSZip, pdf.js, PptxGenJS, cfb

## Contributing

Pull requests and issues welcome. Please open an issue first to discuss changes.

## Author

**Roman Kuligin** — [GitHub](https://github.com/pom6i4)

## License

[MIT](LICENSE) — free to use, modify, and distribute.
