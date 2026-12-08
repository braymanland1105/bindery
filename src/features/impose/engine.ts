import { PDFDocument, degrees, rgb, StandardFonts } from 'pdf-lib';
import { openPdfWithPassword, readPageMeta, renderPdfPage, type PDFDocumentProxy, type PageMeta } from '../../lib/pdfjs';
import { savePdfWithoutMetadata } from '../../lib/pdfOptimize';
import { compressPdfImages } from '../../lib/pdfOptimize';
import { makeId, nextFrame } from '../../lib/format';
import { computeMapping, paperDims, type ImposeSettings, type SheetMapping } from './mapping';

export { computeMapping, paperDims, savedPercent } from './mapping';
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
  pageCount: number;
  mapping: SheetMapping[];
  elapsed: number;
};

export class ImposeAbortedError extends Error {
  code = 'aborted';
  constructor() {
    super('Imposition cancelled.');
    this.name = 'ImposeAbortedError';
  }
}

export async function prepareImposeFile(
  file: File,
  color: string,
  onProgress: (fraction: number, detail: string) => void
): Promise<ImposeSource> {
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
    throw new Error('Cut & Stack accepts PDF files.');
  }
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > 200 * 1024 * 1024) throw new Error('This PDF is larger than 200 MB.');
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
    id: makeId('imp'),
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

type LogicalPage = {
  source: ImposeSource;
  srcIndex: number;
  width: number;
  height: number;
  rotation: number;
  embedded?: Awaited<ReturnType<PDFDocument['embedPage']>>;
};

function fitRect(
  pageHeight: number,
  cellX: number,
  cellW: number,
  srcWidth: number,
  srcHeight: number
): { x: number; y: number; width: number; height: number } {
  const margin = 18;
  const availableWidth = cellW - margin * 2;
  const availableHeight = pageHeight - margin * 2;
  const scale = Math.min(availableWidth / Math.max(1, srcWidth), availableHeight / Math.max(1, srcHeight));
  const width = srcWidth * scale;
  const height = srcHeight * scale;
  return {
    x: cellX + (cellW - width) / 2,
    y: (pageHeight - height) / 2,
    width,
    height
  };
}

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
  const { sheets: sheetCount, mapping } = computeMapping(total, options.settings.flip);
  const dims = paperDims(options.settings.paper);
  const output = await PDFDocument.create();
  const font = await output.embedFont(StandardFonts.Helvetica);
  const logical: LogicalPage[] = [];
  const embeddings = new Map<string, Array<Awaited<ReturnType<PDFDocument['embedPage']>> | null>>();

  progress(2, 'Embedding source pages…');
  for (let sourceIndex = 0; sourceIndex < options.sources.length; sourceIndex += 1) {
    if (options.shouldAbort?.()) throw new ImposeAbortedError();
    const source = options.sources[sourceIndex];
    if (!source.rasterOnly && source.pdfLibDoc) {
      try {
        const pages = await output.embedPdf(source.pdfLibDoc, source.pdfLibDoc.getPageIndices());
        embeddings.set(source.id, pages);
      } catch {
        embeddings.set(source.id, source.meta.map(() => null));
      }
    } else {
      embeddings.set(source.id, source.meta.map(() => null));
    }
    progress(2 + (sourceIndex / options.sources.length) * 10, `Preparing ${source.name}…`);
    await nextFrame();
  }

  for (const source of options.sources) {
    const sourceEmbeds = embeddings.get(source.id) ?? [];
    for (let srcIndex = 0; srcIndex < source.meta.length; srcIndex += 1) {
      const meta = source.meta[srcIndex];
      const embedded = sourceEmbeds[srcIndex] ?? undefined;
      logical.push({
        source,
        srcIndex,
        width: meta.width,
        height: meta.height,
        rotation: ((meta.intrinsicRotation % 360) + 360) % 360,
        embedded
      });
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
      Math.min(2600, Math.max(1600, item.width * 4))
    );
    const data = rendered.canvas.toDataURL('image/jpeg', 0.9);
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
    logicalIndex: number | null,
    rotateBack: boolean
  ) => {
    if (!item) return;
    const fit = fitRect(dims.height, cellX, dims.width / 2, item.width, item.height);
    // pdf-lib embeds the raw page content and ignores the source page's /Rotate
    // flag. Rasterizing rotated source pages keeps mixed-orientation scans
    // upright and prevents some duplex backs from printing upside down.
    const useRaster = !item.embedded || item.rotation !== 0;
    if (!useRaster) {
      page.drawPage(item.embedded!, {
        x: rotateBack ? fit.x + fit.width : fit.x,
        y: rotateBack ? fit.y + fit.height : fit.y,
        width: fit.width,
        height: fit.height,
        rotate: rotateBack ? degrees(180) : undefined
      });
    } else {
      const image = await getRaster(item);
      page.drawImage(image, {
        x: rotateBack ? fit.x + fit.width : fit.x,
        y: rotateBack ? fit.y + fit.height : fit.y,
        width: fit.width,
        height: fit.height,
        rotate: rotateBack ? degrees(180) : undefined
      });
    }
    if (options.settings.numbers && logicalIndex != null) {
      const text = `p.${logicalIndex + 1}`;
      if (rotateBack) {
        page.drawText(text, {
          x: cellX + dims.width / 4 + 14,
          y: dims.height - 14,
          size: 9,
          font,
          color: rgb(0.3, 0.3, 0.35),
          rotate: degrees(180)
        });
      } else {
        page.drawText(text, {
          x: cellX + dims.width / 4 - 7,
          y: 14,
          size: 9,
          font,
          color: rgb(0.3, 0.3, 0.35)
        });
      }
    }
  };

  for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex += 1) {
    if (options.shouldAbort?.()) throw new ImposeAbortedError();
    const { front, back } = mapping[sheetIndex];
    const rotateBack = options.settings.flip === 'long';
    const frontPage = output.addPage([dims.width, dims.height]);
    await drawHalf(frontPage, front[0] == null ? null : logical[front[0]], 0, front[0], false);
    await drawHalf(frontPage, front[1] == null ? null : logical[front[1]], dims.width / 2, front[1], false);
    if (options.settings.guides) {
      frontPage.drawLine({
        start: { x: dims.width / 2, y: 0 },
        end: { x: dims.width / 2, y: dims.height },
        thickness: 0.8,
        color: rgb(0.29, 0.27, 1),
        opacity: 0.55
      });
    }
    const backPage = output.addPage([dims.width, dims.height]);
    await drawHalf(backPage, back[0] == null ? null : logical[back[0]], 0, back[0], rotateBack);
    await drawHalf(backPage, back[1] == null ? null : logical[back[1]], dims.width / 2, back[1], rotateBack);
    if (options.settings.guides) {
      backPage.drawLine({
        start: { x: dims.width / 2, y: 0 },
        end: { x: dims.width / 2, y: dims.height },
        thickness: 0.8,
        color: rgb(0, 0.4, 0.42),
        opacity: 0.55
      });
    }
    progress(12 + ((sheetIndex + 1) / sheetCount) * 76, `Laying out sheet ${sheetIndex + 1} of ${sheetCount}…`);
    if (sheetIndex % 2 === 0) await nextFrame();
  }

  progress(92, 'Optimizing embedded images…');
  await compressPdfImages(output, {
    maxDimension: 2400,
    quality: 0.88,
    minPixels: 180_000,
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
    sheetCount,
    pageCount: total,
    mapping,
    elapsed: (performance.now() - start) / 1000
  };
}

export async function makeDemoPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let index = 1; index <= 8; index += 1) {
    const page = doc.addPage([595, 842]);
    page.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(0.96, 0.95, 1) });
    page.drawRectangle({ x: 24, y: 24, width: 547, height: 794, borderColor: rgb(0.29, 0.27, 1), borderWidth: 3 });
    page.drawText(`DEMO PAGE ${index}`, { x: 100, y: 460, size: 44, color: rgb(0.15, 0.15, 0.5), font });
    page.drawText('After cut and stack, this should read 1 to 8 in order.', {
      x: 56,
      y: 424,
      size: 11,
      color: rgb(0.3, 0.3, 0.35),
      font
    });
    page.drawText(`Page ${index} of 8`, { x: 250, y: 64, size: 13, color: rgb(0.3, 0.3, 0.35), font });
  }
  return savePdfWithoutMetadata(doc);
}
