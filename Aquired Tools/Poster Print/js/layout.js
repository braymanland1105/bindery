/* layout.js — classic-script build, no modules, no server. */
(function (global) {
  "use strict";
  global.PosterKit = global.PosterKit || {};

/**
 * Poster tiling geometry.
 *
 * This is the heart of the mechanism, ported from the downloaded
 * r-38125-… chunk (webpack module 16129) and the generation loop in
 * r-23462-… (module 23462).
 *
 * Coordinates are millimetres unless a name says otherwise. A "tile" is one
 * sheet of printer paper. Inside every sheet there is a non-printable margin
 * and, at every join, an overlap that is duplicated on both neighbouring
 * sheets so trimming errors do not open a white gap.
 */

const DEFAULT_MARGIN_MM = 5;
const DEFAULT_OVERLAP_MM = 10;

/** Paper sizes offered by the original splitter (portrait dimensions). */
const PAPER_SIZES = {
  a4: { slug: "a4", name: "A4 (210 × 297 mm)", short: "A4", w: 210, h: 297 },
  letter: {
    slug: "letter",
    name: "US Letter, 8.5 × 11 in (216 × 279 mm)",
    short: "Letter",
    w: 215.9,
    h: 279.4,
  },
  a3: { slug: "a3", name: "A3 (297 × 420 mm)", short: "A3", w: 297, h: 420 },
  tabloid: {
    slug: "tabloid",
    name: "Tabloid, 11 × 17 in (279 × 432 mm)",
    short: "Tabloid",
    w: 279.4,
    h: 431.8,
  },
};

/** Target poster presets from the original English page. */
const TARGET_SIZES = {
  a0: { slug: "a0", name: "A0 (841 × 1189 mm)", w: 841, h: 1189 },
  a1: { slug: "a1", name: "A1 (594 × 841 mm)", w: 594, h: 841 },
  a2: { slug: "a2", name: "A2 (420 × 594 mm)", w: 420, h: 594 },
  a3: { slug: "a3", name: "A3 (297 × 420 mm)", w: 297, h: 420 },
  b1: { slug: "b1", name: "B1 (707 × 1000 mm)", w: 707, h: 1000 },
  "24x36": {
    slug: "24x36",
    name: "24 × 36 in (610 × 914 mm)",
    w: 609.6,
    h: 914.4,
  },
  "18x24": {
    slug: "18x24",
    name: "18 × 24 in (457 × 610 mm)",
    w: 457.2,
    h: 609.6,
  },
};

function validNumber(...values) {
  return values.every((value) => Number.isFinite(value));
}

/**
 * Grid for one fixed paper orientation.
 *
 * Why the formula works: a run of `n` tiles exposes
 * `n * (tile - 2*margin - overlap) + overlap` millimetres of artwork,
 * because every join shares one overlap strip. Solving for the smallest
 * integer `n` gives ceil((target - overlap) / usable).
 */
function gridForOrientation(
  targetW,
  targetH,
  paperW,
  paperH,
  margin,
  overlap,
  orientation,
) {
  if (
    !validNumber(targetW, targetH, paperW, paperH, margin, overlap) ||
    targetW <= 0 ||
    targetH <= 0 ||
    margin < 0 ||
    overlap < 0
  ) {
    return null;
  }

  const [tileW, tileH] =
    orientation === "portrait" ? [paperW, paperH] : [paperH, paperW];

  const usableW = tileW - 2 * margin - overlap;
  const usableH = tileH - 2 * margin - overlap;
  if (usableW <= 0 || usableH <= 0) return null;

  const cols = Math.max(1, Math.ceil((targetW - overlap) / usableW));
  const rows = Math.max(1, Math.ceil((targetH - overlap) / usableH));

  return {
    orientation,
    cols,
    rows,
    sheets: cols * rows,
    tileW,
    tileH,
  };
}

/**
 * Choose portrait or landscape paper by sheet count, then by how much paper
 * area is wasted. This mirrors module 16129 exactly.
 */
function calculateGrid(
  targetW,
  targetH,
  paperW,
  paperH,
  margin,
  overlap,
) {
  const portrait = gridForOrientation(
    targetW,
    targetH,
    paperW,
    paperH,
    margin,
    overlap,
    "portrait",
  );
  const landscape = gridForOrientation(
    targetW,
    targetH,
    paperW,
    paperH,
    margin,
    overlap,
    "landscape",
  );

  if (!portrait && !landscape) return null;
  if (!portrait) return landscape;
  if (!landscape) return portrait;
  if (landscape.sheets !== portrait.sheets) {
    return landscape.sheets < portrait.sheets ? landscape : portrait;
  }

  const wastedArea = (grid) => {
    const printableW = grid.tileW - 2 * margin;
    const printableH = grid.tileH - 2 * margin;
    return (
      (grid.cols * (printableW - overlap) + overlap) *
        (grid.rows * (printableH - overlap) + overlap) -
      targetW * targetH
    );
  };

  return wastedArea(landscape) < wastedArea(portrait) ? landscape : portrait;
}

/**
 * How the source artwork is placed on the finished poster.
 *
 * `sourceW` / `sourceH` are in the source's own units: pixels for an image,
 * PDF points for a PDF page. The returned `scale` is therefore mm per source
 * unit.
 */
function calculatePlacement(
  sourceW,
  sourceH,
  targetW,
  targetH,
  fitMode = "fit",
) {
  if (
    !validNumber(sourceW, sourceH, targetW, targetH) ||
    sourceW <= 0 ||
    sourceH <= 0
  ) {
    return null;
  }

  const scale =
    fitMode === "fill"
      ? Math.max(targetW / sourceW, targetH / sourceH)
      : Math.min(targetW / sourceW, targetH / sourceH);

  const dispW = sourceW * scale;
  const dispH = sourceH * scale;

  return {
    scale,
    dispW,
    dispH,
    imgX0: (targetW - dispW) / 2,
    imgY0: (targetH - dispH) / 2,
    targetW,
    targetH,
    fitMode,
  };
}

function intersection(a, b) {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/**
 * Build the full tile plan.
 *
 * Each tile has:
 *  - `posterX/posterY`: where the sheet's printable area starts on the poster;
 *  - `printableW/printableH`: the area one sheet can actually print;
 *  - `coverageW/coverageH`: the part that is unique to this sheet after the
 *    next sheet's overlap is accounted for;
 *  - `art`: the rectangle of placed artwork visible on this sheet;
 *  - `source`: the same rectangle expressed in source pixels / PDF points;
 *  - `dest`: the same rectangle expressed in tile millimetres.
 */
function planPoster({
  targetW,
  targetH,
  paperW,
  paperH,
  margin = DEFAULT_MARGIN_MM,
  overlap = DEFAULT_OVERLAP_MM,
  fitMode = "fit",
  sourceW,
  sourceH,
}) {
  const grid = calculateGrid(
    targetW,
    targetH,
    paperW,
    paperH,
    margin,
    overlap,
  );
  if (!grid) return null;

  const placement = calculatePlacement(
    sourceW,
    sourceH,
    targetW,
    targetH,
    fitMode,
  );

  const printableW = grid.tileW - 2 * margin;
  const printableH = grid.tileH - 2 * margin;
  const stepX = printableW - overlap;
  const stepY = printableH - overlap;

  const tiles = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      const posterX = col * stepX;
      const posterY = row * stepY;
      const coverageX1 = Math.min(posterX + printableW, targetW);
      const coverageY1 = Math.min(posterY + printableH, targetH);

      const tile = {
        index: row * grid.cols + col,
        row,
        col,
        posterX,
        posterY,
        coverageW: Math.max(0, coverageX1 - posterX),
        coverageH: Math.max(0, coverageY1 - posterY),
        printableW,
        printableH,
        art: null,
        source: null,
        dest: null,
      };

      if (placement) {
        const art = intersection(
          { x0: posterX, y0: posterY, x1: coverageX1, y1: coverageY1 },
          {
            x0: placement.imgX0,
            y0: placement.imgY0,
            x1: placement.imgX0 + placement.dispW,
            y1: placement.imgY0 + placement.dispH,
          },
        );

        if (art) {
          tile.art = art;
          tile.source = {
            x: (art.x0 - placement.imgX0) / placement.scale,
            y: (art.y0 - placement.imgY0) / placement.scale,
            w: (art.x1 - art.x0) / placement.scale,
            h: (art.y1 - art.y0) / placement.scale,
          };
          tile.dest = {
            x: margin + (art.x0 - posterX),
            y: margin + (art.y0 - posterY),
            w: art.x1 - art.x0,
            h: art.y1 - art.y0,
          };
        }
      }

      tiles.push(tile);
    }
  }

  return {
    ...grid,
    targetW,
    targetH,
    margin,
    overlap,
    printableW,
    printableH,
    stepX,
    stepY,
    placement,
    tiles,
  };
}

/**
 * Preview geometry: poster is scaled to a small width, and the dashed joint
 * lines are placed at every sheet step. This matches the SVG preview in the
 * original React component.
 */
function previewGeometry(plan, maxDimension = 280) {
  if (!plan) return null;
  const scale = maxDimension / Math.max(plan.targetW, plan.targetH);
  const pw = plan.targetW * scale;
  const ph = plan.targetH * scale;
  const lines = [];

  for (let col = 1; col < plan.cols; col += 1) {
    const x = Math.min(col * plan.stepX, plan.targetW) * scale;
    lines.push({ x1: x, y1: 0, x2: x, y2: ph });
  }
  for (let row = 1; row < plan.rows; row += 1) {
    const y = Math.min(row * plan.stepY, plan.targetH) * scale;
    lines.push({ x1: 0, y1: y, x2: pw, y2: y });
  }

  return { pw, ph, scale, lines };
}

/**
 * Approximate DPI of an image if it is placed on the chosen poster size.
 * Returns null for PDFs (their resolution is not a pixel grid).
 */
function imageDpi(source, plan) {
  if (!source || source.kind !== "image" || !plan || !plan.placement) {
    return null;
  }
  return Math.round(25.4 / plan.placement.scale);
}

  Object.assign(global.PosterKit, {
    DEFAULT_MARGIN_MM,
    DEFAULT_OVERLAP_MM,
    PAPER_SIZES,
    TARGET_SIZES,
    gridForOrientation,
    calculateGrid,
    calculatePlacement,
    planPoster,
    previewGeometry,
    imageDpi,
  });
})(window);
