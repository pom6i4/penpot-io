# Penpot IO

Open-source import & export plugin for [Penpot](https://penpot.app) — the open-source design platform.

## Features

### Import (v0.2.0)
- **PPTX** — PowerPoint presentations parsed client-side (no server needed)
  - Shapes with fill colors
  - Text with font size, weight, color, alignment
  - Embedded images
  - Slide backgrounds
- **PDF** — PDF documents rendered via pdf.js
  - High-quality page rendering (2x scale)
  - Text extraction with position mapping
- **Password-protected files** — both PPTX and PDF
  - PPTX: ECMA-376 Standard & Agile Encryption (Web Crypto API)
  - PDF: native pdf.js password support
- **Layout**: horizontal / vertical / grid
- **Configurable** scale and spacing
- **Dark/light** theme support

### Planned
- Export to PPTX (Penpot → PowerPoint)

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
├── plugin.ts        # Penpot sandbox — creates shapes via API
├── main.ts          # UI logic — file handling, password flow, messaging
├── pptx-parser.ts   # Client-side PPTX parser (JSZip + XML)
├── pdf-parser.ts    # Client-side PDF parser (pdf.js)
├── office-crypto.ts # ECMA-376 encryption decryptor (cfb + Web Crypto)
├── types.ts         # Shared types
└── ui.css           # UI styles (dark/light theme)
```

## License

MIT — Roman Kuligin

