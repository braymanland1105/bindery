# Bindery — Local Document Workshop

A single, local-first web app that combines five document tools:

- **Merge** — combine PDFs, Word documents, and images; reorder documents or individual pages; rotate, duplicate, insert blanks, export selected pages, and add page numbers/bookmarks.
- **Word** — append DOCX files into one real Word document, preserving styles, numbering, images, hyperlinks, bookmarks, headers, footers, and section page sizes. Every source and the merged result preview through the Word-to-PDF engine.
- **Optimize & OCR** — preserve text and vectors in Smart mode, recompress oversized images, deduplicate repeated images, strip metadata, or rebuild pages in Raster mode. Add an invisible, searchable English OCR layer to scans.
- **Booklet** — saddle-stitch imposition with automatic padding to a multiple of four, landscape duplex sheets, fold lines, page labels, long-edge compensation, automatic previews, drag reordering, and cancellation.
- **Poster** — tile a PDF page or image across true-scale sheets with overlap, cut marks, alignment guides, a scale ruler, automatic or forced portrait/landscape pages, blank-page skipping, optional halftone effects, and vector PDF output.

Everything runs in the browser. Files are never uploaded. PDF/DOCX/image libraries, fonts, PDF.js assets, and OCR runtime/data are bundled locally. The app shell and optimizer remain usable offline after the first visit; heavy Word/OCR assets are cached the first time those paths are used.

## Highlights

- Flat tonal Material 3 surfaces (no gradients), an adaptive navigation rail (desktop) / navigation bar (mobile), fluid motion, and reduced-motion support.
- Compact, icon-led controls and short copy keep each screen focused on the current action.
- Tool workspaces survive switching between Merge, Word, Optimize, Booklet, and Poster; unsaved work also warns before closing the tab.
- No runtime CDN dependency for the app or the Word engine.
- Password-protected PDFs prompt in place across Merge, Optimize, Booklet, and Poster.
- Merge output has no document title, author, subject, keywords, creator, or producer metadata. Images are recompressed at sensible limits and duplicate image resources are collapsed.
- Word conversion keeps the original high-fidelity docx-preview + pdf-lib engine (real selectable text/layout) and the Mammoth/pdfmake fallback.
- Word merge uses a custom OOXML merge: document bodies are appended with next-page section breaks, and styles, numbering, media, relationships, content types, bookmarks, and drawing IDs are remapped safely.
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

`npm run test:e2e` regenerates test PDFs and two DOCX fixtures in `tmp/`, then runs Playwright.

## Build for GitHub Pages

```bash
npm run build
```

The output is written to `dist/` and uses relative paths, so it can be served from a repository subpath. The included `.github/workflows/pages.yml` builds, tests, and publishes `dist` to GitHub Pages when pushed to `main`. No remote is configured by this project.

Hash-based deep links look like `#/merge`, `#/word`, `#/optimize`, `#/booklet`, and `#/poster`, avoiding server-side rewrite requirements.

## Project layout

```text
src/
  app/          shell, navigation, dialogs, feedback, theme
  components/   M3 primitives, drop zones, global drop overlay
  features/     home, merge, word, optimize, impose, poster
  lib/          PDF.js, PDF optimization, OOXML merge, Word bridge, OCR, formatting
  engines/word/ ported high-fidelity and fallback Word converters
  styles/       M3 tokens, global styles, component/tool styles
word-engine.html  isolated same-origin iframe entry for Word conversion
public/           bundled fonts, PDF.js assets, OCR data, icons
```

## Privacy

No telemetry, analytics, uploads, or accounts. Password prompts and document content stay in the browser tab. Memory is released when a tool is reset or the page is closed.
