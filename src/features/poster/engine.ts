import {
  LineCapStyle,
  PDFDocument,
  PDFName,
  PDFNumber,
  StandardFonts,
  cmyk,
  clip,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFFont,
  type PDFPage
} from 'pdf-lib';
import {
  openPdfWithPassword,
  type PDFDocumentProxy,
  type PDFPageProxy
} from '../../lib/pdfjs';
import { savePdfWithoutMetadata } from '../../lib/pdfOptimize';
import { makeId, nextFrame } from '../../lib/format';
import {
  DEFAULT_HALFTONE_STYLE,
  DEFAULT_MARGIN_MM,
  DEFAULT_OVERLAP_MM,
  PAPER_SIZES,
  PT_PER_MM,
  calculatePlacement,
  ptToMm,
  type FitMode,
  type HalftoneEffect,
  type HalftoneShape,
  type HalftoneStyle,
  type PageOrientation,
  type PaperSlug,
  type PosterPlan,
  type PosterTile,
  type TargetSlug,
  planPoster
} from './layout';

export type PosterSource =
  | {
      kind: 'pdf';
      id: string;
      name: string;
      size: number;
      bytes: Uint8Array;
      pdfjsDoc: PDFDocumentProxy;
      pageNumber: number;
      pageCount: number;
      widthPt: number;
      heightPt: number;
      widthMm: number;
      heightMm: number;
      rotated: boolean;
    }
  | {
      kind: 'image';
      id: string;
      name: string;
      size: number;
      image: HTMLImageElement;
      width: number;
      height: number;
    };

export type PosterResult = {
  bytes: Uint8Array;
  sheets: number;
  cols: number;
  rows: number;
  orientation: string;
  elapsed: number;
};

export class PosterAbortedError extends Error {
  code = 'aborted';
  constructor() {
    super('Poster build cancelled.');
    this.name = 'PosterAbortedError';
  }
}

const LIMITS = {
  maxFileBytes: 150 * 1024 * 1024,
  maxImageMegapixels: 80,
  maxSheets: 120,
  maxTilePixels: 40_000_000,
  maxDots: 150_000
};

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The image could not be decoded.'));
    image.src = url;
  });
}

export async function loadPosterFile(file: File): Promise<PosterSource> {
  if (!file) throw new Error('Choose a file first.');
  if (file.size > LIMITS.maxFileBytes) {
    throw new Error(
      `That file is ${(file.size / 1024 / 1024).toFixed(0)} MB. The browser usually runs out of memory above ${Math.round(
        LIMITS.maxFileBytes / 1024 / 1024
      )} MB.`
    );
  }

  if (isPdf(file)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdfjsDoc = await openPdfWithPassword(bytes, file.name);
    const page = await pdfjsDoc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    return {
      kind: 'pdf',
      id: makeId('poster'),
      name: file.name,
      size: file.size,
      bytes,
      pdfjsDoc,
      pageNumber: 1,
      pageCount: pdfjsDoc.numPages,
      widthPt: viewport.width,
      heightPt: viewport.height,
      widthMm: ptToMm(viewport.width),
      heightMm: ptToMm(viewport.height),
      rotated: ((page.rotate % 360) + 360) % 360 !== 0 || ((page as { userUnit?: number }).userUnit ?? 1) !== 1
    };
  }

  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
    throw new Error('Choose a PNG, JPG, WebP image or a PDF.');
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const megapixels = (image.naturalWidth * image.naturalHeight) / 1e6;
    if (megapixels > LIMITS.maxImageMegapixels) {
      throw new Error(
        `That image decodes to ${megapixels.toFixed(0)} megapixels. Resize it to about ${LIMITS.maxImageMegapixels} MP first.`
      );
    }
    return {
      kind: 'image',
      id: makeId('poster'),
      name: file.name,
      size: file.size,
      image,
      width: image.naturalWidth,
      height: image.naturalHeight
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Switch a loaded PDF to another page, keeping the original bytes for vector output. */
export async function setPosterPdfPage(source: PosterSource, pageNumber: number): Promise<PosterSource> {
  if (source.kind !== 'pdf') return source;
  const page = await source.pdfjsDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  return {
    ...source,
    pageNumber,
    widthPt: viewport.width,
    heightPt: viewport.height,
    widthMm: ptToMm(viewport.width),
    heightMm: ptToMm(viewport.height),
    rotated: ((page.rotate % 360) + 360) % 360 !== 0 || ((page as { userUnit?: number }).userUnit ?? 1) !== 1
  };
}

export function sourceTarget(source: PosterSource | null): { w: number; h: number; name: string } | null {
  if (!source || source.kind !== 'pdf') return null;
  return {
    w: source.widthMm,
    h: source.heightMm,
    name: `Same as the PDF page · 100% (${source.widthMm.toFixed(1)} × ${source.heightMm.toFixed(1)} mm)`
  };
}

export function makePlan(options: {
  source: PosterSource | null;
  targetW: number;
  targetH: number;
  paperSlug: PaperSlug;
  margin: number;
  overlap: number;
  fitMode: FitMode;
  orientation: PageOrientation;
}): PosterPlan | null {
  const paper = PAPER_SIZES[options.paperSlug] ?? PAPER_SIZES.a4;
  const sourceW = options.source?.kind === 'image' ? options.source.width : options.source?.widthPt ?? 0;
  const sourceH = options.source?.kind === 'image' ? options.source.height : options.source?.heightPt ?? 0;
  if (!sourceW || !sourceH) return null;
  return planPoster({
    targetW: options.targetW,
    targetH: options.targetH,
    paperW: paper.w,
    paperH: paper.h,
    margin: options.margin,
    overlap: options.overlap,
    fitMode: options.fitMode,
    orientation: options.orientation,
    sourceW,
    sourceH
  });
}

/* ------------------------------------------------------------------ *
 * Preview rendering
 * ------------------------------------------------------------------ */

function drawImageSource(
  ctx: CanvasRenderingContext2D,
  source: Extract<PosterSource, { kind: 'image' }>,
  plan: PosterPlan,
  scale: number
): void {
  const p = plan.placement;
  if (!p) return;
  ctx.drawImage(
    source.image,
    0,
    0,
    source.width,
    source.height,
    p.imgX0 * scale,
    p.imgY0 * scale,
    p.dispW * scale,
    p.dispH * scale
  );
}

async function drawPdfPageToCanvas(
  ctx: CanvasRenderingContext2D,
  source: Extract<PosterSource, { kind: 'pdf' }>,
  plan: PosterPlan,
  scale: number
): Promise<void> {
  const p = plan.placement;
  if (!p) return;
  const page = await source.pdfjsDoc.getPage(source.pageNumber);
  const renderScale = p.scale * scale; // pixels per PDF point
  const viewport = page.getViewport({ scale: renderScale });
  await page.render({
    canvasContext: ctx,
    viewport,
    transform: [1, 0, 0, 1, p.imgX0 * scale, p.imgY0 * scale]
  }).promise;
}

async function renderPosterArt(
  source: PosterSource,
  plan: PosterPlan,
  widthPixels: number
): Promise<{ canvas: HTMLCanvasElement; imageData: ImageData } | null> {
  if (!plan.placement) return null;
  const width = Math.max(1, Math.round(widthPixels));
  const height = Math.max(1, Math.round((widthPixels * plan.targetH) / plan.targetW));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  const scale = width / plan.targetW;
  if (source.kind === 'image') {
    drawImageSource(ctx, source, plan, scale);
  } else {
    await drawPdfPageToCanvas(ctx, source, plan, scale);
  }
  return { canvas, imageData: ctx.getImageData(0, 0, width, height) };
}

export async function renderPosterPreview(
  source: PosterSource | null,
  plan: PosterPlan | null,
  maxPixels = 620,
  options: {
    effect?: HalftoneEffect;
    style?: HalftoneStyle;
    pitch?: number;
    shouldAbort?: () => boolean;
  } = {}
): Promise<HTMLCanvasElement | null> {
  if (!plan) return null;
  const scale = maxPixels / Math.max(plan.targetW, plan.targetH);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(plan.targetW * scale));
  canvas.height = Math.max(1, Math.round(plan.targetH * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const effect = options.effect ?? 'none';
  const pitch = options.pitch ?? 8;
  const style = { ...DEFAULT_HALFTONE_STYLE, ...(options.style ?? {}) };

  if (source && plan.placement) {
    if (effect !== 'none') {
      const art = await renderPosterArt(source, plan, dotCanvasWidth(plan.placement, pitch, 1500));
      if (options.shouldAbort?.()) return null;
      if (art) {
        // Print preview: show only the dots on paper, not the photo beneath.
        const dots = buildDots(art.imageData, plan.placement, pitch, effect, style);
        drawDotsCanvas(ctx, dots, pitch, style.angle, scale);
      }
    } else if (source.kind === 'image') {
      drawImageSource(ctx, source, plan, scale);
    } else {
      await drawPdfPageToCanvas(ctx, source, plan, scale);
    }
  }

  if (options.shouldAbort?.()) return null;
  ctx.strokeStyle = '#c8401c';
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  const usedX0 = plan.usedColStart * plan.stepX * scale;
  const usedX1 = usedX0 + plan.usedW * scale;
  const usedY0 = plan.usedRowStart * plan.stepY * scale;
  const usedY1 = usedY0 + plan.usedH * scale;
  for (let col = plan.usedColStart + 1; col <= plan.usedColEnd; col += 1) {
    const x = Math.min(col * plan.stepX, plan.targetW) * scale;
    ctx.beginPath();
    ctx.moveTo(x, usedY0);
    ctx.lineTo(x, usedY1);
    ctx.stroke();
  }
  for (let row = plan.usedRowStart + 1; row <= plan.usedRowEnd; row += 1) {
    const y = Math.min(row * plan.stepY, plan.targetH) * scale;
    ctx.beginPath();
    ctx.moveTo(usedX0, y);
    ctx.lineTo(usedX1, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  return canvas;
}

/* ------------------------------------------------------------------ *
 * Halftone
 * ------------------------------------------------------------------ */

type Rgb = [number, number, number];

type HalftoneDot = {
  x: number;
  y: number;
  r: number;
  rgb?: Rgb;
  shape: HalftoneShape;
};

const SQRT3_OVER_2 = Math.sqrt(3) / 2;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

function visibleArtRect(placement: NonNullable<PosterPlan['placement']>) {
  const x0 = Math.max(0, placement.imgX0);
  const y0 = Math.max(0, placement.imgY0);
  const x1 = Math.min(placement.targetW, placement.imgX0 + placement.dispW);
  const y1 = Math.min(placement.targetH, placement.imgY0 + placement.dispH);
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

function dotCanvasWidth(
  placement: NonNullable<PosterPlan['placement']>,
  pitch: number,
  max = 2400
): number {
  return Math.max(8, Math.min(max, Math.round((placement.dispW / pitch) * 3)));
}

function estimateDotCount(
  placement: NonNullable<PosterPlan['placement']>,
  pitch: number
): number {
  const rect = visibleArtRect(placement);
  if (!rect) return 0;
  return (
    Math.ceil((rect.x1 - rect.x0) / pitch + 1) *
    Math.ceil((rect.y1 - rect.y0) / (pitch * SQRT3_OVER_2) + 1)
  );
}

function sampleAverage(
  imageData: ImageData,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): Rgb {
  const { width, height, data } = imageData;
  const ix0 = Math.max(0, Math.min(width - 1, Math.floor(x0 * width)));
  const ix1 = Math.max(ix0, Math.min(width - 1, Math.ceil(x1 * width) - 1));
  const iy0 = Math.max(0, Math.min(height - 1, Math.floor(y0 * height)));
  const iy1 = Math.max(iy0, Math.min(height - 1, Math.ceil(y1 * height) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = iy0; y <= iy1; y += 1) {
    for (let x = ix0; x <= ix1; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3] / 255;
      r += data[offset] * alpha + 255 * (1 - alpha);
      g += data[offset + 1] * alpha + 255 * (1 - alpha);
      b += data[offset + 2] * alpha + 255 * (1 - alpha);
      count += 1;
    }
  }
  return [r / count, g / count, b / count];
}

function applyContrast(level: number, style: HalftoneStyle): number {
  const source = style.invert ? 1 - level : level;
  return clamp01((source - 0.5) * style.contrast + 0.5);
}

function radiusFor(level: number, pitch: number, shape: HalftoneShape): number {
  if (shape === 'circle') return pitch * Math.sqrt((clamp01(level) * SQRT3_OVER_2) / Math.PI);
  if (shape === 'square') return (pitch * Math.sqrt(clamp01(level))) / 2;
  return (pitch * clamp01(level)) / 2;
}

function dotFromSample(sample: Rgb, pitch: number, mode: 'black' | 'colour', style: HalftoneStyle) {
  if (mode === 'black') {
    const grey = 1 - (0.2126 * sample[0] + 0.7152 * sample[1] + 0.0722 * sample[2]) / 255;
    const radius = radiusFor(applyContrast(grey, style), pitch, 'circle');
    return radius < 0.04 * pitch ? null : { r: radius };
  }
  const [rr, gg, bb] = style.invert ? [255 - sample[0], 255 - sample[1], 255 - sample[2]] : sample;
  const darkness = 1 - Math.min(rr, gg, bb) / 255;
  const level = applyContrast(darkness, { ...style, invert: false });
  const radius = radiusFor(level, pitch, 'circle');
  if (radius < 0.04 * pitch) return null;
  const channel = (value: number) =>
    darkness <= 0 ? 0 : Math.max(0, Math.min(255, Math.round(255 - (255 - value) / darkness)));
  return { r: radius, rgb: [channel(rr), channel(gg), channel(bb)] as Rgb };
}

function fastCircleDots(
  imageData: ImageData,
  placement: NonNullable<PosterPlan['placement']>,
  pitch: number,
  mode: 'black' | 'colour',
  style: HalftoneStyle
): HalftoneDot[] {
  const visible = visibleArtRect(placement);
  if (!visible || pitch <= 0) return [];
  const radiusMax = 0.53 * pitch;
  const rowStep = pitch * SQRT3_OVER_2;
  const rowStart = Math.max(0, Math.floor((visible.y0 - radiusMax) / rowStep));
  const rowEnd = Math.ceil((visible.y1 + radiusMax) / rowStep);
  const dots: HalftoneDot[] = [];
  for (let row = rowStart; row <= rowEnd; row += 1) {
    const y = row * rowStep;
    if (y < visible.y0 || y > visible.y1) continue;
    const offset = row % 2 ? pitch / 2 : 0;
    const colStart = Math.max(0, Math.floor((visible.x0 - radiusMax - offset) / pitch));
    const colEnd = Math.ceil((visible.x1 + radiusMax - offset) / pitch);
    for (let col = colStart; col <= colEnd; col += 1) {
      const x = col * pitch + offset;
      if (x < visible.x0 || x > visible.x1) continue;
      const fx = (x - placement.imgX0) / placement.dispW;
      const fy = (y - placement.imgY0) / placement.dispH;
      const halfX = pitch / 2 / placement.dispW;
      const halfY = rowStep / 2 / placement.dispH;
      const dot = dotFromSample(
        sampleAverage(imageData, fx - halfX, fy - halfY, fx + halfX, fy + halfY),
        pitch,
        mode,
        style
      );
      if (!dot) continue;
      dots.push(dot.rgb ? { x, y, r: dot.r, rgb: dot.rgb, shape: 'circle' } : { x, y, r: dot.r, shape: 'circle' });
    }
  }
  return dots;
}

function generalDots(
  imageData: ImageData,
  placement: NonNullable<PosterPlan['placement']>,
  pitch: number,
  mode: 'black' | 'colour',
  style: HalftoneStyle
): HalftoneDot[] {
  const visible = visibleArtRect(placement);
  if (!visible || pitch <= 0) return [];
  const isCircle = style.shape === 'circle';
  const spacing = isCircle ? pitch * SQRT3_OVER_2 : pitch;
  const angle = (style.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const padding = 0.75 * pitch;
  const minX = visible.x0 - padding;
  const maxX = visible.x1 + padding;
  const minY = visible.y0 - padding;
  const maxY = visible.y1 + padding;
  const rotatedX: number[] = [];
  const rotatedY: number[] = [];
  for (const [x, y] of [
    [minX, minY],
    [maxX, minY],
    [minX, maxY],
    [maxX, maxY]
  ]) {
    rotatedX.push(x * cos + y * sin);
    rotatedY.push(-x * sin + y * cos);
  }
  const rowStart = Math.floor(Math.min(...rotatedY) / spacing);
  const rowEnd = Math.ceil(Math.max(...rotatedY) / spacing);
  const halfX = pitch / 2 / placement.dispW;
  const halfY = spacing / 2 / placement.dispH;
  const dots: HalftoneDot[] = [];

  for (let row = rowStart; row <= rowEnd; row += 1) {
    const rowY = row * spacing;
    const offset = isCircle && ((row % 2) + 2) % 2 ? pitch / 2 : 0;
    const colStart = Math.floor((Math.min(...rotatedX) - offset) / pitch);
    const colEnd = Math.ceil((Math.max(...rotatedX) - offset) / pitch);
    for (let col = colStart; col <= colEnd; col += 1) {
      const colX = col * pitch + offset;
      const x = colX * cos - rowY * sin;
      const y = colX * sin + rowY * cos;
      if (x < visible.x0 || x > visible.x1 || y < visible.y0 || y > visible.y1) continue;
      const fx = (x - placement.imgX0) / placement.dispW;
      const fy = (y - placement.imgY0) / placement.dispH;
      const [r, g, b] = sampleAverage(
        imageData,
        fx - halfX,
        fy - halfY,
        fx + halfX,
        fy + halfY
      );
      let level: number;
      let dotRgb: Rgb | undefined;
      if (mode === 'black') {
        level = applyContrast(1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, style);
      } else {
        const [rr, gg, bb] = style.invert ? [255 - r, 255 - g, 255 - b] : [r, g, b];
        const darkness = 1 - Math.min(rr, gg, bb) / 255;
        level = applyContrast(darkness, { ...style, invert: false });
        const channel = (value: number) =>
          darkness <= 0
            ? 0
            : Math.max(0, Math.min(255, Math.round(255 - (255 - value) / darkness)));
        dotRgb = [channel(rr), channel(gg), channel(bb)];
      }
      const radius = radiusFor(level, pitch, style.shape);
      if (radius < (0.04 * pitch) / (style.shape === 'line' ? 2 : 1)) continue;
      dots.push(
        dotRgb
          ? { x, y, r: radius, rgb: dotRgb, shape: style.shape }
          : { x, y, r: radius, shape: style.shape }
      );
    }
  }
  return dots;
}

function buildDots(
  imageData: ImageData,
  placement: NonNullable<PosterPlan['placement']>,
  pitch: number,
  mode: HalftoneEffect,
  style: HalftoneStyle
): HalftoneDot[] {
  if (mode === 'none') return [];
  const merged = { ...DEFAULT_HALFTONE_STYLE, ...style };
  if (merged.shape === 'circle' && merged.angle === 0 && merged.contrast === 1 && !merged.invert) {
    return fastCircleDots(imageData, placement, pitch, mode, merged);
  }
  return generalDots(imageData, placement, pitch, mode, merged);
}

function dotToLine(dot: HalftoneDot, pitch: number, angle: number) {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const halfLength =
    dot.shape === 'circle' ? 0.01 : dot.shape === 'square' ? dot.r : pitch / 2 + 0.02;
  return {
    x1: dot.x - halfLength * cos,
    y1: dot.y - halfLength * sin,
    x2: dot.x + halfLength * cos,
    y2: dot.y + halfLength * sin,
    width: 2 * dot.r,
    cap: dot.shape === 'circle' ? ('round' as const) : ('butt' as const)
  };
}

function drawDotsCanvas(
  ctx: CanvasRenderingContext2D,
  dots: HalftoneDot[],
  pitch: number,
  angle: number,
  scale: number
) {
  let lastColour = '';
  let lastCap = '';
  for (const dot of dots) {
    const line = dotToLine(dot, pitch, angle);
    if (line.cap !== lastCap) {
      ctx.lineCap = line.cap;
      lastCap = line.cap;
    }
    const colour = dot.rgb ? `rgb(${dot.rgb.join(',')})` : '#000';
    if (colour !== lastColour) {
      ctx.strokeStyle = colour;
      lastColour = colour;
    }
    ctx.lineWidth = line.width * scale;
    ctx.beginPath();
    ctx.moveTo(line.x1 * scale, line.y1 * scale);
    ctx.lineTo(line.x2 * scale, line.y2 * scale);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

/* ------------------------------------------------------------------ *
 * Marks and scale rule
 * ------------------------------------------------------------------ */

type Cmyk = [number, number, number, number];

type MarkShape =
  | {
      t: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width: number;
      color: Cmyk;
      dash?: [number, number];
    }
  | {
      t: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: Cmyk;
      stroke?: Cmyk;
      strokeWidth?: number;
    }
  | {
      t: 'text';
      x: number;
      y: number;
      text: string;
      size: number;
      color?: Cmyk;
      bold?: boolean;
      align?: 'left' | 'center' | 'right';
    };

const CMYK_BLACK: Cmyk = [0, 0, 0, 1];
const CMYK_WHITE: Cmyk = [0, 0, 0, 0];
const MARK_COLORS = {
  tick: [0, 0, 0, 0.45] as Cmyk,
  guide: [0, 0, 0, 0.29] as Cmyk
};

function tileLabel(row: number, rows: number, col: number, cols: number): string {
  return `Row ${row + 1} of ${rows} · column ${col + 1} of ${cols}`;
}

function makeTileMarks(options: {
  tileW: number;
  tileH: number;
  margin: number;
  overlap: number;
  row: number;
  col: number;
  rows: number;
  cols: number;
  label?: string;
}): MarkShape[] {
  const { tileW, tileH, margin, overlap, row, col, rows, cols } = options;
  const printableW = tileW - 2 * margin;
  const printableH = tileH - 2 * margin;
  const shapes: MarkShape[] = [];
  const tick = Math.min(4, margin + 2);

  if (col > 0) {
    shapes.push(
      { t: 'line', x1: margin, y1: 0, x2: margin, y2: tick, width: 0.2, color: MARK_COLORS.tick },
      {
        t: 'line',
        x1: margin,
        y1: tileH - tick,
        x2: margin,
        y2: tileH,
        width: 0.2,
        color: MARK_COLORS.tick
      }
    );
  }
  if (row > 0) {
    shapes.push(
      { t: 'line', x1: 0, y1: margin, x2: tick, y2: margin, width: 0.2, color: MARK_COLORS.tick },
      {
        t: 'line',
        x1: tileW - tick,
        y1: margin,
        x2: tileW,
        y2: margin,
        width: 0.2,
        color: MARK_COLORS.tick
      }
    );
  }
  if (col < cols - 1) {
    const x = margin + printableW - overlap;
    shapes.push({
      t: 'line',
      x1: x,
      y1: margin,
      x2: x,
      y2: tileH - margin,
      width: 0.2,
      color: MARK_COLORS.guide,
      dash: [2, 1.5]
    });
  }
  if (row < rows - 1) {
    const y = margin + printableH - overlap;
    shapes.push({
      t: 'line',
      x1: margin,
      y1: y,
      x2: tileW - margin,
      y2: y,
      width: 0.2,
      color: MARK_COLORS.guide,
      dash: [2, 1.5]
    });
  }
  if (margin >= 4) {
    shapes.push({
      t: 'text',
      x: margin,
      y: tileH - margin / 2 + 1,
      text: options.label ?? tileLabel(row, rows, col, cols),
      size: 6,
      color: MARK_COLORS.tick
    });
  }
  return shapes;
}

function makeCheckRuler(options: {
  tileW: number;
  tileH: number;
  margin: number;
  overlap: number;
  rows: number;
  cols: number;
  inches?: boolean;
}): MarkShape[] | null {
  const { tileW, tileH, margin, overlap, rows, cols, inches = false } = options;
  const length = inches ? 50.8 : 50;
  const label = inches ? '2 in' : '50 mm';
  const printableW = tileW - 2 * margin;
  const printableH = tileH - 2 * margin;

  if (rows > 1 && overlap >= 5) {
    const lineY = margin + printableH - overlap + overlap / 2;
    const barHeight = Math.min(overlap - 1, 7);
    const barX = margin + 4;
    const barWidth = length + 20;
    if (barX + barWidth > margin + printableW - (cols > 1 ? overlap : 0) - 2) return null;
    const lineX = barX + 16;
    const tick = Math.min(1.8, barHeight / 2 - 0.3);
    return [
      { t: 'rect', x: barX, y: lineY - barHeight / 2, w: barWidth, h: barHeight, fill: CMYK_WHITE },
      { t: 'text', x: barX + 1, y: lineY + 0.9, text: label, size: 7, bold: true },
      { t: 'line', x1: lineX, y1: lineY, x2: lineX + length, y2: lineY, width: 0.25, color: CMYK_BLACK },
      {
        t: 'line',
        x1: lineX + 0.2,
        y1: lineY - tick,
        x2: lineX + 0.2,
        y2: lineY + tick,
        width: 0.4,
        color: CMYK_BLACK
      },
      {
        t: 'line',
        x1: lineX + length - 0.2,
        y1: lineY - tick,
        x2: lineX + length - 0.2,
        y2: lineY + tick,
        width: 0.4,
        color: CMYK_BLACK
      }
    ];
  }

  if (rows === 1 && cols > 1 && overlap >= 8) {
    const lineX = margin + printableW - overlap / 2;
    const barHeight = Math.min(overlap - 1, 9);
    const barY = margin + 4;
    const barWidth = length + 10;
    if (barY + barWidth > margin + printableH - 2) return null;
    const lineY = barY + 7;
    const tick = Math.min(1.8, barHeight / 2 - 0.3);
    return [
      { t: 'rect', x: lineX - barHeight / 2, y: barY, w: barHeight, h: barWidth, fill: CMYK_WHITE },
      {
        t: 'text',
        x: lineX,
        y: barY + 4.5,
        text: label,
        size: 6,
        bold: true,
        align: 'center'
      },
      {
        t: 'line',
        x1: lineX,
        y1: lineY,
        x2: lineX,
        y2: lineY + length,
        width: 0.25,
        color: CMYK_BLACK
      },
      {
        t: 'line',
        x1: lineX - tick,
        y1: lineY + 0.2,
        x2: lineX + tick,
        y2: lineY + 0.2,
        width: 0.4,
        color: CMYK_BLACK
      },
      {
        t: 'line',
        x1: lineX - tick,
        y1: lineY + length - 0.2,
        x2: lineX + tick,
        y2: lineY + length - 0.2,
        width: 0.4,
        color: CMYK_BLACK
      }
    ];
  }
  return null;
}

function colour(parts: Cmyk) {
  return cmyk(parts[0], parts[1], parts[2], parts[3] ?? 0);
}

function drawShapesPdf(page: PDFPage, shapes: MarkShape[], fonts: { regular: PDFFont; bold: PDFFont }) {
  const height = page.getHeight();
  const y = (mm: number) => height - mm * PT_PER_MM;

  for (const shape of shapes) {
    if (shape.t === 'line') {
      page.drawLine({
        start: { x: shape.x1 * PT_PER_MM, y: y(shape.y1) },
        end: { x: shape.x2 * PT_PER_MM, y: y(shape.y2) },
        thickness: shape.width * PT_PER_MM,
        color: colour(shape.color),
        dashArray: shape.dash
          ? [shape.dash[0] * PT_PER_MM, shape.dash[1] * PT_PER_MM]
          : undefined,
        lineCap: LineCapStyle.Butt
      });
      continue;
    }
    if (shape.t === 'rect') {
      if (!shape.fill && !shape.stroke) continue;
      page.drawRectangle({
        x: shape.x * PT_PER_MM,
        y: y(shape.y + shape.h),
        width: shape.w * PT_PER_MM,
        height: shape.h * PT_PER_MM,
        color: shape.fill ? colour(shape.fill) : undefined,
        borderColor: shape.stroke ? colour(shape.stroke) : undefined,
        borderWidth: shape.stroke ? (shape.strokeWidth ?? 0.15) * PT_PER_MM : undefined
      });
      continue;
    }
    const font = shape.bold ? fonts.bold : fonts.regular;
    const text = String(shape.text ?? '');
    if (!text.trim()) continue;
    const width = font.widthOfTextAtSize(text, shape.size);
    const offset = shape.align === 'center' ? width / 2 : shape.align === 'right' ? width : 0;
    page.drawText(text, {
      x: shape.x * PT_PER_MM - offset,
      y: y(shape.y),
      size: shape.size,
      font,
      color: colour(shape.color ?? CMYK_BLACK)
    });
  }
}

function drawDotsPdf(
  page: PDFPage,
  dots: HalftoneDot[],
  pitch: number,
  angle: number,
  offsetX: number,
  offsetY: number,
  clipRect: { x: number; y: number; w: number; h: number }
) {
  const height = page.getHeight();
  const localY = (mm: number) => height - mm * PT_PER_MM;

  page.pushOperators(
    pushGraphicsState(),
    rectangle(
      clipRect.x * PT_PER_MM,
      height - (clipRect.y + clipRect.h) * PT_PER_MM,
      clipRect.w * PT_PER_MM,
      clipRect.h * PT_PER_MM
    ),
    clip(),
    endPath()
  );

  for (const dot of dots) {
    const line = dotToLine(dot, pitch, angle);
    const x1 = line.x1 + offsetX;
    const y1 = line.y1 + offsetY;
    const x2 = line.x2 + offsetX;
    const y2 = line.y2 + offsetY;
    if (
      Math.max(x1, x2) < clipRect.x ||
      Math.min(x1, x2) > clipRect.x + clipRect.w ||
      Math.max(y1, y2) < clipRect.y ||
      Math.min(y1, y2) > clipRect.y + clipRect.h
    ) {
      continue;
    }
    page.drawLine({
      start: { x: x1 * PT_PER_MM, y: localY(y1) },
      end: { x: x2 * PT_PER_MM, y: localY(y2) },
      thickness: line.width * PT_PER_MM,
      color: dot.rgb ? rgb(dot.rgb[0] / 255, dot.rgb[1] / 255, dot.rgb[2] / 255) : rgb(0, 0, 0),
      lineCap: line.cap === 'round' ? LineCapStyle.Round : LineCapStyle.Butt
    });
  }

  page.pushOperators(popGraphicsState());
}

/* ------------------------------------------------------------------ *
 * PDF writing
 * ------------------------------------------------------------------ */

function userUnitOf(page: { node: { get: (name: PDFName) => unknown } }): number {
  const value = page.node.get(PDFName.of('UserUnit'));
  return value instanceof PDFNumber ? value.asNumber() : 1;
}

async function buildVectorTiles(options: {
  source: Extract<PosterSource, { kind: 'pdf' }>;
  plan: PosterPlan;
  marks: boolean;
  firstTileShapes: MarkShape[] | null;
  onProgress?: (fraction: number) => void;
  shouldAbort?: () => boolean;
}): Promise<Uint8Array> {
  const { source, plan } = options;
  const input = await PDFDocument.load(source.bytes, { updateMetadata: false });
  const sourcePage = input.getPage(source.pageNumber - 1);
  if (sourcePage.getRotation().angle % 360 !== 0) {
    throw new Error('Rotated pages are tiled as images.');
  }
  if (userUnitOf(sourcePage as unknown as { node: { get: (name: PDFName) => unknown } }) !== 1) {
    throw new Error('Pages with a custom unit size are tiled as images.');
  }

  const crop = sourcePage.getCropBox();
  const output = await PDFDocument.create();
  const embedded = await output.embedPage(sourcePage, {
    left: crop.x,
    bottom: crop.y,
    right: crop.x + crop.width,
    top: crop.y + crop.height
  });
  const fonts = {
    regular: await output.embedFont(StandardFonts.Helvetica),
    bold: await output.embedFont(StandardFonts.HelveticaBold)
  };

  const placement = plan.placement;
  if (!placement) throw new Error('The artwork could not be placed.');
  const pageWidth = plan.tileW * PT_PER_MM;
  const pageHeight = plan.tileH * PT_PER_MM;

  for (let tileIndex = 0; tileIndex < plan.tiles.length; tileIndex += 1) {
    if (options.shouldAbort?.()) throw new PosterAbortedError();
    const tile = plan.tiles[tileIndex];
    const page = output.addPage([pageWidth, pageHeight]);
    const posterX = tile.posterX;
    const posterY = tile.posterY;
    const coverageX1 = Math.min(posterX + plan.printableW, plan.targetW);
    const coverageY1 = Math.min(posterY + plan.printableH, plan.targetH);
    const clipX0 = Math.max(posterX, placement.imgX0, 0);
    const clipY0 = Math.max(posterY, placement.imgY0, 0);
    const clipX1 = Math.min(coverageX1, placement.imgX0 + placement.dispW);
    const clipY1 = Math.min(coverageY1, placement.imgY0 + placement.dispH);

    if (clipX1 > clipX0 && clipY1 > clipY0) {
      const x = (plan.margin + (clipX0 - posterX)) * PT_PER_MM;
      const y = plan.margin + (clipY0 - posterY);
      const width = (clipX1 - clipX0) * PT_PER_MM;
      const height = (clipY1 - clipY0) * PT_PER_MM;
      page.pushOperators(
        pushGraphicsState(),
        rectangle(x, pageHeight - y * PT_PER_MM - height, width, height),
        clip(),
        endPath()
      );
      page.drawPage(embedded, {
        x: (plan.margin + (placement.imgX0 - posterX)) * PT_PER_MM,
        y: pageHeight - (plan.margin + (placement.imgY0 - posterY) + placement.dispH) * PT_PER_MM,
        width: placement.dispW * PT_PER_MM,
        height: placement.dispH * PT_PER_MM
      });
      page.pushOperators(popGraphicsState());
    }

    const shapes: MarkShape[] = [];
    if (tileIndex === 0 && options.firstTileShapes) shapes.push(...options.firstTileShapes);
    if (options.marks) {
      shapes.push(
        ...makeTileMarks({
          tileW: plan.tileW,
          tileH: plan.tileH,
          margin: plan.margin,
          overlap: plan.overlap,
          row: tile.row - plan.usedRowStart,
          col: tile.col - plan.usedColStart,
          rows: plan.usedRows,
          cols: plan.usedCols
        })
      );
    }
    drawShapesPdf(page, shapes, fonts);
    options.onProgress?.((tileIndex + 1) / plan.tiles.length);
    if (tileIndex % 4 === 0) await nextFrame();
  }

  return savePdfWithoutMetadata(output);
}

async function drawPdfTile(
  ctx: CanvasRenderingContext2D,
  page: PDFPageProxy,
  plan: PosterPlan,
  tile: PosterTile,
  pxPerMm: number
) {
  const placement = plan.placement;
  const art = tile.art;
  if (!placement || !art) return;
  const width = Math.max(1, Math.round((art.x1 - art.x0) * pxPerMm));
  const height = Math.max(1, Math.round((art.y1 - art.y0) * pxPerMm));
  const temp = document.createElement('canvas');
  temp.width = width;
  temp.height = height;
  const tempCtx = temp.getContext('2d');
  if (!tempCtx) return;
  tempCtx.fillStyle = '#ffffff';
  tempCtx.fillRect(0, 0, width, height);
  const renderScale = placement.scale * pxPerMm;
  const sourceX = (art.x0 - placement.imgX0) / placement.scale;
  const sourceY = (art.y0 - placement.imgY0) / placement.scale;
  await page.render({
    canvasContext: tempCtx,
    viewport: page.getViewport({ scale: renderScale }),
    transform: [1, 0, 0, 1, -sourceX * renderScale, -sourceY * renderScale]
  }).promise;
  ctx.drawImage(
    temp,
    (plan.margin + art.x0 - tile.posterX) * pxPerMm,
    (plan.margin + art.y0 - tile.posterY) * pxPerMm
  );
}

async function buildRasterTiles(options: {
  source: PosterSource;
  plan: PosterPlan;
  dpi: number;
  marks: boolean;
  effect: HalftoneEffect;
  style: HalftoneStyle;
  pitch: number;
  firstTileShapes: MarkShape[] | null;
  onProgress: (fraction: number, detail: string) => void;
  shouldAbort?: () => boolean;
}): Promise<Uint8Array> {
  const { source, plan } = options;
  const output = await PDFDocument.create();
  const fonts = {
    regular: await output.embedFont(StandardFonts.Helvetica),
    bold: await output.embedFont(StandardFonts.HelveticaBold)
  };
  const pxPerMm = options.dpi / 25.4;
  const tileWidth = Math.round(plan.tileW * pxPerMm);
  const tileHeight = Math.round(plan.tileH * pxPerMm);
  if (tileWidth * tileHeight > LIMITS.maxTilePixels) {
    throw new Error(
      `At ${options.dpi} DPI each sheet is ${(tileWidth * tileHeight / 1e6).toFixed(0)} megapixels, which most browsers cannot allocate. Lower the output DPI.`
    );
  }

  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = tileWidth;
  tileCanvas.height = tileHeight;
  const ctx = tileCanvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas rendering is unavailable.');

  let page: PDFPageProxy | null = null;
  if (source.kind === 'pdf') page = await source.pdfjsDoc.getPage(source.pageNumber);

  let dots: HalftoneDot[] | null = null;
  if (options.effect !== 'none') {
    options.onProgress(0.02, 'Preparing halftone dots…');
    const art = await renderPosterArt(source, plan, dotCanvasWidth(plan.placement!, options.pitch));
    if (art) {
      dots = buildDots(art.imageData, plan.placement!, options.pitch, options.effect, options.style);
    }
    if (dots && dots.length > LIMITS.maxDots) {
      throw new Error(
        `That effect creates about ${dots.length.toLocaleString()} dots, above the ${LIMITS.maxDots.toLocaleString()} limit. Choose a wider dot spacing.`
      );
    }
  }

  for (let index = 0; index < plan.tiles.length; index += 1) {
    if (options.shouldAbort?.()) throw new PosterAbortedError();
    const tile = plan.tiles[index];
    const pdfPage = output.addPage([plan.tileW * PT_PER_MM, plan.tileH * PT_PER_MM]);

    if (dots) {
      drawDotsPdf(pdfPage, dots, options.pitch, options.style.angle, plan.margin - tile.posterX, plan.margin - tile.posterY, {
        x: plan.margin,
        y: plan.margin,
        w: tile.coverageW,
        h: tile.coverageH
      });
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, tileWidth, tileHeight);
      if (tile.art) {
        if (source.kind === 'image') {
          const p = plan.placement!;
          ctx.drawImage(
            source.image,
            (tile.art.x0 - p.imgX0) / p.scale,
            (tile.art.y0 - p.imgY0) / p.scale,
            (tile.art.x1 - tile.art.x0) / p.scale,
            (tile.art.y1 - tile.art.y0) / p.scale,
            (plan.margin + tile.art.x0 - tile.posterX) * pxPerMm,
            (plan.margin + tile.art.y0 - tile.posterY) * pxPerMm,
            (tile.art.x1 - tile.art.x0) * pxPerMm,
            (tile.art.y1 - tile.art.y0) * pxPerMm
          );
        } else if (page) {
          await drawPdfTile(ctx, page, plan, tile, pxPerMm);
        }
      }
      const jpg = tileCanvas.toDataURL('image/jpeg', 0.9);
      const image = await output.embedJpg(jpg);
      pdfPage.drawImage(image, { x: 0, y: 0, width: plan.tileW * PT_PER_MM, height: plan.tileH * PT_PER_MM });
    }

    const shapes: MarkShape[] = [];
    if (index === 0 && options.firstTileShapes) shapes.push(...options.firstTileShapes);
    if (options.marks) {
      shapes.push(
        ...makeTileMarks({
          tileW: plan.tileW,
          tileH: plan.tileH,
          margin: plan.margin,
          overlap: plan.overlap,
          row: tile.row - plan.usedRowStart,
          col: tile.col - plan.usedColStart,
          rows: plan.usedRows,
          cols: plan.usedCols
        })
      );
    }
    drawShapesPdf(pdfPage, shapes, fonts);

    options.onProgress(
      (index + 1) / plan.tiles.length,
      `Rendering sheet ${index + 1} of ${plan.tiles.length}…`
    );
    if (index % 2 === 0) await nextFrame();
  }

  options.onProgress(0.98, 'Packing the print file…');
  await nextFrame();
  return savePdfWithoutMetadata(output);
}

export async function generatePosterPdf(options: {
  source: PosterSource;
  plan: PosterPlan;
  paperSlug: PaperSlug;
  dpi?: number;
  marks?: boolean;
  effect?: HalftoneEffect;
  style?: HalftoneStyle;
  pitch?: number;
  vector?: boolean;
  onProgress?: (fraction: number, detail: string) => void;
  shouldAbort?: () => boolean;
}): Promise<PosterResult> {
  const start = performance.now();
  const { source, plan } = options;
  if (plan.sheets > LIMITS.maxSheets) {
    throw new Error(
      `That configuration needs ${plan.sheets} sheets, above the ${LIMITS.maxSheets}-sheet limit.`
    );
  }
  const progress = options.onProgress ?? (() => undefined);
  const effect = options.effect ?? 'none';
  const style = { ...DEFAULT_HALFTONE_STYLE, ...(options.style ?? {}) };
  const marks = options.marks ?? true;
  const dpi = options.dpi ?? 150;
  const pitch = options.pitch ?? 8;

  if (effect !== 'none' && plan.placement) {
    const estimate = estimateDotCount(plan.placement, pitch);
    if (estimate > LIMITS.maxDots) {
      throw new Error(
        `That effect needs about ${estimate.toLocaleString()} dots, above the ${LIMITS.maxDots.toLocaleString()} limit. Choose a wider dot spacing.`
      );
    }
  }

  const ruler = makeCheckRuler({
    tileW: plan.tileW,
    tileH: plan.tileH,
    margin: plan.margin,
    overlap: plan.overlap,
    rows: plan.usedRows,
    cols: plan.usedCols,
    inches: options.paperSlug === 'letter' || options.paperSlug === 'tabloid'
  });
  const firstTileShapes = marks ? ruler : null;

  const useVector =
    (options.vector ?? true) &&
    source.kind === 'pdf' &&
    !source.rotated &&
    effect === 'none';

  progress(0.01, useVector ? 'Building vector sheets…' : 'Preparing sheets…');

  let bytes: Uint8Array;
  if (useVector && source.kind === 'pdf') {
    try {
      bytes = await buildVectorTiles({
        source,
        plan,
        marks,
        firstTileShapes,
        shouldAbort: options.shouldAbort,
        onProgress: (fraction) => progress(0.1 + fraction * 0.85, `Cutting vector sheet ${Math.round(fraction * plan.sheets)} of ${plan.sheets}…`)
      });
    } catch (error) {
      if (error instanceof PosterAbortedError) throw error;
      bytes = await buildRasterTiles({
        source,
        plan,
        dpi,
        marks,
        effect,
        style,
        pitch,
        firstTileShapes,
        onProgress: (fraction, detail) => progress(0.1 + fraction * 0.85, detail),
        shouldAbort: options.shouldAbort
      });
    }
  } else {
    bytes = await buildRasterTiles({
      source,
      plan,
      dpi,
      marks,
      effect,
      style,
      pitch,
      firstTileShapes,
      onProgress: (fraction, detail) => progress(0.1 + fraction * 0.85, detail),
      shouldAbort: options.shouldAbort
    });
  }

  progress(1, 'Ready.');
  return {
    bytes,
    sheets: plan.sheets,
    cols: plan.usedCols,
    rows: plan.usedRows,
    orientation: plan.orientation,
    elapsed: (performance.now() - start) / 1000
  };
}

export { calculatePlacement };
export type { PosterPlan, PosterTile, FitMode, PageOrientation, TargetSlug, PaperSlug };
export { PAPER_SIZES, DEFAULT_MARGIN_MM, DEFAULT_OVERLAP_MM };
