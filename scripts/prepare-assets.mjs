import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const modules = path.join(root, 'node_modules');
const publicDir = path.join(root, 'public');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(from, to) {
  if (!fs.existsSync(from)) {
    console.warn(`[assets] missing: ${path.relative(root, from)}`);
    return;
  }
  ensureDir(path.dirname(to));
  fs.copyFileSync(from, to);
}

function copyDir(from, to, filter) {
  if (!fs.existsSync(from)) {
    console.warn(`[assets] missing: ${path.relative(root, from)}`);
    return;
  }
  ensureDir(to);
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (filter && !filter(entry.name)) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target, filter);
    else copyFile(source, target);
  }
}

/* PDF.js support assets */
copyDir(path.join(modules, 'pdfjs-dist', 'cmaps'), path.join(publicDir, 'pdfjs', 'cmaps'));
copyDir(path.join(modules, 'pdfjs-dist', 'standard_fonts'), path.join(publicDir, 'pdfjs', 'standard_fonts'));

/* Word layout fonts (metric-compatible, bundled for offline use) */
const families = {
  carlito: 'carlito',
  caladea: 'caladea',
  arimo: 'arimo',
  tinos: 'tinos',
  gelasio: 'gelasio',
  garamond: 'eb-garamond',
  cousine: 'cousine',
  noto: 'noto-sans'
};
const variants = {
  normal: '400-normal',
  bold: '700-normal',
  italic: '400-italic',
  bolditalic: '700-italic'
};
for (const [base, pkg] of Object.entries(families)) {
  for (const [variant, suffix] of Object.entries(variants)) {
    copyFile(
      path.join(modules, '@fontsource', pkg, 'files', `${pkg}-latin-${suffix}.woff`),
      path.join(publicDir, 'fonts', 'word', `${base}-${variant}.woff`)
    );
  }
}
copyFile(
  path.join(modules, 'dejavu-fonts-ttf', 'ttf', 'DejaVuSans.ttf'),
  path.join(publicDir, 'fonts', 'word', 'DejaVuSans.ttf')
);

/* Word engine UMD libraries (local copies of the former CDN scripts) */
const wordLib = path.join(publicDir, 'word', 'lib');
copyFile(path.join(modules, 'jszip', 'dist', 'jszip.min.js'), path.join(wordLib, 'jszip.min.js'));
copyFile(path.join(modules, 'pdf-lib', 'dist', 'pdf-lib.min.js'), path.join(wordLib, 'pdf-lib.min.js'));
copyFile(
  path.join(modules, '@pdf-lib', 'fontkit', 'dist', 'fontkit.umd.min.js'),
  path.join(wordLib, 'fontkit.umd.min.js')
);
copyFile(
  path.join(modules, 'docx-preview', 'dist', 'docx-preview.min.js'),
  path.join(wordLib, 'docx-preview.min.js')
);
copyFile(
  path.join(modules, 'mammoth', 'mammoth.browser.min.js'),
  path.join(wordLib, 'mammoth.browser.min.js')
);
copyFile(path.join(modules, 'pdfmake', 'build', 'pdfmake.min.js'), path.join(wordLib, 'pdfmake.min.js'));
copyFile(path.join(modules, 'pdfmake', 'build', 'vfs_fonts.js'), path.join(wordLib, 'vfs_fonts.js'));
copyFile(path.join(modules, 'html-to-pdfmake', 'browser.js'), path.join(wordLib, 'html-to-pdfmake.js'));

/* OCR runtime — kept local so OCR works offline */
copyFile(
  path.join(modules, 'tesseract.js', 'dist', 'worker.min.js'),
  path.join(publicDir, 'ocr', 'worker.min.js')
);
for (const file of ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) {
  copyFile(path.join(modules, 'tesseract.js-core', file), path.join(publicDir, 'ocr', file));
}
copyFile(
  path.join(modules, '@tesseract.js-data', 'eng', '4.0.0', 'eng.traineddata.gz'),
  path.join(publicDir, 'ocr', 'eng.traineddata.gz')
);

/* App icons are generated SVG files under src/assets; no binary generation needed. */
console.log('[assets] PDF.js assets, Word fonts, and OCR runtime are ready.');
