import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dts = fs.readFileSync(path.join(root, 'node_modules/material-symbols/index.d.ts'), 'utf8');
const names = new Set([...dts.matchAll(/"([a-z0-9_]+)"/g)].map((match) => match[1]));
// A few legacy Material icon names are present in the shipped WOFF2 and Google
// Fonts subset endpoint but absent from the generated TypeScript name list.
const extraIconNames = ['auto_awesome', 'auto_fix_high', 'file_download', 'offline_bolt'];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(tsx?|jsx?|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const used = new Set();
for (const file of [...walk(path.join(root, 'src')), path.join(root, 'index.html')]) {
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(/["'`]([a-z0-9_]+)["'`]/g)) {
    if (names.has(match[1])) used.add(match[1]);
  }
}
for (const name of extraIconNames) used.add(name);

const iconNames = [...used].sort();
const cssUrl =
  'https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&icon_names=' +
  iconNames.join(',') +
  '&display=block';

const response = await fetch(cssUrl, {
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
  }
});
if (!response.ok) throw new Error(`Google Fonts responded with ${response.status}`);
const css = await response.text();
const fontUrl = css.match(/url\((https:[^)]+)\)/)?.[1];
if (!fontUrl) throw new Error('Could not find the subset font URL.');
const fontResponse = await fetch(fontUrl);
if (!fontResponse.ok) throw new Error(`Font download responded with ${fontResponse.status}`);
const font = Buffer.from(await fontResponse.arrayBuffer());

const assetsDir = path.join(root, 'src', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'material-symbols-subset.woff2'), font);
fs.writeFileSync(
  path.join(root, 'src', 'styles', 'icons.css'),
  `@font-face {
  font-family: 'Material Symbols Rounded';
  font-style: normal;
  font-weight: 100 700;
  font-display: block;
  src: url('../assets/material-symbols-subset.woff2') format('woff2');
}
`
);

console.log(`Subset ${iconNames.length} icons into ${(font.length / 1024).toFixed(1)} KB.`);
