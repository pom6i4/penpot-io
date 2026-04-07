# Penpot IO

Open-source import & export plugin for [Penpot](https://penpot.app) — the open-source design platform.

## Features

### Import (v0.1.0)
- **PPTX** — PowerPoint presentations parsed client-side (no server needed)
  - Shapes with fill colors
  - Text with font size, weight, color, alignment
  - Embedded images
  - Slide backgrounds
  - Layout: horizontal / vertical / grid
  - Configurable scale and spacing

### Planned
- PDF import
- SVG batch import
- Figma JSON import
- Export to PPTX
- Export to PDF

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
├── plugin.ts      # Penpot sandbox — creates shapes via API
├── main.ts        # UI logic — file handling, parsing, messaging
├── pptx-parser.ts # Client-side PPTX parser (JSZip + XML)
├── types.ts       # Shared types
└── ui.css         # UI styles (dark/light theme)
```

## License

MIT — Roman Kuligin
