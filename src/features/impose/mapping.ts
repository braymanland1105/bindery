export type Paper = 'A4' | 'Letter';
export type Flip = 'long' | 'short';

export type ImposeSettings = {
  paper: Paper;
  flip: Flip;
  guides: boolean;
  numbers: boolean;
};

export type BookletSide = [number | null, number | null];

export type SheetMapping = {
  front: BookletSide;
  back: BookletSide;
  /** Extra rotation applied to the back side so long-edge duplex prints upright. */
  backRotation: 0 | 180;
};

/**
 * Saddle-stitch imposition order, ported from the standalone booklet tool.
 *
 * For eight pages this returns [7, 0, 1, 6, 5, 2, 3, 4], which becomes:
 *   side 1: page 8 | page 1
 *   side 2: page 2 | page 7
 *   side 3: page 6 | page 3
 *   side 4: page 4 | page 5
 *
 * Indexes beyond the document are kept so the page count can be padded to a
 * multiple of four; they render as blank halves.
 */
export function buildBookletOrder(pageCount: number): number[] {
  if (!Number.isInteger(pageCount) || pageCount < 1) return [];
  const order: number[] = [];
  let low = 0;
  let high = 4 * Math.ceil(pageCount / 4) - 1;
  while (low < high) {
    order.push(high, low, low + 1, high - 1);
    low += 2;
    high -= 2;
  }
  return order;
}

/** Landscape sheet dimensions in PDF points. */
export function paperDims(paper: Paper): { width: number; height: number } {
  return paper === 'Letter'
    ? { width: 792, height: 612 }
    : { width: 841.89, height: 595.28 };
}

export function computeMapping(
  total: number,
  flip: Flip = 'short'
): {
  sheets: number;
  sides: number;
  padded: number;
  mapping: SheetMapping[];
} {
  const padded = total > 0 ? 4 * Math.ceil(total / 4) : 0;
  const order = buildBookletOrder(total);
  const mapping: SheetMapping[] = [];
  const page = (index: number): number | null => (index < total ? index : null);
  const backRotation: 0 | 180 = flip === 'long' ? 180 : 0;

  for (let index = 0; index < order.length; index += 4) {
    mapping.push({
      front: [page(order[index]), page(order[index + 1])],
      back: [page(order[index + 2]), page(order[index + 3])],
      backRotation
    });
  }

  return {
    sheets: mapping.length,
    sides: order.length / 2,
    padded,
    mapping
  };
}

export function savedPercent(total: number): number {
  if (!total) return 50;
  const sheets = Math.ceil(total / 4);
  const normalSheets = Math.ceil(total / 2);
  return Math.round((1 - sheets / Math.max(1, normalSheets)) * 100);
}
