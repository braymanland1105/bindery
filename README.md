# Bindery — Local PDF Workshop

A single, local-first web app that combines three document tools:

- **Merge** — combine PDFs, Word documents, and images; reorder documents or individual pages; rotate, duplicate, insert blanks, export selected pages, and add page numbers/bookmarks.
- **Optimize & OCR** — preserve text and vectors in Smart mode, recompress oversized images, deduplicate repeated images, strip metadata, or rebuild pages in Raster mode. Add an invisible, searchable English OCR layer to scans.
- **Cut & Stack** — impose PDFs as 2-up landscape signatures for duplex printing, with paper size, flip edge, cut guides, page numbers, automatic previews, drag reordering, and cancellation.

Everything runs in the browser. Files are never uploaded. PDF/DOCX/image libraries, fonts, PDF.js assets, and OCR runtime/data are bundled locally. The app shell and optimizer remain usable offline after the first visit; heavy Word/OCR assets are cached the first time those paths are used.

## Highlights

- Flat tonal Material 3 surfaces (no gradients), an adaptive navigation rail (desktop) / navigation bar (mobile), fluid motion, and reduced-motion support.
- Compact, icon-led controls and short copy keep each screen focused on the current action.
- Tool workspaces survive switching between Merge, Optimize, and Cut & Stack; unsaved work also warns before closing the tab.
- No runtime CDN dependency for the app or the Word engine.
- Password-protected PDFs prompt in place across all three tools.
- Merge output has no document title, author, subject, keywords, creator, or producer metadata. Images are recompressed at sensible limits and duplicate image resources are collapsed.
- Word conversion keeps the original high-fidelity docx-preview + pdf-lib engine (real selectable text/layout) and the Mammoth/pdfmake fallback.
- OCR uses Tesseract.js with a bundled English model and writes an invisible selectable text layer.
- GitHub Pages-ready with relative asset paths and hash routing.

## Development

```bash
npm install
npm run dev
```

The postinstall script copies local PDF.js assets, Word fonts, UMD Word libraries, and the OCR runtime from `node_modules` into `public/`. Re-run it manually with:

```bash
node scripts/prepare-assets.mjs
```

The UI uses a locally generated 120 KB Material Symbols subset. If you add or rename an icon, regenerate it with:

```bash
npm run icons:subset
```

## Checks

```bash
npx playwright install chromium
npm run typecheck
npm test
npm run test:e2e
npm run build
```

`npm run test:e2e` regenerates test PDFs and a DOCX fixture in `tmp/`, then runs Playwright.

## Build for GitHub Pages

```bash
npm run build
```

The output is written to `dist/` and uses relative paths, so it can be served from a repository subpath. The included `.github/workflows/pages.yml` builds, tests, and publishes `dist` to GitHub Pages when pushed to `main`. No remote is configured by this project.

Hash-based deep links look like `#/merge`, `#/optimize`, and `#/cut-stack`, avoiding server-side rewrite requirements.

## Project layout

```text
src/
  app/          shell, navigation, dialogs, feedback, theme
  components/   M3 primitives, drop zones, global drop overlay
  features/     home, merge, optimize, impose
  lib/          PDF.js, pdf-lib optimization, OCR, formatting
  engines/word/ ported high-fidelity and fallback Word converters
  styles/       M3 tokens, global styles, component/tool styles
word-engine.html  isolated same-origin iframe entry for Word conversion
public/           bundled fonts, PDF.js assets, OCR data, icons
```

## Privacy

No telemetry, analytics, uploads, or accounts. Password prompts and document content stay in the browser tab. Memory is released when a tool is reset or the page is closed.
