type WordResult = {
  bytes: Uint8Array;
  engine: 'layout' | 'reflow';
  layoutError: string;
};

type Pending = {
  resolve: (result: WordResult) => void;
  reject: (error: Error) => void;
  onProgress: (fraction: number, detail: string) => void;
  timer: ReturnType<typeof setTimeout>;
};

let iframe: HTMLIFrameElement | null = null;
let readyPromise: Promise<void> | null = null;
let readyResolve: (() => void) | null = null;
let readyReject: ((error: Error) => void) | null = null;
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Pending>();
let jobCounter = 0;
let listenerAttached = false;

function cleanupIframe() {
  if (iframe) iframe.remove();
  iframe = null;
  readyPromise = null;
  readyResolve = null;
  readyReject = null;
}

function onMessage(event: MessageEvent) {
  if (!iframe || event.source !== iframe.contentWindow) return;
  const data = event.data as
    | {
        source?: string;
        type?: string;
        jobId?: string;
        buffer?: ArrayBuffer;
        engine?: 'layout' | 'reflow';
        layoutError?: string;
        fraction?: number;
        detail?: string;
        message?: string;
      }
    | undefined;
  if (!data || data.source !== 'bindery-word-engine') return;

  if (data.type === 'ready') {
    readyResolve?.();
    readyResolve = null;
    readyReject = null;
    return;
  }
  if (data.type === 'boot-error') {
    const reject = readyReject;
    readyReject = null;
    readyResolve = null;
    cleanupIframe();
    reject?.(new Error(data.message || 'The Word engine could not start.'));
    return;
  }
  if (!data.jobId) return;
  const entry = pending.get(data.jobId);
  if (!entry) return;
  if (data.type === 'progress') {
    entry.onProgress(data.fraction ?? 0, data.detail ?? 'Converting Word document…');
    return;
  }
  if (data.type === 'result' && data.buffer) {
    clearTimeout(entry.timer);
    pending.delete(data.jobId);
    entry.resolve({
      bytes: new Uint8Array(data.buffer),
      engine: data.engine ?? 'layout',
      layoutError: data.layoutError ?? ''
    });
    return;
  }
  if (data.type === 'error') {
    clearTimeout(entry.timer);
    pending.delete(data.jobId);
    entry.reject(new Error(data.message || 'The Word document could not be converted.'));
  }
}

function createIframe(): Promise<void> {
  if (iframe && readyPromise) return readyPromise;
  cleanupIframe();
  iframe = document.createElement('iframe');
  iframe.title = 'Bindery Word conversion engine';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '1400px';
  iframe.style.height = '1000px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.zIndex = '-1';

  readyPromise = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });

  const timeout = setTimeout(() => {
    if (!readyResolve) return;
    readyReject?.(new Error('The Word engine did not finish loading. Check your connection and try again.'));
    readyResolve = null;
    readyReject = null;
    cleanupIframe();
  }, 35000);

  const resolveReady = readyPromise.then(() => {
    clearTimeout(timeout);
  });

  if (!listenerAttached) {
    window.addEventListener('message', onMessage);
    listenerAttached = true;
  }
  iframe.addEventListener(
    'load',
    () => {
      /* readiness is announced by the engine itself */
    },
    { once: true }
  );
  iframe.src = new URL('word-engine.html', window.location.href).href;
  document.body.appendChild(iframe);
  return resolveReady;
}

export function convertWord(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress: (fraction: number, detail: string) => void = () => undefined
): Promise<WordResult> {
  const run = queue.then(async () => {
    await createIframe();
    const jobId = `word_${++jobCounter}`;
    return new Promise<WordResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(jobId);
        reject(new Error('The Word conversion took too long.'));
      }, 6 * 60 * 1000);
      pending.set(jobId, { resolve, reject, onProgress, timer });
      const copy = buffer.slice(0);
      iframe?.contentWindow?.postMessage(
        {
          source: 'bindery-word-host',
          type: 'convert',
          jobId,
          buffer: copy,
          fileName
        },
        '*',
        [copy]
      );
    });
  });
  queue = run.catch(() => undefined);
  return run;
}

export function preloadWordEngine(): void {
  void createIframe().catch(() => undefined);
}

export function destroyWordEngine(): void {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(new Error('The Word engine was closed.'));
  }
  pending.clear();
  cleanupIframe();
}
