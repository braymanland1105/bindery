import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const context = vm.createContext({ window: {} });
for (const file of ["units.js", "layout.js", "marks.js"]) {
  vm.runInContext(
    fs.readFileSync(path.join(here, "..", "js", file), "utf8"),
    context,
    { filename: file },
  );
}

const {
  PAPER_SIZES,
  calculateGrid,
  planPoster,
  makeCheckRuler,
  makeTileMarks,
  tileLabel,
} = context.window.PosterKit;

const A4 = PAPER_SIZES.a4;

test("A1 on A4 at defaults: 4 × 3 portrait", () => {
  const grid = calculateGrid(594, 841, A4.w, A4.h, 5, 10);
  assert.equal(grid.cols, 4);
  assert.equal(grid.rows, 3);
  assert.equal(grid.sheets, 12);
  assert.equal(grid.orientation, "portrait");
  assert.equal(grid.tileW, 210);
  assert.equal(grid.tileH, 297);
});

test("A3 at 100% on A4: 2 × 2 portrait", () => {
  const grid = calculateGrid(297, 420, A4.w, A4.h, 5, 10);
  assert.equal(grid.cols, 2);
  assert.equal(grid.rows, 2);
  assert.equal(grid.sheets, 4);
});

test("A2 on A4 switches to landscape to save sheets", () => {
  const grid = calculateGrid(420, 594, A4.w, A4.h, 5, 10);
  assert.equal(grid.orientation, "landscape");
  assert.equal(grid.cols, 2);
  assert.equal(grid.rows, 4);
  assert.equal(grid.sheets, 8);
});

test("usable area vanishes when margin+overlap exceeds the sheet", () => {
  assert.equal(calculateGrid(297, 420, 50, 50, 20, 10), null);
});

test("plan covers the target and duplicates overlap on neighbours", () => {
  const plan = planPoster({
    targetW: 297,
    targetH: 420,
    paperW: A4.w,
    paperH: A4.h,
    margin: 5,
    overlap: 10,
    sourceW: 1000,
    sourceH: 1414,
  });

  assert.equal(plan.tiles.length, 4);
  const last = plan.tiles.at(-1);
  assert.equal(last.posterX + last.coverageW, 297);
  assert.equal(last.posterY + last.coverageH, 420);

  const first = plan.tiles[0];
  assert.equal(first.coverageW, plan.printableW);
  assert.ok(Math.abs(first.dest.x - 5) < 0.001);
  assert.ok(Math.abs(first.dest.y - 5) < 0.1);

  const rightNeighbour = plan.tiles[1];
  assert.equal(
    first.posterX + first.printableW - rightNeighbour.posterX,
    plan.overlap,
  );
});

test("Fit leaves white bars; Fill covers the target", () => {
  const fit = planPoster({
    targetW: 400,
    targetH: 400,
    paperW: A4.w,
    paperH: A4.h,
    sourceW: 1000,
    sourceH: 500,
    fitMode: "fit",
  });
  const fill = planPoster({
    targetW: 400,
    targetH: 400,
    paperW: A4.w,
    paperH: A4.h,
    sourceW: 1000,
    sourceH: 500,
    fitMode: "fill",
  });

  assert.equal(fit.placement.dispH, 200);
  assert.equal(fit.placement.imgY0, 100);
  assert.equal(fill.placement.dispH, 400);
  assert.equal(fill.placement.imgY0, 0);
});

test("cut marks: top-left tile has no trim ticks but has a label", () => {
  const marks = makeTileMarks({
    tileW: 210,
    tileH: 297,
    margin: 5,
    overlap: 10,
    row: 0,
    col: 0,
    rows: 3,
    cols: 4,
    label: tileLabel(0, 3, 0, 4),
  });

  assert.equal(marks.filter((shape) => shape.t === "line").length, 2);
  assert.ok(marks.some((shape) => shape.t === "text"));
  assert.ok(!marks.some((shape) => shape.x === 0 && shape.y === 5));
});

test("check ruler exists for a multi-row poster and has a 50 mm line", () => {
  const ruler = makeCheckRuler({
    tileW: 210,
    tileH: 297,
    margin: 5,
    overlap: 10,
    rows: 3,
    cols: 4,
  });

  assert.ok(ruler);
  assert.equal(ruler.lengthMm, 50);
  assert.equal(ruler.label, "50 mm");
  const line = ruler.shapes.find((shape) => shape.t === "line");
  assert.equal(line.x2 - line.x1, 50);
});
