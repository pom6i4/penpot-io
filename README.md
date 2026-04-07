# Penpot IO

Open-source import & export plugin for [Penpot](https://penpot.app) — the open-source design platform.

## Features

### Import (v0.3.0)
- **PPTX** — PowerPoint presentations parsed client-side (no server needed)
  - Shapes: rectangles, ellipses, rounded rectangles
  - Gradient fills (linear & radial)
  - Shadow effects
  - Text with font size, weight, family, color, alignment, italic
  - Embedded images
  - Group shapes
  - Strokes and opacity
  - Slide backgrounds (solid + gradient)
- **PDF** — PDF documents rendered via pdf.js
  - High-quality page rendering (2x scale)
  - Text extraction with position mapping
- **Password-protected files** — both PPTX and PDF
  - PPTX: ECMA-376 Standard & Agile Encryption (Web Crypto API)
  - PDF: native pdf.js password support

### Export (v0.3.0)
- **PPTX Export** — Penpot boards → PowerPoint
  - Select boards on canvas → Export → Download .pptx
  - Rectangles, ellipses, text, images, lines, groups
  - Shadows, fills, strokes, rounded corners
  - Automatic slide sizing from board dimensions

### Layout & UI
- Tab-based interface (Import / Export)
- Layout options: horizontal / vertical / grid
- Configurable scale and spacing
- Dark/light theme support

### Planned
- DOCX/XLSX import (Word/Excel → design blocks)
- AI/EPS import (Illustrator)
- CDR import (CorelDraw)

### Not needed (Penpot does natively)
- SVG import/export — built-in
- PDF export — built-in (boards → PDF)
- Figma import — official Figma Exporter Plugin
- PNG/JPG/WEBP — built-in

## Development

```bash
npm install
npm run dev      # watch mode
npm run build    # production build
npm run serve    # build + serve on :4402
```

## Deployment

Built files go to `dist/`. Deploy to your Penpot instance:

```bash
scp -r dist/* user@server:/path/to/penpot/static/plugins/io/
```

Then install the plugin in Penpot via Plugin Manager:
```
https://design.polden.studio/plugins/io/manifest.json
```

## Architecture

```
src/
├── plugin.ts         # Penpot sandbox — creates shapes, reads boards for export
├── main.ts           # UI logic — file handling, tabs, password flow, messaging
├── pptx-parser.ts    # Client-side PPTX parser (JSZip + XML DOM)
├── pptx-exporter.ts  # Client-side PPTX generator (PptxGenJS)
├── pdf-parser.ts     # Client-side PDF parser (pdf.js)
├── office-crypto.ts  # ECMA-376 encryption decryptor (cfb + Web Crypto)
├── types.ts          # Shared types (gradients, shadows, groups, export msgs)
└── ui.css            # UI styles (dark/light theme, tabs)
```

## License

MIT — Roman Kuligin
