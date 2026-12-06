import { describe, expect, it } from 'vitest';
import { computeMapping, savedPercent } from './mapping';

describe('cut and stack imposition', () => {
  it('maps eight pages into two cut-and-stack sheets', () => {
    const { sheets, mapping } = computeMapping(8, 'long');
    expect(sheets).toBe(2);
    expect(mapping).toEqual([
      { front: [0, 4], back: [1, 5] },
      { front: [2, 6], back: [3, 7] }
    ]);
  });

  it('reverses back halves for short-edge duplex', () => {
    const { mapping } = computeMapping(8, 'short');
    expect(mapping[0].back).toEqual([5, 1]);
    expect(mapping[1].back).toEqual([7, 3]);
  });

  it('pads incomplete signatures with blanks', () => {
    const { sheets, mapping } = computeMapping(6, 'long');
    expect(sheets).toBe(2);
    expect(mapping[1]).toEqual({ front: [2, null], back: [3, null] });
  });

  it('calculates paper savings relative to ordinary duplex', () => {
    expect(savedPercent(0)).toBe(50);
    expect(savedPercent(1)).toBe(0);
    expect(savedPercent(4)).toBe(50);
    expect(savedPercent(8)).toBe(50);
    expect(savedPercent(12)).toBe(50);
  });
});
