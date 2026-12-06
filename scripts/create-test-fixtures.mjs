import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { chromium } from '@playwright/test';

const out = path.resolve('tmp');
fs.mkdirSync(out, { recursive: true });

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function makePng(width, height, seed) {
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  let state = seed;
  for (let y = 0; y < height; y += 1) {
    raw[y * row] = 0;
    for (let x = 0; x < width; x += 1) {
      state = (state * 1664525 + 1013904223) >>> 0;
      const offset = y * row + 1 + x * 3;
      raw[offset] = (state & 0xff) * 0.55 + (x / width) * 110;
      raw[offset + 1] = ((state >>> 8) & 0xff) * 0.45 + (y / height) * 100;
      raw[offset + 2] = ((state >>> 16) & 0xff) * 0.35 + 80;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

async function textPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle('Sample Title');
  doc.setAuthor('Sample Author');
  doc.setSubject('Sample Subject');
  for (let index = 1; index <= 8; index += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText('Bindery test document', { x: 60, y: 760, size: 26, font: bold, color: rgb(0.16, 0.1, 0.45) });
    page.drawText(`Page ${index} of 8`, { x: 60, y: 730, size: 12, font, color: rgb(0.3, 0.3, 0.4) });
    for (let line = 0; line < 18; line += 1) {
      page.drawText('The quick brown fox jumps over the lazy dog. Selectable text should survive optimization.', {
        x: 60,
        y: 680 - line * 22,
        size: 11,
        font,
        color: rgb(0.16, 0.16, 0.2)
      });
    }
    page.drawText('OCR SEARCHABLE SAMPLE TEXT', { x: 60, y: 200, size: 18, font: bold, color: rgb(0.2, 0.2, 0.25) });
  }
  const bytes = await doc.save();
  fs.writeFileSync(path.join(out, 'simple-text.pdf'), bytes);
}

async function imagePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const png = makePng(1100, 1100, 7);
  fs.writeFileSync(path.join(out, 'noise.png'), png);
  const image = await doc.embedPng(png);
  for (let index = 1; index <= 6; index += 1) {
    const page = doc.addPage([720, 720]);
    page.drawImage(image, { x: 0, y: 0, width: 720, height: 720, opacity: 1 });
    page.drawText(`IMAGE PAGE ${index}`, { x: 32, y: 680, size: 18, font, color: rgb(1, 1, 1) });
  }
  const bytes = await doc.save();
  fs.writeFileSync(path.join(out, 'image-heavy.pdf'), bytes);
}

async function scannedPdf() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1165 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html>
  <html><head><style>
    html,body{margin:0;background:#fff;color:#16121e;font-family:Georgia,serif}
    main{padding:88px 82px;line-height:1.55}
    h1{font-family:Arial,Helvetica,sans-serif;font-size:44px;color:#3b2fa0;margin:0 0 26px}
    h2{font-family:Arial,Helvetica,sans-serif;font-size:26px;color:#006a67;margin:38px 0 12px}
    p{font-size:21px;margin:0 0 16px}
    .stamp{display:inline-block;margin-top:28px;padding:10px 18px;border:3px solid #8a5100;border-radius:10px;font-family:Arial;font-weight:800;color:#8a5100;letter-spacing:.08em}
    table{border-collapse:collapse;margin-top:14px;width:100%;font-size:19px}
    td,th{border:1px solid #9a95a8;padding:9px 12px;text-align:left}
    th{background:#e4dfff}
  </style></head><body><main>
    <h1>Bindery Scanned Sample</h1>
    <p>This page is an image-only scan. There is no hidden text layer in the source file.</p>
    <p>The quick brown fox jumps over the lazy dog. Optical character recognition should turn this picture into searchable text.</p>
    <h2>Workshop checklist</h2>
    <p>Merge the pages. Optimize the images. Add OCR. Keep everything local.</p>
    <table><tr><th>Step</th><th>Status</th></tr><tr><td>Scan source</td><td>Complete</td></tr><tr><td>Recognize words</td><td>Pending</td></tr><tr><td>Export PDF</td><td>Ready</td></tr></table>
    <p class="stamp">SCANNED · OCR SAMPLE · 2026</p>
  </main></body></html>`);
  const png = await page.screenshot({ type: 'png' });
  await browser.close();
  fs.writeFileSync(path.join(out, 'scanned-page.png'), png);
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(png);
  const pageOut = doc.addPage([612, 792]);
  pageOut.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  const bytes = await doc.save();
  fs.writeFileSync(path.join(out, 'scanned-text.pdf'), bytes);
}

await textPdf();
await imagePdf();
await scannedPdf();
console.log('Fixtures written to tmp/');
for (const name of ['simple-text.pdf', 'image-heavy.pdf', 'noise.png', 'scanned-text.pdf']) {
  console.log(name, fs.statSync(path.join(out, name)).size);
}
