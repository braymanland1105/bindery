import { PDFDocument, PDFName, PDFString, degrees, rgb, StandardFonts } from 'pdf-lib';
import { convertWord } from '../../lib/wordBridge';
import {
  openPdfWithPassword,
  PdfPasswordCancelled,
  readPageMeta,
  renderPdfPage,
  type PDFDocumentProxy,
  type PageMeta
} from '../../lib/pdfjs';
import {
  compressPdfImages,
  savePdfWithoutMetadata
} from '../../lib/pdfOptimize';
import { clamp, makeId, nextFrame } from '../../lib/format';

export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const FILE_COLORS = ['#53779f', '#5f7a78', '#a1775d', '#8d6f83', '#5b7f99', '#7b7595', '#947b52', '#5e8b6a'];

export type MergeSourceKind = 'pdf' | 'docx' | 'image';

export type MergeSource = {
  id: string;
  name: string;
  kind: MergeSourceKind;
  size: number;
  pageCount: number;
  color: string;
  bytes: Uint8Array;
  pdfjsDoc: PDFDocumentProxy;
  pdfLibDoc: PDFDocument | null;
  rasterOnly: boolean;
  encrypted: boolean;
  engine?: 'layout' | 'reflow';
  layoutError?: string;
};

export type MergePage = {
  id: string;
  sourceId: string;
  srcIndex: number;
  rotation: number;
  width: number;
  height: number;
  intrinsicRotation: number;
  blank?: boolean;
};

export class MergeAbortedError extends Error {
  code = 'aborted';
  constructor() {
    super('Operation cancelled.');
    this.name = 'MergeAbortedError';
  }
}

export class ImportCancelledError extends Error {
  code = 'cancelled';
  constructor() {
    super('File skipped.');
    this.name = 'ImportCancelledError';
  }
}

export type ImportProgress = (fraction: number, detail: string) => void;

function sourceFromPrepared(args: {
  file: File;
  bytes: Uint8Array;
  pdfjsDoc: PDFDocumentProxy;
  pdfLibDoc: PDFDocument | null;
  kind: MergeSourceKind;
  rasterOnly: boolean;
  encrypted: boolean;
  color: string;
  engine?: 'layout' | 'reflow';
  layoutError?: string;
}): MergeSource {
  return {
    id: makeId('src'),
    name: args.file.name,
    kind: args.kind,
    size: args.file.size,
    pageCount: args.pdfjsDoc.numPages,
    color: args.color,
    bytes: args.bytes,
    pdfjsDoc: args.pdfjsDoc,
    pdfLibDoc: args.pdfLibDoc,
    rasterOnly: args.rasterOnly,
    encrypted: args.encrypted,
    engine: args.engine,
    layoutError: args.layoutError
  };
}

async function loadPdfLibSafely(bytes: Uint8Array): Promise<PDFDocument | null> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    return null;
  }
}

export async function preparePdfFile(
  file: File,
  color: string,
  progress: ImportProgress
): Promise<{ source: MergeSource; meta: PageMeta[] }> {
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than 100 MB. Try a smaller file first.');
  progress(0.03, 'Reading the PDF…');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pdfjsDoc: PDFDocumentProxy;
  try {
    pdfjsDoc = await openPdfWithPassword(bytes, file.name);
  } catch (error) {
    if (error instanceof PdfPasswordCancelled || (error as { name?: string }).name === 'PasswordException') {
      throw new ImportCancelledError();
    }
    throw error;
  }
  progress(0.2, 'Mapping PDF pages…');
  const meta = await readPageMeta(pdfjsDoc, (fraction) => progress(0.2 + fraction * 0.58, 'Mapping PDF pages…'));
  progress(0.84, 'Checking document structure…');
  const pdfLibDoc = await loadPdfLibSafely(bytes);
  progress(1, 'PDF ready');
  return {
    source: sourceFromPrepared({
      file,
      bytes,
      pdfjsDoc,
      pdfLibDoc,
      kind: 'pdf',
      rasterOnly: !pdfLibDoc,
      encrypted: !pdfLibDoc,
      color
    }),
    meta
  };
}

function decodeImage(file: File): Promise<{ width: number; height: number; bitmap: ImageBitmap | HTMLImageElement; cleanup: () => void }> {
  if (window.createImageBitmap) {
    return window
      .createImageBitmap(file, { imageOrientation: 'from-image' })
      .then((bitmap) => ({
        width: bitmap.width,
        height: bitmap.height,
        bitmap,
        cleanup: () => bitmap.close()
      }))
      .catch(() => decodeImageElement(file));
  }
  return decodeImageElement(file);
}

function decodeImageElement(file: File): Promise<{ width: number; height: number; bitmap: HTMLImageElement; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () =>
      resolve({
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
        bitmap: image,
        cleanup: () => URL.revokeObjectURL(url)
      });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be decoded.'));
    };
    image.src = url;
  });
}

export async function prepareImageFile(
  file: File,
  color: string,
  progress: ImportProgress
): Promise<{ source: MergeSource; meta: PageMeta[] }> {
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than 100 MB. Try a smaller file first.');
  progress(0.08, 'Decoding the image…');
  const decoded = await decodeImage(file);
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 2600 / Math.max(decoded.width, decoded.height));
  canvas.width = Math.max(1, Math.round(decoded.width * ratio));
  canvas.height = Math.max(1, Math.round(decoded.height * ratio));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas rendering is unavailable.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(decoded.bitmap, 0, 0, canvas.width, canvas.height);
  decoded.cleanup();
  progress(0.3, 'Fitting the image onto a page…');
  const landscape = canvas.width > canvas.height;
  const pageWidth = landscape ? 841.89 : 595.28;
  const pageHeight = landscape ? 595.28 : 841.89;
  const margin = 28;
  const scale = Math.min((pageWidth - margin * 2) / canvas.width, (pageHeight - margin * 2) / canvas.height);
  const drawWidth = canvas.width * scale;
  const drawHeight = canvas.height * scale;
  const jpegData = canvas.toDataURL('image/jpeg', 0.92);
  canvas.width = 0;
  canvas.height = 0;
  const output = await PDFDocument.create();
  const image = await output.embedJpg(jpegData);
  const page = output.addPage([pageWidth, pageHeight]);
  page.drawImage(image, {
    x: (pageWidth - drawWidth) / 2,
    y: (pageHeight - drawHeight) / 2,
    width: drawWidth,
    height: drawHeight
  });
  progress(0.65, 'Preparing the preview…');
  const bytes = await savePdfWithoutMetadata(output);
  const pdfjsDoc = await openPdfWithPassword(bytes, file.name);
  const meta = await readPageMeta(pdfjsDoc);
  const pdfLibDoc = await loadPdfLibSafely(bytes);
  progress(1, 'Image ready');
  return {
    source: sourceFromPrepared({
      file,
      bytes,
      pdfjsDoc,
      pdfLibDoc,
      kind: 'image',
      rasterOnly: false,
      encrypted: false,
      color
    }),
    meta
  };
}

export async function prepareDocxFile(
  file: File,
  color: string,
  progress: ImportProgress
): Promise<{ source: MergeSource; meta: PageMeta[]; warning?: string }> {
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than 100 MB. Try a smaller file first.');
  progress(0.02, 'Opening the Word document…');
  const buffer = await file.arrayBuffer();
  const converted = await convertWord(buffer, file.name, (fraction, detail) => {
    progress(0.03 + clamp(fraction, 0, 1) * 0.78, detail);
  });
  const bytes = converted.bytes;
  progress(0.84, 'Preparing Word pages…');
  const pdfjsDoc = await openPdfWithPassword(bytes, file.name);
  const meta = await readPageMeta(pdfjsDoc);
  const pdfLibDoc = await loadPdfLibSafely(bytes);
  progress(1, 'Word document ready');
  return {
    source: sourceFromPrepared({
      file,
      bytes,
      pdfjsDoc,
      pdfLibDoc: pdfLibDoc,
      kind: 'docx',
      rasterOnly: false,
      encrypted: false,
      color,
      engine: converted.engine,
      layoutError: converted.layoutError
    }),
    meta,
    warning: converted.engine === 'reflow' ? converted.layoutError : undefined
  };
}

export function pageMetaToDocumentPages(source: MergeSource, meta: PageMeta[]): MergePage[] {
  return meta.map((entry) => ({
    id: makeId('pg'),
    sourceId: source.id,
    srcIndex: entry.index,
    rotation: 0,
    width: entry.width,
    height: entry.height,
    intrinsicRotation: entry.intrinsicRotation
  }));
}

export function makeBlankPage(width = 595.28, height = 841.89): MergePage {
  return {
    id: makeId('pg'),
    sourceId: 'blank',
    srcIndex: 0,
    rotation: 0,
    width,
    height,
    intrinsicRotation: 0,
    blank: true
  };
}

export function sourceMeta(source: MergeSource): string {
  const label = source.kind === 'docx' ? (source.engine === 'reflow' ? 'Word (simplified)' : 'Word') : source.kind === 'pdf' ? 'PDF' : 'Image';
  return `${label} · ${source.pageCount} ${source.pageCount === 1 ? 'page' : 'pages'}`;
}

type MergeOptions = {
  sources: MergeSource[];
  pages: MergePage[];
  numbers: boolean;
  onProgress?: (fraction: number, detail: string) => void;
  shouldAbort?: () => boolean;
};

export type MergeOutput = {
  bytes: Uint8Array;
  size: number;
  pages: number;
  sources: number;
  elapsed: number;
  imagesCompressed: number;
  imagesSeen: number;
};

function abortIfNeeded(shouldAbort?: () => boolean) {
  if (shouldAbort?.()) throw new MergeAbortedError();
}

function addBookmarks(pdfDoc: PDFDocument, sources: Map<string, MergeSource>, firstPages: Map<string, number>) {
  try {
    const entries: Array<{ title: string; pageIndex: number }> = [];
    for (const [fileId, pageIndex] of firstPages) {
      const source = sources.get(fileId);
      if (!source || source.kind === 'image') continue;
      entries.push({
        title: source.name.replace(/\.[^.]+$/, '') || source.name,
        pageIndex
      });
    }
    if (!entries.length) return;
    const context = pdfDoc.context;
    const outlinesRef = context.nextRef();
    const itemRefs = entries.map(() => context.nextRef());
    context.assign(
      outlinesRef,
      context.obj({
        Type: 'Outlines',
        First: itemRefs[0],
        Last: itemRefs[itemRefs.length - 1],
        Count: entries.length
      })
    );
    entries.forEach((entry, index) => {
      const item: Record<string, unknown> = {
        Title: PDFString.of(entry.title),
        Parent: outlinesRef,
        Dest: context.obj([pdfDoc.getPage(entry.pageIndex).ref, PDFName.of('Fit')])
      };
      if (index > 0) item.Prev = itemRefs[index - 1];
      if (index < itemRefs.length - 1) item.Next = itemRefs[index + 1];
      context.assign(itemRefs[index], context.obj(item as never));
    });
    pdfDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
    pdfDoc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  } catch {
    /* bookmarks are optional */
  }
}

function addPageNumber(pdfPage: ReturnType<PDFDocument['getPages']>[number], font: Awaited<ReturnType<PDFDocument['embedFont']>>, index: number, total: number) {
  const rotation = ((pdfPage.getRotation().angle % 360) + 360) % 360;
  const pageSize = pdfPage.getSize();
  const text = `${index + 1} / ${total}`;
  const textSize = 8.5;
  const margin = 16;
  const textWidth = font.widthOfTextAtSize(text, textSize);
  const rotated = rotation === 90 || rotation === 270;
  const displayWidth = rotated ? pageSize.height : pageSize.width;
  const u = Math.max(10, (displayWidth - textWidth) / 2);
  const v = margin;
  let x = u;
  let y = v;
  if (rotation === 90) {
    x = pageSize.width - v;
    y = u;
  } else if (rotation === 180) {
    x = pageSize.width - u;
    y = pageSize.height - v;
  } else if (rotation === 270) {
    x = v;
    y = pageSize.height - u;
  }
  pdfPage.drawText(text, {
    x,
    y,
    size: textSize,
    font,
    color: rgb(0.42, 0.42, 0.48),
    rotate: degrees(rotation)
  });
}

export async function mergeDocuments(options: MergeOptions): Promise<MergeOutput> {
  const start = performance.now();
  const progress = options.onProgress ?? (() => undefined);
  const sourcesById = new Map(options.sources.map((source) => [source.id, source]));
  progress(2, 'Reading your sources locally…');
  await nextFrame();
  abortIfNeeded(options.shouldAbort);

  const output = await PDFDocument.create();
  const firstPages = new Map<string, number>();
  const pdfLibCache = new Map<string, PDFDocument | null>();

  for (const source of options.sources) {
    if (!options.pages.some((page) => page.sourceId === source.id)) continue;
    if (source.pdfLibDoc) pdfLibCache.set(source.id, source.pdfLibDoc);
    else if (!source.rasterOnly) {
      const loaded = await loadPdfLibSafely(source.bytes);
      if (!loaded) source.rasterOnly = true;
      pdfLibCache.set(source.id, loaded);
    } else {
      pdfLibCache.set(source.id, null);
    }
    abortIfNeeded(options.shouldAbort);
  }

  progress(8, 'Binding the pages together…');
  await nextFrame();

  for (let index = 0; index < options.pages.length; index += 1) {
    abortIfNeeded(options.shouldAbort);
    const page = options.pages[index];
    const source = page.blank || page.sourceId === 'blank' ? null : sourcesById.get(page.sourceId);
    if (page.blank || page.sourceId === 'blank') {
      const blankOut = output.addPage([page.width || 595.28, page.height || 841.89]);
      const rotation = ((page.rotation % 360) + 360) % 360;
      if (rotation) blankOut.setRotation(degrees(rotation));
    } else {
      if (!source) throw new Error('A source document is no longer available.');
      const libDoc = pdfLibCache.get(source.id) ?? null;
      if (libDoc && !source.rasterOnly) {
        try {
          const [copied] = await output.copyPages(libDoc, [page.srcIndex]);
          copied.setRotation(degrees((((copied.getRotation().angle || 0) + page.rotation) % 360 + 360) % 360));
          output.addPage(copied);
        } catch {
          source.rasterOnly = true;
          pdfLibCache.set(source.id, null);
          const rendered = await renderPdfPage(source.pdfjsDoc, page.srcIndex, page.rotation, 2200);
          const dataUrl = rendered.canvas.toDataURL('image/jpeg', 0.9);
          rendered.canvas.width = 0;
          rendered.canvas.height = 0;
          const image = await output.embedJpg(dataUrl);
          const rasterPage = output.addPage([rendered.width, rendered.height]);
          rasterPage.drawImage(image, { x: 0, y: 0, width: rendered.width, height: rendered.height });
        }
      } else {
        const rendered = await renderPdfPage(
          source.pdfjsDoc,
          page.srcIndex,
          page.rotation,
          Math.min(2200, Math.max(1200, page.width * 1.8))
        );
        const dataUrl = rendered.canvas.toDataURL('image/jpeg', 0.9);
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
        const image = await output.embedJpg(dataUrl);
        const rasterPage = output.addPage([rendered.width, rendered.height]);
        rasterPage.drawImage(image, { x: 0, y: 0, width: rendered.width, height: rendered.height });
      }
      if (!firstPages.has(source.id) && !page.blank) {
        firstPages.set(source.id, output.getPageCount() - 1);
      }
    }
    if (index % 2 === 0 || index === options.pages.length - 1) {
      progress(10 + 64 * ((index + 1) / Math.max(1, options.pages.length)), `Binding page ${index + 1} of ${options.pages.length}…`);
      await nextFrame();
    }
  }

  abortIfNeeded(options.shouldAbort);
  if (options.numbers) {
    progress(76, 'Numbering the pages…');
    const font = await output.embedFont(StandardFonts.Helvetica);
    output.getPages().forEach((page, index) => addPageNumber(page, font, index, output.getPageCount()));
    await nextFrame();
  }

  addBookmarks(output, sourcesById, firstPages);
  abortIfNeeded(options.shouldAbort);

  progress(82, 'Compressing images and stripping metadata…');
  const imageStats = await compressPdfImages(output, {
    maxDimension: 1800,
    quality: 0.82,
    minPixels: 120_000,
    shouldAbort: options.shouldAbort,
    onProgress: (fraction) => progress(82 + fraction * 11, 'Compressing images…')
  });
  abortIfNeeded(options.shouldAbort);

  progress(94, 'Packing your PDF…');
  await nextFrame();
  const bytes = await savePdfWithoutMetadata(output);
  progress(100, 'All bound together.');
  return {
    bytes,
    size: bytes.byteLength,
    pages: output.getPageCount(),
    sources: new Set(options.pages.filter((page) => !page.blank).map((page) => page.sourceId)).size,
    elapsed: (performance.now() - start) / 1000,
    imagesCompressed: imageStats.imagesCompressed,
    imagesSeen: imageStats.imagesSeen
  };
}
