import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);

globalThis.PDFLib = require("../vendor/pdf-lib.min.js");
const BookletKit = require("../js/booklet.js");
const { PDFDocument, StandardFonts, rgb } = globalThis.PDFLib;

const A4_PORTRAIT = [595.28, 841.89];
const A4_LANDSCAPE = [841.89, 595.28];

async function makeSourcePdf(pageCount) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);

  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage(A4_PORTRAIT);
    page.drawText(`Page ${i + 1}`, {
      x: 60,
      y: A4_PORTRAIT[1] - 100,
      size: 42,
      font,
      color: rgb(0.1, 0.15, 0.3),
    });
    page.drawText(`source page ${i + 1} of ${pageCount}`, {
      x: 60,
      y: A4_PORTRAIT[1] - 140,
      size: 16,
      font,
      color: rgb(0.35, 0.4, 0.5),
    });
  }

  return doc.save();
}

test("buildOrder matches the original saddle-stitch walk", () => {
  assert.deepEqual(BookletKit.buildOrder(4), [3, 0, 1, 2]);
  assert.deepEqual(BookletKit.buildOrder(8), [7, 0, 1, 6, 5, 2, 3, 4]);
  assert.deepEqual(BookletKit.buildOrder(5), [7, 0, 1, 6, 5, 2, 3, 4]);
  assert.deepEqual(BookletKit.buildOrder(1), [3, 0, 1, 2]);
  assert.deepEqual(BookletKit.buildOrder(0), []);
});

test("buildOrder is a permutation of every padded page index", () => {
  for (let pageCount = 1; pageCount <= 40; pageCount++) {
    const order = BookletKit.buildOrder(pageCount);
    const padded = 4 * Math.ceil(pageCount / 4);
    assert.equal(order.length, padded);
    assert.equal(new Set(order).size, padded);
    for (let i = 0; i < padded; i++) {
      assert.ok(order.includes(i), `page index ${i} for ${pageCount} pages`);
    }
  }
});

test("plan pads to a multiple of four and groups sides correctly", () => {
  const plan = BookletKit.plan(10);
  assert.equal(plan.paddedPageCount, 12);
  assert.equal(plan.sides, 6);
  assert.equal(plan.physicalSheets, 3);
  assert.deepEqual(plan.sheets[0], [11, 0]);
  assert.deepEqual(plan.sheets[1], [1, 10]);
  assert.deepEqual(plan.sheets[5], [5, 6]);
});

test("fitPage compensates for source rotation and centres the visual box", () => {
  const boxW = A4_LANDSCAPE[0] / 2;
  const boxH = A4_LANDSCAPE[1];

  function bbox(geometry) {
    const { x, y, width, height, rotation } = geometry;
    if (rotation === 90) {
      return { left: x - height, right: x, bottom: y, top: y + width };
    }
    if (rotation === 180) {
      return { left: x - width, right: x, bottom: y - height, top: y };
    }
    if (rotation === 270) {
      return { left: x, right: x + height, bottom: y - width, top: y };
    }
    return { left: x, right: x + width, bottom: y, top: y + height };
  }

  const upright = BookletKit.fitPage(595.28, 841.89, 0, boxW, boxH);
  assert.equal(upright.rotation, 0);
  assert.ok(upright.width <= boxW + 0.01);
  assert.ok(Math.abs(upright.height - boxH) < 0.01);
  assert.ok(
    Math.abs(upright.x - (boxW - upright.width) / 2) < 0.01,
    "horizontal centre"
  );

  for (const [sourceRotation, drawRotation] of [
    [90, 270],
    [180, 180],
    [270, 90],
  ]) {
    const geometry = BookletKit.fitPage(
      595.28,
      841.89,
      sourceRotation,
      boxW,
      boxH
    );
    assert.equal(geometry.rotation, drawRotation);
    const bounds = bbox(geometry);
    assert.ok(bounds.left >= -0.01);
    assert.ok(bounds.right <= boxW + 0.01);
    assert.ok(bounds.bottom >= -0.01);
    assert.ok(bounds.top <= boxH + 0.01);
    assert.ok(
      Math.abs((bounds.left + bounds.right) / 2 - boxW / 2) < 0.01,
      "horizontal centre"
    );
    assert.ok(
      Math.abs((bounds.bottom + bounds.top) / 2 - boxH / 2) < 0.01,
      "vertical centre"
    );
  }
});

test("generated booklet has one landscape side per pair and blank padding", async () => {
  const source = await makeSourcePdf(8);
  const bytes = await BookletKit.createBookletPdf({
    data: source,
    sheetSize: "A4",
  });

  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), 4);

  for (const page of out.getPages()) {
    const { width, height } = page.getSize();
    assert.ok(Math.abs(width - A4_LANDSCAPE[0]) < 0.01);
    assert.ok(Math.abs(height - A4_LANDSCAPE[1]) < 0.01);
  }
});

test("non-multiple-of-four input still produces padded sides", async () => {
  const source = await makeSourcePdf(5);
  const bytes = await BookletKit.createBookletPdf({
    data: source,
    sheetSize: "Letter",
  });

  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), 4);

  for (const page of out.getPages()) {
    const { width, height } = page.getSize();
    assert.ok(Math.abs(width - 792) < 0.01);
    assert.ok(Math.abs(height - 612) < 0.01);
  }
});

test("sample PDF is written for manual browser checks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "booklet-test-"));
  try {
    const source = await makeSourcePdf(8);
    const samplePath = join(testDir, "sample-8-pages.pdf");
    await writeFile(samplePath, source);

    const out = await BookletKit.createBookletPdf({
      data: source,
      sheetSize: "A4",
    });
    const outPath = join(dir, "sample-8-pages-booklet.pdf");
    await writeFile(outPath, out);
    assert.ok(out.byteLength > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
