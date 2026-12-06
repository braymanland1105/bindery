import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.js?url';
import { askPassword } from '../app/uiStore';
import { clamp } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjsLib };
export type { PDFDocumentProxy, PDFPageProxy };

export type PageMeta = {
  index: number;
  width: number;
  height: number;
  intrinsicRotation: number;
};

function publicAsset(path: string): string {
  return new URL(path, document.baseURI).href;
}

const LOAD_OPTIONS = {
  cMapUrl: publicAsset('pdfjs/cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: publicAsset('pdfjs/standard_fonts/'),
  isEvalSupported: false
};

export class PdfPasswordCancelled extends Error {
  code = 'cancelled';
  constructor() {
    super('Password prompt cancelled.');
    this.name = 'PdfPasswordCancelled';
  }
}

export async function openPdfJs(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const task = pdfjsLib.getDocument({
    ...LOAD_OPTIONS,
    data: new Uint8Array(bytes),
    ...(password ? { password } : {})
  });
  return task.promise;
}

export async function openPdfWithPassword(
  bytes: Uint8Array,
  fileName: string,
  maxAttempts = 5
): Promise<PDFDocumentProxy> {
  let password: string | undefined;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await openPdfJs(bytes, password);
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name !== 'PasswordException') throw error;
      const entered = await askPassword(fileName, attempt > 0);
      if (!entered) throw new PdfPasswordCancelled();
      password = entered;
    }
  }
  throw new Error('Too many incorrect password attempts.');
}

export async function readPageMeta(
  doc: PDFDocumentProxy,
  onProgress?: (fraction: number) => void
): Promise<PageMeta[]> {
  const pages: PageMeta[] = [];
  for (let index = 1; index <= doc.numPages; index += 1) {
    const page = await doc.getPage(index);
    const rotation = page.rotate || 0;
    const viewport = page.getViewport({ scale: 1, rotation });
    pages.push({
      index: index - 1,
      width: viewport.width,
      height: viewport.height,
      intrinsicRotation: rotation
    });
    if (index % 8 === 0) {
      onProgress?.(index / doc.numPages);
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    }
  }
  onProgress?.(1);
  return pages;
}

export async function pageHasText(doc: PDFDocumentProxy, pageIndex: number): Promise<boolean> {
  try {
    const page = await doc.getPage(pageIndex + 1);
    const content = await page.getTextContent();
    return content.items.some((item: unknown) => {
      const entry = item as { str?: string };
      return !!entry.str && entry.str.trim().length > 0;
    });
  } catch {
    return false;
  }
}

export async function renderPdfPage(
  doc: PDFDocumentProxy,
  pageIndex: number,
  rotation: number,
  targetWidth: number,
  options?: { background?: string; maxScale?: number }
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number; page: PDFPageProxy }> {
  const page = await doc.getPage(pageIndex + 1);
  const combinedRotation = ((page.rotate || 0) + rotation) % 360;
  const base = page.getViewport({ scale: 1, rotation: combinedRotation });
  const maxScale = options?.maxScale ?? 3.2;
  const scale = clamp(targetWidth / base.width, 0.15, maxScale);
  const viewport = page.getViewport({ scale, rotation: combinedRotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas rendering is unavailable.');
  context.fillStyle = options?.background ?? '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvasContext: context,
    viewport,
    background: options?.background ?? '#ffffff',
    intent: 'display'
  }).promise;
  return { canvas, width: base.width, height: base.height, page };
}

export async function destroyPdf(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  try {
    await doc.destroy();
  } catch {
    /* noop */
  }
}

export function isPasswordError(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === 'PasswordException';
}
