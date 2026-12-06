import { renderPdfPage, type PDFDocumentProxy } from '../../lib/pdfjs';

type Task = {
  key: string;
  doc: PDFDocumentProxy;
  pageIndex: number;
  rotation: number;
  width: number;
  resolve: (url: string) => void;
  reject: (error: unknown) => void;
};

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const queue: Task[] = [];
let active = 0;
const MAX_CONCURRENCY = 3;
const MAX_CACHE = 260;

function remember(key: string, url: string) {
  cache.set(key, url);
  if (cache.size > MAX_CACHE) {
    const first = cache.keys().next().value;
    if (typeof first === 'string') cache.delete(first);
  }
}

function pump() {
  while (active < MAX_CONCURRENCY && queue.length) {
    const task = queue.shift();
    if (!task) break;
    if (cache.has(task.key)) {
      task.resolve(cache.get(task.key)!);
      continue;
    }
    active += 1;
    void renderPdfPage(task.doc, task.pageIndex, task.rotation, task.width)
      .then((rendered) => {
        const url = rendered.canvas.toDataURL('image/jpeg', 0.82);
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
        remember(task.key, url);
        task.resolve(url);
      })
      .catch(task.reject)
      .finally(() => {
        active = Math.max(0, active - 1);
        pump();
      });
  }
}

export function cachedThumbnail(key: string): string | undefined {
  return cache.get(key);
}

export function requestThumbnail(
  key: string,
  doc: PDFDocumentProxy,
  pageIndex: number,
  rotation: number,
  width = 420
): Promise<string> {
  const existing = cache.get(key);
  if (existing) return Promise.resolve(existing);
  const running = pending.get(key);
  if (running) return running;
  const promise = new Promise<string>((resolve, reject) => {
    queue.push({ key, doc, pageIndex, rotation, width, resolve, reject });
    pump();
  });
  pending.set(key, promise);
  promise.finally(() => pending.delete(key)).catch(() => undefined);
  return promise;
}

export function clearThumbnailCache(): void {
  cache.clear();
  queue.length = 0;
}
