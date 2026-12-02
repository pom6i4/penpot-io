# Penpot Plugin Hub Submission Checklist (`penpot.app/plugins`)

All required assets and metadata for publishing **Penpot IO** to the official Penpot Plugin Hub.

## 1. Hosted Manifest URL (GitHub Pages)

Enable **GitHub Pages → Source: GitHub Actions** in repository settings (`https://github.com/pom6i4/penpot-io/settings/pages`). After `.github/workflows/pages.yml` deploys `main`, the live manifest URL is:

```
https://pom6i4.github.io/penpot-io/manifest.json
```

## 2. Visual Assets (Exact Penpot Hub Dimensions)

| Asset | File | Dimensions | Requirement |
|-------|------|------------|-------------|
| Plugin Icon | `assets/icon-400.png` | `400 × 400 px` PNG | `400×400`, PNG/JPG, < 5 MB |
| Hub Cover | `assets/cover-1390x724.png` | `1390 × 724 px` PNG | `1390×724`, PNG/JPG, < 5 MB |
| Runtime Icon | `public/icon.png` | `128 × 128 px` PNG | Referenced by `manifest.json` |
| Screenshots (up to 3) | `assets/screenshots/*.png` | 16:9 PNG | Export Dark, Import Dark, Export Light |

## 3. Storefront Copy

- **Plugin Name**: `Penpot IO`
- **Short Summary**:
  `Bidirectional PowerPoint (.pptx) and PDF (.pdf) import & export for Penpot — 100% local in your browser.`
- **Full Description**:
  ```
  Penpot IO lets designers and teams move seamlessly between Penpot, PowerPoint (.pptx), and PDF (.pdf) — 100% locally in the browser with zero file uploads to external servers.

  Export (Penpot -> .pptx):
  - Export selected boards from Current Page or All Pages
  - Three modes: Hybrid (editable text + 2x PNG for complex paths/masks), Editable (native shapes & SVG customGeometry), and Visual (pixel-perfect PNG)
  - Pre-flight Check for non-system fonts with one-click Keep Editable, Outline Headings (>=24px), Outline All Custom, or Substitute System Font
  - Preserves mixed rich-text runs, gradients (compact JPEG slide backgrounds), rotations, #notes Speaker Notes, and #ignore helper layers

  Import (.pptx / .pdf -> Penpot):
  - Editable .pptx import with masters/layouts, gradients, shadows, glows, tables, mixed rich-text runs, EMF/WMF metafiles, and password-protected file decryption
  - PDF import in crisp 2x Raster mode (with optional text overlay) or editable Vector Curves (SVG + grouped text)
  - Pre-import font availability check and flexible horizontal, vertical, or 3-column grid canvas layouts
  ```
- **Author**: `Roman Kuligin`
- **Repository**: `https://github.com/pom6i4/penpot-io`
- **License**: `MIT`
- **Permissions**: `content:read`, `content:write`, `allow:downloads`
