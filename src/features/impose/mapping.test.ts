import { describe, expect, it } from 'vitest';
import { buildBookletOrder, computeMapping, savedPercent } from './mapping';

describe('booklet imposition', () => {
  it('builds the saddle-stitch walk for eight pages', () => {
    expect(buildBookletOrder(8)).toEqual([7, 0, 1, 6, 5, 2, 3, 4]);
  });

  it('pairs eight pages into two duplex sheets', () => {
    const { sheets, sides, padded, mapping } = computeMapping(8, 'short');
    expect(sheets).toBe(2);
    expect(sides).toBe(4);
    expect(padded).toBe(8);
    expect(mapping).toEqual([
      { front: [7, 0], back: [1, 6], backRotation: 0 },
      { front: [5, 2], back: [3, 4], backRotation: 0 }
    ]);
  });

  it('pads incomplete signatures with blanks', () => {
    const { sheets, padded, mapping } = computeMapping(6, 'short');
    expect(sheets).toBe(2);
    expect(padded).toBe(8);
    expect(mapping).toEqual([
      { front: [null, 0], back: [1, null], backRotation: 0 },
      { front: [5, 2], back: [3, 4], backRotation: 0 }
    ]);
  });

  it('rotates back sides for long-edge duplex printers', () => {
    const { mapping } = computeMapping(8, 'long');
    expect(mapping[0].backRotation).toBe(180);
    expect(mapping[1].backRotation).toBe(180);
    expect(mapping[0].front).toEqual([7, 0]);
  });

  it('calculates paper savings relative to ordinary duplex', () => {
    expect(savedPercent(0)).toBe(50);
    expect(savedPercent(1)).toBe(0);
    expect(savedPercent(4)).toBe(50);
    expect(savedPercent(8)).toBe(50);
    expect(savedPercent(12)).toBe(50);
  });
});
