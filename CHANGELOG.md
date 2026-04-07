# Changelog

All notable changes to this project will be documented in this file.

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

