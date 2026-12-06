export type Paper = 'A4' | 'Letter';
export type Flip = 'long' | 'short';

export type ImposeSettings = {
  paper: Paper;
  flip: Flip;
  guides: boolean;
  numbers: boolean;
};

export type SheetMapping = {
  front: Array<number | null>;
  back: Array<number | null>;
};

export function paperDims(paper: Paper): { width: number; height: number } {
  return paper === 'Letter' ? { width: 792, height: 612 } : { width: 842, height: 595 };
}

export function computeMapping(total: number, flip: Flip): { sheets: number; mapping: SheetMapping[] } {
  const sheets = Math.ceil(total / 4);
  const mapping: SheetMapping[] = [];
  const g = (index: number) => (index < total ? index : null);
  for (let index = 0; index < sheets; index += 1) {
    const front: Array<number | null> = [g(index * 2), g(sheets * 2 + index * 2)];
    let back: Array<number | null> = [g(index * 2 + 1), g(sheets * 2 + index * 2 + 1)];
    if (flip === 'short') back = [back[1], back[0]];
    mapping.push({ front, back });
  }
  return { sheets, mapping };
}

export function savedPercent(total: number): number {
  if (!total) return 50;
  const sheets = Math.ceil(total / 4);
  const normalSheets = Math.ceil(total / 2);
  return Math.round((1 - sheets / Math.max(1, normalSheets)) * 100);
}
