/* marks.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};

/**
 * Cut marks, alignment guides, tile labels and the first-sheet check ruler.
 *
 * Ported from the downloaded r-38125-… chunk (webpack modules 42138 and
 * 62489) and the check-ruler builder inside module 23462.
 *
 * Shapes use millimetre coordinates with the origin at the top-left of the
 * sheet, exactly like the original. Colours are CMYK quadruples; the PDF
 * writers convert them to whatever their library expects.
 */

const CMYK_BLACK = [0, 0, 0, 1];
const CMYK_WHITE = [0, 0, 0, 0];

const MARK_COLORS = {
  tick: [0, 0, 0, 0.45],
  guide: [0, 0, 0, 0.29],
};

function cmykToCss([c, m, y, k = 1]) {
  const r = Math.round(255 * (1 - c) * (1 - k));
  const g = Math.round(255 * (1 - m) * (1 - k));
  const b = Math.round(255 * (1 - y) * (1 - k));
  return `rgb(${r},${g},${b})`;
}

function tileLabel(row, rows, col, cols) {
  return `Row ${row + 1} of ${rows} · column ${col + 1} of ${cols}`;
}

/**
 * Marks printed on every sheet.
 *
 * - Short corner ticks at the left and top margins show where to trim.
 * - A faint dashed line inside the overlap shows where the neighbouring
 *   sheet's trimmed edge should sit.
 * - A small label identifies the row and column when assembling.
 */
function makeTileMarks({
  tileW,
  tileH,
  margin,
  overlap,
  row,
  col,
  rows,
  cols,
  label,
}) {
  const printableW = tileW - 2 * margin;
  const printableH = tileH - 2 * margin;
  const shapes = [];
  const tick = Math.min(4, margin + 2);

  if (col > 0) {
    shapes.push({
      t: "line",
      x1: margin,
      y1: 0,
      x2: margin,
      y2: tick,
      width: 0.2,
      color: MARK_COLORS.tick,
    });
    shapes.push({
      t: "line",
      x1: margin,
      y1: tileH - tick,
      x2: margin,
      y2: tileH,
      width: 0.2,
      color: MARK_COLORS.tick,
    });
  }

  if (row > 0) {
    shapes.push({
      t: "line",
      x1: 0,
      y1: margin,
      x2: tick,
      y2: margin,
      width: 0.2,
      color: MARK_COLORS.tick,
    });
    shapes.push({
      t: "line",
      x1: tileW - tick,
      y1: margin,
      x2: tileW,
      y2: margin,
      width: 0.2,
      color: MARK_COLORS.tick,
    });
  }

  if (col < cols - 1) {
    const x = margin + printableW - overlap;
    shapes.push({
      t: "line",
      x1: x,
      y1: margin,
      x2: x,
      y2: tileH - margin,
      width: 0.2,
      color: MARK_COLORS.guide,
      dash: [2, 1.5],
    });
  }

  if (row < rows - 1) {
    const y = margin + printableH - overlap;
    shapes.push({
      t: "line",
      x1: margin,
      y1: y,
      x2: tileW - margin,
      y2: y,
      width: 0.2,
      color: MARK_COLORS.guide,
      dash: [2, 1.5],
    });
  }

  if (margin >= 4) {
    shapes.push({
      t: "text",
      x: margin,
      y: tileH - margin / 2 + 1,
      text: label ?? tileLabel(row, rows, col, cols),
      size: 6,
      color: MARK_COLORS.tick,
    });
  }

  return shapes;
}

/**
 * A 50 mm (or 2 in) ruler printed only on the first sheet, in a strip that
 * the next sheet will cover. If it measures short, the printer scaled the
 * page and the rest should not be printed yet.
 */
function makeCheckRuler({
  tileW,
  tileH,
  margin,
  overlap,
  rows,
  cols,
  inches = false,
}) {
  const length = inches ? 50.8 : 50;
  const label = inches ? "2 in" : "50 mm";
  const printableW = tileW - 2 * margin;
  const printableH = tileH - 2 * margin;

  // A multi-row poster has room below the artwork. Put the ruler there,
  // inside the strip that the next row covers.
  if (rows > 1 && overlap >= 5) {
    const lineY = margin + printableH - overlap + overlap / 2;
    const barHeight = Math.min(overlap - 1, 7);
    const barX = margin + 4;
    const barWidth = length + 20;

    if (barX + barWidth > margin + printableW - (cols > 1 ? overlap : 0) - 2) {
      return null;
    }

    const lineX = barX + 16;
    const tick = Math.min(1.8, barHeight / 2 - 0.3);

    return {
      where: "bottom",
      lengthMm: length,
      label,
      shapes: [
        {
          t: "rect",
          x: barX,
          y: lineY - barHeight / 2,
          w: barWidth,
          h: barHeight,
          fill: CMYK_WHITE,
        },
        {
          t: "text",
          x: barX + 1,
          y: lineY + 0.9,
          text: label,
          size: 7,
          bold: true,
        },
        {
          t: "line",
          x1: lineX,
          y1: lineY,
          x2: lineX + length,
          y2: lineY,
          width: 0.25,
          color: CMYK_BLACK,
        },
        {
          t: "line",
          x1: lineX + 0.2,
          y1: lineY - tick,
          x2: lineX + 0.2,
          y2: lineY + tick,
          width: 0.4,
          color: CMYK_BLACK,
        },
        {
          t: "line",
          x1: lineX + length - 0.2,
          y1: lineY - tick,
          x2: lineX + length - 0.2,
          y2: lineY + tick,
          width: 0.4,
          color: CMYK_BLACK,
        },
      ],
    };
  }

  // A single row of several columns has no row below; use the right margin.
  if (rows === 1 && cols > 1 && overlap >= 8) {
    const lineX = margin + printableW - overlap / 2;
    const barHeight = Math.min(overlap - 1, 9);
    const barY = margin + 4;
    const barWidth = length + 10;

    if (barY + barWidth > margin + printableH - 2) return null;

    const lineY = barY + 7;
    const tick = Math.min(1.8, barHeight / 2 - 0.3);

    return {
      where: "right",
      lengthMm: length,
      label,
      shapes: [
        {
          t: "rect",
          x: lineX - barHeight / 2,
          y: barY,
          w: barHeight,
          h: barWidth,
          fill: CMYK_WHITE,
        },
        {
          t: "text",
          x: lineX,
          y: barY + 4.5,
          text: label,
          size: 6,
          bold: true,
          align: "center",
        },
        {
          t: "line",
          x1: lineX,
          y1: lineY,
          x2: lineX,
          y2: lineY + length,
          width: 0.25,
          color: CMYK_BLACK,
        },
        {
          t: "line",
          x1: lineX - tick,
          y1: lineY + 0.2,
          x2: lineX + tick,
          y2: lineY + 0.2,
          width: 0.4,
          color: CMYK_BLACK,
        },
        {
          t: "line",
          x1: lineX - tick,
          y1: lineY + length - 0.2,
          x2: lineX + tick,
          y2: lineY + length - 0.2,
          width: 0.4,
          color: CMYK_BLACK,
        },
      ],
    };
  }

  return null;
}

  Object.assign(global.PosterKit, {
    CMYK_BLACK,
    CMYK_WHITE,
    MARK_COLORS,
    cmykToCss,
    tileLabel,
    makeTileMarks,
    makeCheckRuler,
  });
})(window);
