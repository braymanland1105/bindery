# Run this

**Double-click `index.html`.** No server, no build, no npm.

Everything is local:

- `index.html` + `styles.css` — the page.
- `js/` — the readable splitter logic, loaded as ordinary classic scripts.
- `vendor/` — pdf.js, jsPDF, pdf-lib, and the embedded pdf.js fonts/CMaps.

It also works if you move the folder or copy it to a USB stick. The only
requirement is a modern browser (Edge/Chrome/Firefox).

Optional geometry tests, if you have Node 20+:

```bash
node --test test/*.test.mjs
```
