import {
  PDFDocument,
  StandardFonts,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  rotateRadians,
  translate
} from 'pdf-lib';
import { openPdfWithPassword, readPageMeta, renderPdfPage, type PDFDocumentProxy, type PageMeta } from '../../lib/pdfjs';
import { compressPdfImages, savePdfWithoutMetadata } from '../../lib/pdfOptimize';
import { makeId, nextFrame } from '../../lib/format';
import { computeMapping, paperDims, type ImposeSettings, type SheetMapping } from './mapping';

export { buildBookletOrder, computeMapping, paperDims, savedPercent } from './mapping';
export type { Flip, ImposeSettings, Paper, SheetMapping } from './mapping';

export type ImposeSource = {
  id: string;
  name: string;
  size: number;
  bytes: Uint8Array;
  pdfjsDoc: PDFDocumentProxy;
  pdfLibDoc: PDFDocument | null;
  rasterOnly: boolean;
  meta: PageMeta[];
  color: string;
};

export type ImposeOutput = {
  bytes: Uint8Array;
  sheetCount: number;
  sides: number;
  pageCount: number;
  paddedPageCount: number;
  mapping: SheetMapping[];
  elapsed: number;
};

export class ImposeAbortedError extends Error {
  code = 'aborted';
  constructor() {
    super('Booklet build cancelled.');
    this.name = 'ImposeAbortedError';
  }
}

export async function prepareImposeFile(
  file: File,
  color: string,
  onProgress: (fraction: number, detail: string) => void
): Promise<ImposeSource> {
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
    throw new Error('Booklet accepts PDF files.');
  }
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > 250 * 1024 * 1024) throw new Error('This PDF is larger than 250 MB.');
  onProgress(0.05, 'Reading the PDF…');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdfjsDoc = await openPdfWithPassword(bytes, file.name);
  onProgress(0.25, 'Mapping pages…');
  const meta = await readPageMeta(pdfjsDoc, (fraction) => onProgress(0.25 + fraction * 0.55, 'Mapping pages…'));
  let pdfLibDoc: PDFDocument | null = null;
  try {
    pdfLibDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    pdfLibDoc = null;
  }
  onProgress(1, 'PDF ready');
  return {
    id: makeId('bk'),
    name: file.name,
    size: file.size,
    bytes,
    pdfjsDoc,
    pdfLibDoc,
    rasterOnly: !pdfLibDoc,
    meta,
    color
  };
}

function normalizeRotation(angle: number): number {
  const value = ((Number(angle) || 0) % 360 + 360) % 360;
  return (Math.round(value / 90) * 90) % 360;
}

/**
 * Work out where one source page should be drawn inside one half-sheet.
 *
 * pdf-lib's drawPage rotates around the drawing origin, and a source page's
 * /Rotate entry is clockwise. This compensates for both so rotated pages keep
 * their displayed orientation and stay centred.
 */
export function fitPage(
  pageWidth: number,
  pageHeight: number,
  pageRotation: number,
  boxWidth: number,
  boxHeight: number
): {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scale: number;
} {
  const sourceRotation = normalizeRotation(pageRotation);
  const drawRotation = (360 - sourceRotation) % 360;
  const quarterTurn = sourceRotation === 90 || sourceRotation === 270;

  const visualWidth = quarterTurn ? pageHeight : pageWidth;
  const visualHeight = quarterTurn ? pageWidth : pageHeight;
  const scale = Math.min(boxWidth / Math.max(1, visualWidth), boxHeight / Math.max(1, visualHeight));

  const width = pageWidth * scale;
  const height = pageHeight * scale;
  const drawnVisualWidth = drawRotation === 90 || drawRotation === 270 ? height : width;
  const drawnVisualHeight = drawRotation === 90 || drawRotation === 270 ? width : height;
  const left = (boxWidth - drawnVisualWidth) / 2;
  const bottom = (boxHeight - drawnVisualHeight) / 2;

  let x = left;
  let y = bottom;

  if (drawRotation === 90) {
    x = left + height;
    y = bottom;
  } else if (drawRotation === 180) {
    x = left + width;
    y = bottom + height;
  } else if (drawRotation === 270) {
    x = left;
    y = bottom + width;
  }

  return { x, y, width, height, rotation: drawRotation, scale };
}

type LogicalPage = {
  source: ImposeSource;
  srcIndex: number;
  width: number;
  height: number;
  rotation: number;
  embedded: Awaited<ReturnType<PDFDocument['embedPage']>> | null;
};

export async function buildImposedPdf(options: {
  sources: ImposeSource[];
  settings: ImposeSettings;
  onProgress?: (fraction: number, detail: string) => void;
  shouldAbort?: () => boolean;
}): Promise<ImposeOutput> {
  const start = performance.now();
  const progress = options.onProgress ?? (() => undefined);
  const total = options.sources.reduce((sum, source) => sum + source.meta.length, 0);
  if (!total) throw new Error('Add at least one PDF first.');

  const plan = computeMapping(total, options.settings.flip);
  const dims = paperDims(options.settings.paper);
  const sheetWidth = dims.width;
  const sheetHeight = dims.height;
  const halfWidth = sheetWidth / 2;

  const output = await PDFDocument.create();
  const font = await output.embedFont(StandardFonts.Helvetica);
  const logical: LogicalPage[] = [];
  const embeddings = new Map<string, Array<Awaited<ReturnType<PDFDocument['embedPage']>> | null>>();

  progress(2, 'Embedding source pages…');
  for (let sourceIndex = 0; sourceIndex < options.sources.length; sourceIndex += 1) {
    if (options.shouldAbort?.()) throw new ImposeAbortedError();
    const source = options.sources[sourceIndex];
    let pages: Array<Awaited<ReturnType<PDFDocument['embedPage']>> | null> = source.meta.map(() => null);
    if (!source.rasterOnly && source.pdfLibDoc) {
      try {
        pages = await output.embedPdf(source.pdfLibDoc, source.pdfLibDoc.getPageIndices());
      } catch {
        pages = source.meta.map(() => null);
      }
    }
    embeddings.set(source.id, pages);
    progress(2 + ((sourceIndex + 1) / options.sources.length) * 10, `Preparing ${source.name}…`);
    await nextFrame();
  }

  for (const source of options.sources) {
    const sourceEmbeds = embeddings.get(source.id) ?? [];
    for (let srcIndex = 0; srcIndex < source.meta.length; srcIndex += 1) {
      const meta = source.meta[srcIndex];
      const embedded = sourceEmbeds[srcIndex] ?? null;
      if (embedded && source.pdfLibDoc) {
        const sourcePage = source.pdfLibDoc.getPage(srcIndex);
        const size = sourcePage.getSize();
        logical.push({
          source,
          srcIndex,
          width: size.width,
          height: size.height,
          rotation: sourcePage.getRotation().angle,
          embedded
        });
      } else {
        logical.push({
          source,
          srcIndex,
          width: meta.width,
          height: meta.height,
          rotation: 0,
          embedded: null
        });
      }
    }
  }

  const rasterCache = new Map<string, Awaited<ReturnType<PDFDocument['embedJpg']>>>();
  const getRaster = async (item: LogicalPage) => {
    const key = `${item.source.id}:${item.srcIndex}`;
    const cached = rasterCache.get(key);
    if (cached) return cached;
    const rendered = await renderPdfPage(
      item.source.pdfjsDoc,
      item.srcIndex,
      0,
      Math.min(3000, Math.max(1800, item.width * 3.5)),
      { maxScale: 4 }
    );
    const data = rendered.canvas.toDataURL('image/jpeg', 0.92);
    rendered.canvas.width = 0;
    rendered.canvas.height = 0;
    const image = await output.embedJpg(data);
    rasterCache.set(key, image);
    return image;
  };

  const drawHalf = async (
    page: Awaited<ReturnType<PDFDocument['addPage']>>,
    item: LogicalPage | null,
    cellX: number,
    logicalIndex: number | null
  ) => {
    if (item) {
      const geometry = fitPage(item.width, item.height, item.rotation, halfWidth, sheetHeight);
      if (item.embedded) {
        page.drawPage(item.embedded, {
          x: cellX + geometry.x,
          y: geometry.y,
          width: geometry.width,
          height: geometry.height,
          rotate: degrees(geometry.rotation)
        });
      } else {
        const image = await getRaster(item);
        page.drawImage(image, {
          x: cellX + geometry.x,
          y: geometry.y,
          width: geometry.width,
          height: geometry.height
        });
      }
    }

    if (options.settings.numbers && logicalIndex != null) {
      const label = `p.${logicalIndex + 1}`;
      const boxWidth = 22;
      const boxHeight = 12;
      const x = cellX + halfWidth / 2 - boxWidth / 2;
      page.drawRectangle({
        x,
        y: 7,
        width: boxWidth,
        height: boxHeight,
        color: rgb(1, 1, 1),
        opacity: 0.78
      });
      page.drawText(label, {
        x: x + 4.5,
        y: 10.2,
        size: 7.5,
        font,
        color: rgb(0.28, 0.28, 0.33)
      });
    }
  };

  const sideSequence = plan.mapping.flatMap((sheet) => [
    { pages: sheet.front, rotation: 0 },
    { pages: sheet.back, rotation: sheet.backRotation }
  ]);

  for (let sideIndex = 0; sideIndex < sideSequence.length; sideIndex += 1) {
    if (options.shouldAbort?.()) throw new ImposeAbortedError();
    const side = sideSequence[sideIndex];
    const page = output.addPage([sheetWidth, sheetHeight]);

    if (side.rotation === 180) {
      page.pushOperators(
        pushGraphicsState(),
        translate(sheetWidth, sheetHeight),
        rotateRadians(Math.PI)
      );
    }

    await drawHalf(page, side.pages[0] == null ? null : logical[side.pages[0]], 0, side.pages[0]);
    await drawHalf(
      page,
      side.pages[1] == null ? null : logical[side.pages[1]],
      halfWidth,
      side.pages[1]
    );

    // The fold line belongs on the outside of each physical sheet. It is the
    // only marking most people need, so it is drawn lightly and dashed.
    if (options.settings.guides && sideIndex % 2 === 0) {
      page.drawLine({
        start: { x: halfWidth, y: 8 },
        end: { x: halfWidth, y: sheetHeight - 8 },
        thickness: 0.7,
        color: rgb(0.32, 0.3, 0.68),
        opacity: 0.45,
        dashArray: [4, 4]
      });
    }

    if (side.rotation === 180) page.pushOperators(popGraphicsState());

    progress(
      12 + ((sideIndex + 1) / sideSequence.length) * 76,
      `Laying out side ${sideIndex + 1} of ${sideSequence.length}…`
    );
    if (sideIndex % 2 === 0) await nextFrame();
  }

  progress(92, 'Optimizing embedded images…');
  await compressPdfImages(output, {
    maxDimension: 2600,
    quality: 0.9,
    minPixels: 220_000,
    shouldAbort: options.shouldAbort,
    onProgress: (fraction) => progress(92 + fraction * 4, 'Optimizing embedded images…')
  });
  if (options.shouldAbort?.()) throw new ImposeAbortedError();
  progress(97, 'Packing the print file…');
  await nextFrame();
  const bytes = await savePdfWithoutMetadata(output);
  progress(100, 'Ready.');

  return {
    bytes,
    sheetCount: plan.sheets,
    sides: plan.sides,
    pageCount: total,
    paddedPageCount: plan.padded,
    mapping: plan.mapping,
    elapsed: (performance.now() - start) / 1000
  };
}

export async function makeDemoPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const body = await doc.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= 8; index += 1) {
    const page = doc.addPage([595, 842]);
    page.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(0.96, 0.95, 1) });
    page.drawRectangle({ x: 24, y: 24, width: 547, height: 794, borderColor: rgb(0.29, 0.27, 1), borderWidth: 3 });
    page.drawText(`DEMO PAGE ${index}`, { x: 100, y: 460, size: 44, color: rgb(0.15, 0.15, 0.5), font });
    page.drawText('Print double-sided on the short edge, then fold. Pages should read 1 to 8.', {
      x: 56,
      y: 424,
      size: 11,
      color: rgb(0.3, 0.3, 0.35),
      font: body
    });
    page.drawText(`Page ${index} of 8`, { x: 250, y: 64, size: 13, color: rgb(0.3, 0.3, 0.35), font: body });
  }
  return savePdfWithoutMetadata(doc);
}
