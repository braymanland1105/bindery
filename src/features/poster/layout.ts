export type Unit = 'mm' | 'cm' | 'in';
export type PaperSlug = 'a4' | 'letter' | 'a3' | 'tabloid';
export type TargetSlug = 'a0' | 'a1' | 'a2' | 'a3' | 'b1' | '24x36' | '18x24';
export type PageOrientation = 'auto' | 'portrait' | 'landscape';
export type FitMode = 'fit' | 'fill';
export type PaperOrientation = 'portrait' | 'landscape';

export const MM_PER_INCH = 25.4;
export const PT_PER_INCH = 72;
export const PT_PER_MM = PT_PER_INCH / MM_PER_INCH;

export const DEFAULT_MARGIN_MM = 5;
export const DEFAULT_OVERLAP_MM = 10;

export const PAPER_SIZES: Record<PaperSlug, { slug: PaperSlug; name: string; short: string; w: number; h: number }> = {
  a4: { slug: 'a4', name: 'A4 · 210 × 297 mm', short: 'A4', w: 210, h: 297 },
  letter: { slug: 'letter', name: 'US Letter · 8.5 × 11 in', short: 'Letter', w: 215.9, h: 279.4 },
  a3: { slug: 'a3', name: 'A3 · 297 × 420 mm', short: 'A3', w: 297, h: 420 },
  tabloid: { slug: 'tabloid', name: 'Tabloid · 11 × 17 in', short: 'Tabloid', w: 279.4, h: 431.8 }
};

export const TARGET_SIZES: Record<TargetSlug, { slug: TargetSlug; name: string; w: number; h: number }> = {
  a0: { slug: 'a0', name: 'A0 · 841 × 1189 mm', w: 841, h: 1189 },
  a1: { slug: 'a1', name: 'A1 · 594 × 841 mm', w: 594, h: 841 },
  a2: { slug: 'a2', name: 'A2 · 420 × 594 mm', w: 420, h: 594 },
  a3: { slug: 'a3', name: 'A3 · 297 × 420 mm', w: 297, h: 420 },
  b1: { slug: 'b1', name: 'B1 · 707 × 1000 mm', w: 707, h: 1000 },
  '24x36': { slug: '24x36', name: '24 × 36 in · 610 × 914 mm', w: 609.6, h: 914.4 },
  '18x24': { slug: '18x24', name: '18 × 24 in · 457 × 610 mm', w: 457.2, h: 609.6 }
};

export const UNIT_STEP: Record<Unit, number> = { mm: 0.5, cm: 0.1, in: 0.125 };

export const DOT_SPACINGS_MM = [4, 6, 8, 12, 16];
export const HALFTONE_ANGLES = [0, 15, 30, 45];
export const HALFTONE_CONTRASTS = [1, 1.5, 2.2];
export const HALFTONE_SHAPES = ['circle', 'square', 'line'] as const;
export type HalftoneShape = (typeof HALFTONE_SHAPES)[number];
export type HalftoneEffect = 'none' | 'black' | 'colour';

export type HalftoneStyle = {
  shape: HalftoneShape;
  angle: number;
  contrast: number;
  invert: boolean;
};

export const DEFAULT_HALFTONE_STYLE: HalftoneStyle = {
  shape: 'circle',
  angle: 0,
  contrast: 1,
  invert: false
};

function validNumber(...values: number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

export function toUnit(mm: number, unit: Unit): number {
  if (unit === 'cm') return mm / 10;
  if (unit === 'in') return mm / MM_PER_INCH;
  return mm;
}

export function fromUnit(value: number, unit: Unit): number {
  if (unit === 'cm') return value * 10;
  if (unit === 'in') return value * MM_PER_INCH;
  return value;
}

export function formatLength(mm: number, unit: Unit): string {
  const digits = unit === 'in' ? 2 : 1;
  const factor = 10 ** digits;
  return String(Math.round(toUnit(mm, unit) * factor) / factor);
}

export function mmToPt(mm: number): number {
  return mm * PT_PER_MM;
}

export function ptToMm(pt: number): number {
  return pt / PT_PER_MM;
}

export function gridForOrientation(
  targetW: number,
  targetH: number,
  paperW: number,
  paperH: number,
  margin: number,
  overlap: number,
  orientation: PaperOrientation
): {
  orientation: PaperOrientation;
  cols: number;
  rows: number;
  sheets: number;
  tileW: number;
  tileH: number;
} | null {
  if (
    !validNumber(targetW, targetH, paperW, paperH, margin, overlap) ||
    targetW <= 0 ||
    targetH <= 0 ||
    margin < 0 ||
    overlap < 0
  ) {
    return null;
  }

  const [tileW, tileH] = orientation === 'portrait' ? [paperW, paperH] : [paperH, paperW];
  const usableW = tileW - 2 * margin - overlap;
  const usableH = tileH - 2 * margin - overlap;
  if (usableW <= 0 || usableH <= 0) return null;

  const cols = Math.max(1, Math.ceil((targetW - overlap) / usableW));
  const rows = Math.max(1, Math.ceil((targetH - overlap) / usableH));
  return { orientation, cols, rows, sheets: cols * rows, tileW, tileH };
}

function wastedArea(
  grid: NonNullable<ReturnType<typeof gridForOrientation>>,
  targetW: number,
  targetH: number,
  margin: number,
  overlap: number
): number {
  const printableW = grid.tileW - 2 * margin;
  const printableH = grid.tileH - 2 * margin;
  return (
    (grid.cols * (printableW - overlap) + overlap) * (grid.rows * (printableH - overlap) + overlap) -
    targetW * targetH
  );
}

/**
 * Pick the tile grid. "auto" favours fewer sheets, then less wasted paper.
 * Forcing portrait or landscape is what makes landscape poster pages possible
 * even when the automatic choice would be portrait.
 */
export function calculateGrid(
  targetW: number,
  targetH: number,
  paperW: number,
  paperH: number,
  margin: number,
  overlap: number,
  requested: PageOrientation = 'auto'
): {
  orientation: PaperOrientation;
  cols: number;
  rows: number;
  sheets: number;
  tileW: number;
  tileH: number;
} | null {
  const orientations: PaperOrientation[] =
    requested === 'auto' ? ['portrait', 'landscape'] : [requested];
  const candidates = orientations
    .map((orientation) => gridForOrientation(targetW, targetH, paperW, paperH, margin, overlap, orientation))
    .filter((grid): grid is NonNullable<typeof grid> => !!grid);

  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];

  const [portrait, landscape] = candidates;
  if (portrait.sheets !== landscape.sheets) {
    return landscape.sheets < portrait.sheets ? landscape : portrait;
  }
  return wastedArea(landscape, targetW, targetH, margin, overlap) <
    wastedArea(portrait, targetW, targetH, margin, overlap)
    ? landscape
    : portrait;
}

export function calculatePlacement(
  sourceW: number,
  sourceH: number,
  targetW: number,
  targetH: number,
  fitMode: FitMode = 'fit'
): {
  scale: number;
  dispW: number;
  dispH: number;
  imgX0: number;
  imgY0: number;
  targetW: number;
  targetH: number;
  fitMode: FitMode;
} | null {
  if (!validNumber(sourceW, sourceH, targetW, targetH) || sourceW <= 0 || sourceH <= 0) {
    return null;
  }
  const scale =
    fitMode === 'fill'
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
    fitMode
  };
}

function intersection(
  a: { x0: number; y0: number; x1: number; y1: number },
  b: { x0: number; y0: number; x1: number; y1: number }
) {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

export type PosterTile = {
  index: number;
  row: number;
  col: number;
  posterX: number;
  posterY: number;
  coverageW: number;
  coverageH: number;
  printableW: number;
  printableH: number;
  art: { x0: number; y0: number; x1: number; y1: number } | null;
  source: { x: number; y: number; w: number; h: number } | null;
  dest: { x: number; y: number; w: number; h: number } | null;
};

export type PosterPlan = {
  orientation: PaperOrientation;
  /** Full rectangular grid needed to span the target. */
  cols: number;
  rows: number;
  /** Sheets that actually contain artwork. Blank sheets are omitted. */
  sheets: number;
  fullSheets: number;
  usedCols: number;
  usedRows: number;
  usedColStart: number;
  usedRowStart: number;
  usedColEnd: number;
  usedRowEnd: number;
  /** Size of the block of paper that will actually be printed. */
  usedW: number;
  usedH: number;
  tileW: number;
  tileH: number;
  targetW: number;
  targetH: number;
  margin: number;
  overlap: number;
  printableW: number;
  printableH: number;
  stepX: number;
  stepY: number;
  placement: ReturnType<typeof calculatePlacement>;
  /** Only tiles that contain artwork, in reading order. */
  tiles: PosterTile[];
};

type RawGrid = NonNullable<ReturnType<typeof gridForOrientation>>;

function buildPlanForGrid(
  grid: RawGrid,
  options: {
    targetW: number;
    targetH: number;
    margin: number;
    overlap: number;
    placement: NonNullable<ReturnType<typeof calculatePlacement>>;
  }
): PosterPlan {
  const { targetW, targetH, margin, overlap, placement } = options;
  const printableW = grid.tileW - 2 * margin;
  const printableH = grid.tileH - 2 * margin;
  const stepX = printableW - overlap;
  const stepY = printableH - overlap;
  const allTiles: PosterTile[] = [];

  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      const posterX = col * stepX;
      const posterY = row * stepY;
      const coverageX1 = Math.min(posterX + printableW, targetW);
      const coverageY1 = Math.min(posterY + printableH, targetH);

      const tile: PosterTile = {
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
        dest: null
      };

      const art = intersection(
        { x0: posterX, y0: posterY, x1: coverageX1, y1: coverageY1 },
        {
          x0: placement.imgX0,
          y0: placement.imgY0,
          x1: placement.imgX0 + placement.dispW,
          y1: placement.imgY0 + placement.dispH
        }
      );
      if (art) {
        tile.art = art;
        tile.source = {
          x: (art.x0 - placement.imgX0) / placement.scale,
          y: (art.y0 - placement.imgY0) / placement.scale,
          w: (art.x1 - art.x0) / placement.scale,
          h: (art.y1 - art.y0) / placement.scale
        };
        tile.dest = {
          x: margin + (art.x0 - posterX),
          y: margin + (art.y0 - posterY),
          w: art.x1 - art.x0,
          h: art.y1 - art.y0
        };
      }

      allTiles.push(tile);
    }
  }

  const tiles = allTiles.filter((tile) => tile.art !== null);
  const usedColStart = tiles.length ? Math.min(...tiles.map((tile) => tile.col)) : 0;
  const usedRowStart = tiles.length ? Math.min(...tiles.map((tile) => tile.row)) : 0;
  const usedColEnd = tiles.length ? Math.max(...tiles.map((tile) => tile.col)) : -1;
  const usedRowEnd = tiles.length ? Math.max(...tiles.map((tile) => tile.row)) : -1;
  const usedX0 = usedColStart * stepX;
  const usedY0 = usedRowStart * stepY;
  const usedX1 = tiles.length ? Math.min(usedColEnd * stepX + printableW, targetW) : 0;
  const usedY1 = tiles.length ? Math.min(usedRowEnd * stepY + printableH, targetH) : 0;

  return {
    ...grid,
    sheets: tiles.length,
    fullSheets: allTiles.length,
    usedCols: tiles.length ? usedColEnd - usedColStart + 1 : 0,
    usedRows: tiles.length ? usedRowEnd - usedRowStart + 1 : 0,
    usedColStart,
    usedRowStart,
    usedColEnd,
    usedRowEnd,
    usedW: Math.max(0, usedX1 - usedX0),
    usedH: Math.max(0, usedY1 - usedY0),
    targetW,
    targetH,
    margin,
    overlap,
    printableW,
    printableH,
    stepX,
    stepY,
    placement,
    tiles
  };
}

function usedPaperArea(plan: PosterPlan): number {
  return plan.usedW * plan.usedH;
}

export function planPoster(options: {
  targetW: number;
  targetH: number;
  paperW: number;
  paperH: number;
  margin?: number;
  overlap?: number;
  fitMode?: FitMode;
  orientation?: PageOrientation;
  sourceW: number;
  sourceH: number;
}): PosterPlan | null {
  const margin = options.margin ?? DEFAULT_MARGIN_MM;
  const overlap = options.overlap ?? DEFAULT_OVERLAP_MM;
  const placement = calculatePlacement(
    options.sourceW,
    options.sourceH,
    options.targetW,
    options.targetH,
    options.fitMode ?? 'fit'
  );
  if (!placement) return null;

  const requested = options.orientation ?? 'auto';
  const orientations: PaperOrientation[] = requested === 'auto' ? ['portrait', 'landscape'] : [requested];
  const plans = orientations
    .map((orientation) => {
      const grid = gridForOrientation(
        options.targetW,
        options.targetH,
        options.paperW,
        options.paperH,
        margin,
        overlap,
        orientation
      );
      return grid ? buildPlanForGrid(grid, { targetW: options.targetW, targetH: options.targetH, margin, overlap, placement }) : null;
    })
    .filter((plan): plan is PosterPlan => plan !== null);

  if (!plans.length) return null;
  if (plans.length === 1) return plans[0];

  // Auto mode compares the paper that will really be printed, not the empty
  // rows and columns that surround fitted artwork.
  return plans.sort((a, b) => a.sheets - b.sheets || usedPaperArea(a) - usedPaperArea(b))[0];
}

export function imageDpi(
  source: { kind: string; width?: number; height?: number },
  plan: PosterPlan | null
): number | null {
  if (!plan || !plan.placement || source.kind !== 'image') return null;
  return Math.round(25.4 / plan.placement.scale);
}
