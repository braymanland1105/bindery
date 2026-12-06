import { convertWord } from '../../lib/wordBridge';
import { DocxMergeAbortedError, mergeDocxFiles } from '../../lib/docxMerge';
import { openPdfJs, readPageMeta, type PDFDocumentProxy, type PageMeta } from '../../lib/pdfjs';
import { clamp, makeId } from '../../lib/format';
import type { PreviewPage } from '../../lib/previewTypes';

export const MAX_WORD_BYTES = 100 * 1024 * 1024;
export { DocxMergeAbortedError };

export type WordSource = {
  id: string;
  name: string;
  kind: 'docx';
  size: number;
  color: string;
  bytes: Uint8Array;
  pageCount: number;
  pdfjsDoc: PDFDocumentProxy;
  engine: 'layout' | 'reflow';
  layoutError?: string;
};

export type WordPage = PreviewPage & {
  intrinsicRotation: number;
};

export type PrepareWordOptions = {
  color: string;
  onProgress?: (percent: number, detail: string) => void;
};

export type PreparedWord = {
  source: WordSource;
  pages: WordPage[];
  warning?: string;
};

function pagesFromMeta(source: WordSource, meta: PageMeta[]): WordPage[] {
  return meta.map((page) => ({
    id: makeId('wp'),
    sourceId: source.id,
    srcIndex: page.index,
    rotation: 0,
    width: page.width,
    height: page.height,
    intrinsicRotation: page.intrinsicRotation
  }));
}

export async function prepareWordFile(file: File, options: PrepareWordOptions): Promise<PreparedWord> {
  const progress = options.onProgress ?? (() => undefined);
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > MAX_WORD_BYTES) throw new Error('This file is larger than 100 MB.');
  if (!/\.docx$/i.test(file.name)) {
    throw new Error(
      /\.doc$/i.test(file.name)
        ? 'Legacy .doc files are not supported. Save the file as .docx and try again.'
        : 'Choose a .docx Word document.'
    );
  }

  progress(2, 'Opening the Word document…');
  const buffer = await file.arrayBuffer();
  const original = new Uint8Array(buffer);
  const converted = await convertWord(buffer, file.name, (fraction, detail) => {
    progress(3 + clamp(fraction, 0, 1) * 78, detail);
  });
  progress(84, 'Preparing page previews…');
  const pdfjsDoc = await openPdfJs(converted.bytes);
  const meta = await readPageMeta(pdfjsDoc, (fraction) => {
    progress(84 + clamp(fraction, 0, 1) * 14, 'Preparing page previews…');
  });
  const source: WordSource = {
    id: makeId('wsrc'),
    name: file.name,
    kind: 'docx',
    size: file.size,
    color: options.color,
    bytes: original,
    pageCount: meta.length,
    pdfjsDoc,
    engine: converted.engine,
    layoutError: converted.layoutError
  };
  progress(100, 'Ready.');
  return {
    source,
    pages: pagesFromMeta(source, meta),
    warning: converted.engine === 'reflow' ? converted.layoutError : undefined
  };
}

export type MergeWordOptions = {
  sources: WordSource[];
  shouldAbort?: () => boolean;
  onProgress?: (percent: number, detail: string) => void;
};

export type WordMergeOutput = {
  bytes: Uint8Array;
  size: number;
  pages: number;
  sources: number;
  elapsed: number;
};

export async function mergeWordDocuments(options: MergeWordOptions): Promise<WordMergeOutput> {
  if (!options.sources.length) throw new Error('Add at least one Word document.');
  const start = performance.now();
  const progress = options.onProgress ?? (() => undefined);
  const bytes = await mergeDocxFiles(
    options.sources.map((source) => ({ name: source.name, bytes: source.bytes })),
    { shouldAbort: options.shouldAbort },
    progress
  );
  return {
    bytes,
    size: bytes.byteLength,
    pages: options.sources.reduce((total, source) => total + source.pageCount, 0),
    sources: options.sources.length,
    elapsed: (performance.now() - start) / 1000
  };
}

export type WordPreview = {
  source: WordSource;
  pages: WordPage[];
};

export async function previewMergedWord(
  bytes: Uint8Array,
  name: string,
  onProgress: (percent: number, detail: string) => void = () => undefined
): Promise<WordPreview> {
  const converted = await convertWord(bytes.slice().buffer, name, (fraction, detail) => {
    onProgress(2 + clamp(fraction, 0, 1) * 82, detail);
  });
  const pdfjsDoc = await openPdfJs(converted.bytes);
  const meta = await readPageMeta(pdfjsDoc);
  const source: WordSource = {
    id: makeId('wout'),
    name,
    kind: 'docx',
    size: bytes.byteLength,
    color: '#53779f',
    bytes,
    pageCount: meta.length,
    pdfjsDoc,
    engine: converted.engine,
    layoutError: converted.layoutError
  };
  onProgress(100, 'Ready.');
  return { source, pages: pagesFromMeta(source, meta) };
}
