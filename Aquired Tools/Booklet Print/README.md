# Booklet PDF maker (standalone)

Double-click **`index.html`**.

No server, build step, npm install or network connection is needed. The page
uses three local classic scripts:

- `vendor/pdf-lib.min.js` — pdf-lib 1.17.1, PDF parsing and writing (MIT; UMD build, exposes `PDFLib`)
- `js/booklet.js` — the extracted imposition and generation logic
- `js/app.js` — file input, preview and progress UI

## Inputs and output

- Input: one PDF file (up to 500 MB, limited by browser memory).
- Sheet size: A4 landscape (841.89 × 595.28 pt) or US Letter landscape
  (792 × 612 pt).
- Output: one PDF with two source pages per landscape sheet, in saddle-stitch
  order, padded to a multiple of four pages.
- Rotated source pages keep the orientation they have in a PDF viewer. The
  original code ignored the page's `/Rotate` entry; `fitPage()` in
  `js/booklet.js` compensates for it.

## Print instructions

1. Print the output double-sided.
2. Flip on the **short edge** (short-edge binding).
3. Fold the stack down the middle.

## The algorithm

```js
const padded = 4 * Math.ceil(pageCount / 4);
let low = 0;
let high = padded - 1;
const order = [];

while (low < high) {
  order.push(high, low, low + 1, high - 1);
  low += 2;
  high -= 2;
}
```

Each adjacent pair in `order` is one printed side. For every source page:

```js
const scale = Math.min(
  halfSheetWidth / pageWidth,
  sheetHeight / pageHeight
);
```

The page is centred in its half. Indexes at or beyond `pageCount` are skipped,
leaving a blank half.

## Tests

With Node 20+:

```bash
node test/layout.test.mjs
```

For the no-server path, open `test/file-smoke.html` directly from disk. It
loads the same local scripts, builds an eight-page PDF in memory, imposes it,
and prints `SMOKE_OK pages=4 …` if everything worked. No web server is involved.

The sample `test/sample-8-pages.pdf` has eight labelled pages. The checked-in
`test/sample-8-pages-booklet.pdf` is its four-side, two-sheet result.
