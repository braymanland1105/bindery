import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const oldDir = path.join(root, 'old-applications', 'Document Merger');
const outDir = path.join(root, 'src', 'engines', 'word');
fs.mkdirSync(outDir, { recursive: true });

const layoutHtml = fs.readFileSync(path.join(oldDir, 'DocxLayout.html'), 'utf8');
const styleMatch = layoutHtml.match(/<style id="bind-docx-layout-style">([\s\S]*?)<\/style>/i);
const scriptMatch = layoutHtml.match(/<script id="bind-docx-layout-script">([\s\S]*?)<\/script>/i);
if (!styleMatch || !scriptMatch) throw new Error('Could not extract DocxLayout style/script.');

const fontBase = `const LOCAL_FONT_BASE = new URL('fonts/word/', window.location.href).href;
const SYMBOL_FONT_URL = LOCAL_FONT_BASE + 'DejaVuSans.ttf';
const FONT_BASES = {
  carlito: { label: 'Carlito', files: {
    normal: LOCAL_FONT_BASE + 'carlito-normal.woff',
    bold: LOCAL_FONT_BASE + 'carlito-bold.woff',
    italic: LOCAL_FONT_BASE + 'carlito-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'carlito-bolditalic.woff'
  }},
  caladea: { label: 'Caladea', files: {
    normal: LOCAL_FONT_BASE + 'caladea-normal.woff',
    bold: LOCAL_FONT_BASE + 'caladea-bold.woff',
    italic: LOCAL_FONT_BASE + 'caladea-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'caladea-bolditalic.woff'
  }},
  arimo: { label: 'Arimo', files: {
    normal: LOCAL_FONT_BASE + 'arimo-normal.woff',
    bold: LOCAL_FONT_BASE + 'arimo-bold.woff',
    italic: LOCAL_FONT_BASE + 'arimo-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'arimo-bolditalic.woff'
  }},
  tinos: { label: 'Tinos', files: {
    normal: LOCAL_FONT_BASE + 'tinos-normal.woff',
    bold: LOCAL_FONT_BASE + 'tinos-bold.woff',
    italic: LOCAL_FONT_BASE + 'tinos-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'tinos-bolditalic.woff'
  }},
  gelasio: { label: 'Gelasio', files: {
    normal: LOCAL_FONT_BASE + 'gelasio-normal.woff',
    bold: LOCAL_FONT_BASE + 'gelasio-bold.woff',
    italic: LOCAL_FONT_BASE + 'gelasio-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'gelasio-bolditalic.woff'
  }},
  garamond: { label: 'EB Garamond', files: {
    normal: LOCAL_FONT_BASE + 'garamond-normal.woff',
    bold: LOCAL_FONT_BASE + 'garamond-bold.woff',
    italic: LOCAL_FONT_BASE + 'garamond-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'garamond-bolditalic.woff'
  }},
  cousine: { label: 'Cousine', files: {
    normal: LOCAL_FONT_BASE + 'cousine-normal.woff',
    bold: LOCAL_FONT_BASE + 'cousine-bold.woff',
    italic: LOCAL_FONT_BASE + 'cousine-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'cousine-bolditalic.woff'
  }},
  noto: { label: 'Noto Sans', files: {
    normal: LOCAL_FONT_BASE + 'noto-normal.woff',
    bold: LOCAL_FONT_BASE + 'noto-bold.woff',
    italic: LOCAL_FONT_BASE + 'noto-italic.woff',
    bolditalic: LOCAL_FONT_BASE + 'noto-bolditalic.woff'
  }}
};
`;

let layoutScript = scriptMatch[1];
layoutScript = layoutScript.replace(
  /const SYMBOL_FONT_URL = [\s\S]*?const SAFE_ALIASES = /,
  `${fontBase}const SAFE_ALIASES = `
);
layoutScript = layoutScript.replace(/^window\.__bindDocxLayoutBoot = 'started';\s*/m, '');

fs.writeFileSync(path.join(outDir, 'docxLayout.css'), styleMatch[1].trim() + '\n');
fs.writeFileSync(
  path.join(outDir, 'docxLayout.js'),
  `/* Ported from the original Bind high-fidelity Word layout engine. */\n${layoutScript}\n\nexport {};\n`
);

const fallbackHtml = fs.readFileSync(path.join(oldDir, 'Docx.html'), 'utf8');
const fallbackMatch = fallbackHtml.match(/<script>([\s\S]*?)<\/script>/i);
if (!fallbackMatch) throw new Error('Could not extract the Word fallback script.');
fs.writeFileSync(
  path.join(outDir, 'docxFallback.js'),
  `/* Ported from the original Bind compact Word converter. */\n${fallbackMatch[1]}\n\nexport {};\n`
);

console.log('Extracted Word engines into src/engines/word.');


