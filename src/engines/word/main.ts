import './docxLayout.css';

type WordResult = {
  bytes: Uint8Array;
  engine: 'layout' | 'reflow';
  layoutError?: string;
  pageSetup?: unknown;
};

type ConvertFn = (
  buffer: ArrayBuffer,
  fileName: string,
  onProgress: (fraction: number, detail?: string) => void
) => Promise<WordResult>;

declare global {
  interface Window {
    BindDocx?: { convert: ConvertFn };
    JSZip?: unknown;
    PDFLib?: unknown;
    docx?: unknown;
    mammoth?: unknown;
    pdfMake?: unknown;
    htmlToPdfmake?: unknown;
    fontkit?: unknown;
    __bindLastWordEngine?: string;
    __bindLastWordError?: string;
  }
}

function post(message: Record<string, unknown>, transfer?: Transferable[]) {
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ source: 'bindery-word-engine', ...message }, '*', transfer);
  }
}

const vendorScripts: Array<{ local: string; cdn: string }> = [
  {
    local: 'word/lib/jszip.min.js',
    cdn: 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'
  },
  {
    local: 'word/lib/pdf-lib.min.js',
    cdn: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'
  },
  {
    local: 'word/lib/fontkit.umd.min.js',
    cdn: 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js'
  },
  {
    local: 'word/lib/docx-preview.min.js',
    cdn: 'https://cdn.jsdelivr.net/npm/docx-preview@0.4.1/dist/docx-preview.min.js'
  },
  {
    local: 'word/lib/mammoth.browser.min.js',
    cdn: 'https://cdn.jsdelivr.net/npm/mammoth@1.9.1/mammoth.browser.min.js'
  },
  {
    local: 'word/lib/pdfmake.min.js',
    cdn: 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/pdfmake.min.js'
  },
  {
    local: 'word/lib/vfs_fonts.js',
    cdn: 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/vfs_fonts.js'
  },
  {
    local: 'word/lib/html-to-pdfmake.js',
    cdn: 'https://cdn.jsdelivr.net/npm/html-to-pdfmake@2.5.16/browser.js'
  }
];

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`Could not load ${src}`));
    };
    document.head.appendChild(script);
  });
}

async function loadVendorGlobals(): Promise<void> {
  const base = new URL('.', window.location.href);
  for (const entry of vendorScripts) {
    try {
      await loadScript(new URL(entry.local, base).href);
    } catch {
      // Local assets are bundled. The CDN is only a safety net for a damaged install.
      await loadScript(entry.cdn);
    }
  }
}

async function boot() {
  try {
    await loadVendorGlobals();
    try {
      await import('./docxLayout.js');
    } catch (layoutError) {
      console.warn('Bindery: high-fidelity Word layout did not load; the compact converter will handle Word files.', layoutError);
    }
    await import('./docxFallback.js');
    if (!window.BindDocx || typeof window.BindDocx.convert !== 'function') {
      throw new Error('The Word conversion engines did not initialise.');
    }
    post({ type: 'ready' });
  } catch (error) {
    post({
      type: 'boot-error',
      message: error instanceof Error ? error.message : String(error)
    });
  }
}

window.addEventListener('message', async (event) => {
  const data = event.data as
    | {
        source?: string;
        type?: string;
        jobId?: string;
        buffer?: ArrayBuffer;
        fileName?: string;
      }
    | undefined;
  if (!data || data.source !== 'bindery-word-host' || data.type !== 'convert' || !data.jobId) return;

  const jobId = data.jobId;
  try {
    if (!window.BindDocx || typeof window.BindDocx.convert !== 'function') {
      throw new Error('The Word conversion engines are not ready yet.');
    }
    if (!data.buffer) throw new Error('The Word file was empty.');
    post({ type: 'progress', jobId, fraction: 0.01, detail: 'Opening the Word document…' });
    const result = await window.BindDocx.convert(data.buffer, data.fileName ?? 'Document.docx', (fraction, detail) => {
      post({ type: 'progress', jobId, fraction, detail: detail ?? 'Converting Word document…' });
    });
    const bytes = result.bytes.slice();
    post(
      {
        type: 'result',
        jobId,
        buffer: bytes.buffer,
        engine: result.engine,
        layoutError: result.layoutError ?? ''
      },
      [bytes.buffer]
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'error', jobId, message });
  }
});

void boot();
