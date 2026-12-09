import { describe, expect, it } from 'vitest';
import { PAPER_SIZES, TARGET_SIZES, calculateGrid, formatLength, planPoster } from './layout';

describe('poster tiling layout', () => {
  const a4 = PAPER_SIZES.a4;
  const a1 = TARGET_SIZES.a1;

  it('chooses the orientation with fewer sheets automatically', () => {
    const grid = calculateGrid(a1.w, a1.h, a4.w, a4.h, 5, 10, 'auto');
    expect(grid).not.toBeNull();
    expect(grid!.orientation).toBe('portrait');
    expect(grid!.sheets).toBe(12);
  });

  it('can force landscape pages even when auto would choose portrait', () => {
    const portrait = calculateGrid(a1.w, a1.h, a4.w, a4.h, 5, 10, 'portrait');
    const landscape = calculateGrid(a1.w, a1.h, a4.w, a4.h, 5, 10, 'landscape');
    expect(portrait).not.toBeNull();
    expect(landscape).not.toBeNull();
    expect(portrait!.orientation).toBe('portrait');
    expect(landscape!.orientation).toBe('landscape');
    expect(landscape!.tileW).toBeGreaterThan(landscape!.tileH);
    expect(landscape!.sheets).toBe(15);
  });

  it('keeps landscape output pages wide and portrait output pages tall', () => {
    const landscape = planPoster({
      targetW: 594,
      targetH: 841,
      paperW: a4.w,
      paperH: a4.h,
      margin: 5,
      overlap: 10,
      orientation: 'landscape',
      sourceW: 595,
      sourceH: 842
    });
    expect(landscape).not.toBeNull();
    expect(landscape!.tileW).toBe(297);
    expect(landscape!.tileH).toBe(210);
    expect(landscape!.sheets).toBe(15);

    const portrait = planPoster({
      targetW: 594,
      targetH: 841,
      paperW: a4.w,
      paperH: a4.h,
      margin: 5,
      overlap: 10,
      orientation: 'portrait',
      sourceW: 595,
      sourceH: 842
    });
    expect(portrait!.tileW).toBe(210);
    expect(portrait!.tileH).toBe(297);
  });

  it('omits blank sheets from the plan', () => {
    const plan = planPoster({
      targetW: 594,
      targetH: 841,
      paperW: a4.w,
      paperH: a4.h,
      margin: 5,
      overlap: 10,
      orientation: 'portrait',
      fitMode: 'fit',
      sourceW: 1800,
      sourceH: 600
    });
    expect(plan).not.toBeNull();
    expect(plan!.fullSheets).toBe(12);
    expect(plan!.sheets).toBe(4);
    expect(plan!.usedCols).toBe(4);
    expect(plan!.usedRows).toBe(1);
    expect(plan!.tiles).toHaveLength(4);
    expect(plan!.tiles.every((tile) => tile.art !== null)).toBe(true);
  });

  it('auto-selects orientation using the sheets that really print', () => {
    const plan = planPoster({
      targetW: 594,
      targetH: 841,
      paperW: a4.w,
      paperH: a4.h,
      margin: 5,
      overlap: 10,
      orientation: 'auto',
      fitMode: 'fit',
      sourceW: 1800,
      sourceH: 600
    });
    expect(plan).not.toBeNull();
    expect(plan!.orientation).toBe('portrait');
    expect(plan!.sheets).toBe(4);
    expect(plan!.sheets).toBeLessThan(plan!.fullSheets);
  });

  it('places fit and fill artwork differently', () => {
    const fit = planPoster({
      targetW: 400,
      targetH: 400,
      paperW: a4.w,
      paperH: a4.h,
      sourceW: 800,
      sourceH: 400,
      fitMode: 'fit'
    });
    const fill = planPoster({
      targetW: 400,
      targetH: 400,
      paperW: a4.w,
      paperH: a4.h,
      sourceW: 800,
      sourceH: 400,
      fitMode: 'fill'
    });
    expect(fit!.placement!.scale).toBe(0.5);
    expect(fit!.placement!.imgY0).toBe(100);
    expect(fill!.placement!.scale).toBe(1);
    expect(fill!.placement!.imgX0).toBe(-200);
  });

  it('formats lengths without noisy decimals', () => {
    expect(formatLength(210, 'mm')).toBe('210');
    expect(formatLength(25.4, 'in')).toBe('1');
    expect(formatLength(25.4, 'cm')).toBe('2.5');
  });
});
