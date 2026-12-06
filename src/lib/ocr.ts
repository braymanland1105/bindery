import { createWorker, type Worker } from 'tesseract.js';

export type OcrWord = {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export type OcrPageResult = {
  text: string;
  words: OcrWord[];
  width: number;
  height: number;
  confidence: number;
};

function publicAsset(path: string): string {
  return new URL(path, document.baseURI).href;
}

export class OcrSession {
  private worker: Worker | null = null;
  private progress: (fraction: number, status: string) => void;
  private cancelled = false;

  constructor(progress: (fraction: number, status: string) => void) {
    this.progress = progress;
  }

  async start(): Promise<void> {
    if (this.worker) return;
    this.worker = await createWorker('eng', 1, {
      workerPath: publicAsset('ocr/worker.min.js'),
      corePath: publicAsset('ocr/'),
      langPath: publicAsset('ocr/'),
      logger: (message) => {
        if (this.cancelled) return;
        if (message.status === 'recognizing text') {
          this.progress(message.progress ?? 0, 'Recognizing text');
        } else if (message.status) {
          this.progress(0.04, message.status.replace(/_/g, ' '));
        }
      }
    });
    await this.worker.setParameters({
      preserve_interword_spaces: '1'
    });
  }

  cancel(): void {
    this.cancelled = true;
    void this.terminate();
  }

  async recognize(canvas: HTMLCanvasElement): Promise<OcrPageResult> {
    if (!this.worker) await this.start();
    if (!this.worker) throw new Error('OCR is unavailable.');
    const result = await this.worker.recognize(canvas, {}, { text: true, blocks: true });
    const words: OcrWord[] = [];
    const data = result.data as unknown as {
      text?: string;
      confidence?: number;
      blocks?: Array<{
        paragraphs?: Array<{
          lines?: Array<{
            words?: Array<{
              text?: string;
              confidence?: number;
              bbox?: { x0: number; y0: number; x1: number; y1: number };
            }>;
          }>;
        }>;
      }> | null;
    };
    for (const block of data.blocks ?? []) {
      for (const paragraph of block.paragraphs ?? []) {
        for (const line of paragraph.lines ?? []) {
          for (const word of line.words ?? []) {
            const text = (word.text ?? '').trim();
            if (!text || !word.bbox) continue;
            if ((word.confidence ?? 0) < 25) continue;
            words.push({
              text,
              confidence: word.confidence ?? 0,
              ...word.bbox
            });
          }
        }
      }
    }
    return {
      text: data.text ?? words.map((word) => word.text).join(' '),
      words,
      width: canvas.width,
      height: canvas.height,
      confidence: data.confidence ?? 0
    };
  }

  async terminate(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    if (!worker) return;
    try {
      await worker.terminate();
    } catch {
      /* noop */
    }
  }
}
