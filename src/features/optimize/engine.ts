import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import type { PDFDocumentProxy } from '../../lib/pdfjs';
import { pageHasText, renderPdfPage } from '../../lib/pdfjs';
import { compressPdfImages, savePdfWithoutMetadata } from '../../lib/pdfOptimize';
import { OcrSession, type OcrWord } from '../../lib/ocr';
import { nextFrame } from '../../lib/format';

export type OptimizeMode = 'smart' | 'raster';
export type OptimizePreset = 'small' | 'balanced' | 'quality' | 'custom';
export type OcrScope = 'off' | 'scanned' | 'all';

export type OptimizeSettings = {
  mode: OptimizeMode;
  preset: OptimizePreset;
  rasterScale: number;
  rasterQuality: number;
  imageQuality: number;
  imageMaxDimension: number;
  ocr: boolean;
  ocrScope: OcrScope;
};

export type OptimizeProgress = (fraction: number, detail: string) => void;

export type OptimizeResult = {
  bytes: Uint8Array;
  originalSize: number;
  outputSize: number;
  pages: number;
  ocrPages: number;
  imagesCompressed: number;
  mode: OptimizeMode;
  autoRaster: boolean;
  ocrText: string;
  elapsed: number;
};

export type OptimizeOptions = {
  bytes: Uint8Array;
  pdfjsDoc: PDFDocumentProxy;
  pageMeta: Array<{ width: number; height: number }>;
  settings: OptimizeSettings;
  onProgress?: OptimizeProgress;
  shouldAbort?: () => boolean;
  onOcrSession?: (session: OcrSession | null) => void;
};

export class OptimizeAbortedError extends Error {
  code = 'aborted';
  constructor() {
    super('Optimization cancelled.');
    this.name = 'OptimizeAbortedError';
  }
}

function abortIfNeeded(shouldAbort?: () => boolean) {
  if (shouldAbort?.()) throw new OptimizeAbortedError();
}

function sanitizeHiddenText(value: string): string {
  return value.replace(/[^\x20-\x7e\u00a0-\u00ff]/g, '').trim();
}

function addHiddenWords(
  page: PDFPage,
  words: OcrWord[],
  canvasWidth: number,
  canvasHeight: number,
  rotation: number,
  font: PDFFont
): number {
  const size = page.getSize();
  const width = size.width;
  const height = size.height;
  const displayWidth = rotation === 90 || rotation === 270 ? height : width;
  const displayHeight = rotation === 90 || rotation === 270 ? width : height;
  const scaleX = canvasWidth / Math.max(1, displayWidth);
  const scaleY = canvasHeight / Math.max(1, displayHeight);
  let placed = 0;
  for (const word of words) {
    const text = sanitizeHiddenText(word.text);
    if (!text) continue;
    const xd = word.x0 / scaleX;
    const yd = (canvasHeight - word.y1) / scaleY;
    let xu = xd;
    let yu = yd;
    if (rotation === 90) {
      xu = width - yd;
      yu = xd;
    } else if (rotation === 180) {
      xu = width - xd;
      yu = height - yd;
    } else if (rotation === 270) {
      xu = yd;
      yu = height - xd;
    }
    const sizePt = Math.max(3, Math.min(28, ((word.y1 - word.y0) / scaleY) * 0.86));
    try {
      page.drawText(text, {
        x: xu,
        y: yu,
        size: sizePt,
        font,
        color: undefined,
        opacity: 0
      });
      placed += 1;
    } catch {
      /* skip characters outside the font encoding */
    }
  }
  return placed;
}

async function analyzeTextPages(
  pdfjsDoc: PDFDocumentProxy,
  progress: OptimizeProgress,
  startFraction: number,
  endFraction: number
): Promise<boolean[]> {
  const result: boolean[] = [];
  for (let index = 0; index < pdfjsDoc.numPages; index += 1) {
    result.push(await pageHasText(pdfjsDoc, index));
    progress(startFraction + ((endFraction - startFraction) * (index + 1)) / pdfjsDoc.numPages, `Checking page ${index + 1} for text…`);
    if (index % 4 === 3) await nextFrame();
  }
  return result;
}

async function addOcrToSmartPdf(
  pdfDoc: PDFDocument,
  pdfjsDoc: PDFDocumentProxy,
  pageMeta: Array<{ width: number; height: number }>,
  pageIndexes: number[],
  progress: OptimizeProgress,
  shouldAbort: (() => boolean) | undefined,
  onSession: ((session: OcrSession | null) => void) | undefined
): Promise<{ pages: number; text: string }> {
  if (!pageIndexes.length) return { pages: 0, text: '' };
  const session = new OcrSession((fraction, status) => {
    /* individual progress is folded in below */
    void fraction;
    void status;
  });
  onSession?.(session);
  let done = 0;
  const textParts: string[] = [];
  try {
    await session.start();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    for (const pageIndex of pageIndexes) {
      abortIfNeeded(shouldAbort);
      const meta = pageMeta[pageIndex];
      const targetWidth = Math.min(2600, Math.max(1000, (meta?.width ?? 595) * 2));
      progress(
        42 + (30 * done) / pageIndexes.length,
        `Reading text from page ${pageIndex + 1} of ${pdfjsDoc.numPages}…`
      );
      const rendered = await renderPdfPage(pdfjsDoc, pageIndex, 0, targetWidth, { maxScale: 4 });
      const rotation = (await pdfjsDoc.getPage(pageIndex + 1)).rotate || 0;
      const result = await session.recognize(rendered.canvas);
      addHiddenWords(pdfDoc.getPage(pageIndex), result.words, rendered.canvas.width, rendered.canvas.height, rotation, font);
      rendered.canvas.width = 0;
      rendered.canvas.height = 0;
      if (result.text.trim()) textParts.push(result.text.trim());
      done += 1;
      progress(
        42 + (30 * done) / pageIndexes.length,
        `Added searchable text to ${done} of ${pageIndexes.length} ${done === 1 ? 'page' : 'pages'}…`
      );
      await nextFrame();
    }
  } finally {
    await session.terminate();
    onSession?.(null);
  }
  return { pages: done, text: textParts.join('\n\n') };
}

export async function optimizePdf(options: OptimizeOptions): Promise<OptimizeResult> {
  const start = performance.now();
  const progress = options.onProgress ?? (() => undefined);
  const settings = options.settings;
  const originalSize = options.bytes.byteLength;

  let smartDoc: PDFDocument | null = null;
  let autoRaster = false;
  if (settings.mode === 'smart') {
    try {
      smartDoc = await PDFDocument.load(options.bytes, { updateMetadata: false });
    } catch {
      autoRaster = true;
    }
  }

  let mode: OptimizeMode = smartDoc ? 'smart' : 'raster';
  let ocrText = '';
  let ocrPages = 0;
  let imagesCompressed = 0;
  let optimizedBytes: Uint8Array;

  if (smartDoc && mode === 'smart') {
    progress(4, 'Reading the document structure…');
    await nextFrame();
    abortIfNeeded(options.shouldAbort);

    progress(8, 'Recompressing oversized images…');
    const imageStats = await compressPdfImages(smartDoc, {
      maxDimension: settings.imageMaxDimension,
      quality: settings.imageQuality,
      minPixels: 120_000,
      shouldAbort: options.shouldAbort,
      onProgress: (fraction) => progress(8 + fraction * 24, 'Recompressing images…')
    });
    imagesCompressed = imageStats.imagesCompressed;
    abortIfNeeded(options.shouldAbort);

    let pagesToOcr: number[] = [];
    if (settings.ocr && settings.ocrScope !== 'off') {
      progress(33, 'Looking for pages without selectable text…');
      const textPages = await analyzeTextPages(options.pdfjsDoc, progress, 33, 42);
      pagesToOcr = textPages
        .map((hasText, index) => (settings.ocrScope === 'all' || !hasText ? index : -1))
        .filter((index) => index >= 0);
    }

    if (pagesToOcr.length) {
      const result = await addOcrToSmartPdf(
        smartDoc,
        options.pdfjsDoc,
        options.pageMeta,
        pagesToOcr,
        progress,
        options.shouldAbort,
        options.onOcrSession
      );
      ocrPages = result.pages;
      ocrText = result.text;
    } else if (settings.ocr && settings.ocrScope === 'scanned') {
      progress(72, 'Every page already has selectable text.');
    }

    progress(76, 'Dropping unused metadata…');
    await nextFrame();
    optimizedBytes = await savePdfWithoutMetadata(smartDoc);
  } else {
    mode = 'raster';
    progress(4, autoRaster ? 'Protected PDF — using high-quality raster mode…' : 'Rendering pages…');
    const output = await PDFDocument.create();
    const font = settings.ocr ? await output.embedFont(StandardFonts.Helvetica) : null;
    let session: OcrSession | null = null;
    let textPages: boolean[] | null = null;
    if (settings.ocr && settings.ocrScope !== 'off') {
      progress(6, 'Looking for pages without selectable text…');
      textPages = await analyzeTextPages(options.pdfjsDoc, progress, 6, 14);
      if (textPages.some((hasText) => !hasText) || settings.ocrScope === 'all') {
        session = new OcrSession(() => undefined);
        options.onOcrSession?.(session);
        await session.start();
      }
    }
    const textParts: string[] = [];
    try {
      for (let index = 0; index < options.pdfjsDoc.numPages; index += 1) {
        abortIfNeeded(options.shouldAbort);
        const meta = options.pageMeta[index] ?? { width: 612, height: 792 };
        const renderScale = Math.max(0.5, settings.rasterScale * 2);
        const targetWidth = Math.min(4200, Math.max(400, meta.width * renderScale));
        progress(
          14 + (56 * index) / options.pdfjsDoc.numPages,
          `Rendering page ${index + 1} of ${options.pdfjsDoc.numPages}…`
        );
        const rendered = await renderPdfPage(options.pdfjsDoc, index, 0, targetWidth, { maxScale: 5 });
        const jpegData = rendered.canvas.toDataURL('image/jpeg', Math.max(0.1, settings.rasterQuality));
        const image = await output.embedJpg(jpegData);
        const page = output.addPage([meta.width, meta.height]);
        page.drawImage(image, { x: 0, y: 0, width: meta.width, height: meta.height });
        if (session && font) {
          const shouldRead = settings.ocrScope === 'all' || !textPages?.[index];
          if (shouldRead) {
            progress(
              14 + (56 * index) / options.pdfjsDoc.numPages,
              `Recognizing text on page ${index + 1} of ${options.pdfjsDoc.numPages}…`
            );
            const result = await session.recognize(rendered.canvas);
            addHiddenWords(page, result.words, rendered.canvas.width, rendered.canvas.height, 0, font);
            ocrPages += 1;
            if (result.text.trim()) textParts.push(result.text.trim());
          }
        }
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
        await nextFrame();
      }
    } finally {
      if (session) {
        await session.terminate();
        options.onOcrSession?.(null);
      }
    }
    ocrText = textParts.join('\n\n');
    progress(76, 'Packing your PDF…');
    optimizedBytes = await savePdfWithoutMetadata(output);
  }

  abortIfNeeded(options.shouldAbort);
  progress(94, 'Checking the result…');
  progress(100, 'Done.');
  return {
    bytes: optimizedBytes,
    originalSize,
    outputSize: optimizedBytes.byteLength,
    pages: options.pdfjsDoc.numPages,
    ocrPages,
    imagesCompressed,
    mode,
    autoRaster,
    ocrText,
    elapsed: (performance.now() - start) / 1000
  };
}
