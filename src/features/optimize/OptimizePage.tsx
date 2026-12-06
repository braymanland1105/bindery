import { useEffect, useRef, useState } from 'react';
import {
  Icon,
  Modal,
  ProgressBar,
  ProgressRing,
  Segmented,
  SwitchRow
} from '../../components/ui';
import { DropZone, PageHead } from '../../components/inputs';
import { FileDropOverlay, useGlobalFileDrop } from '../../components/useGlobalFileDrop';
import { useUiStore } from '../../app/uiStore';
import {
  openPdfWithPassword,
  readPageMeta,
  renderPdfPage,
  destroyPdf,
  PdfPasswordCancelled,
  type PDFDocumentProxy,
  type PageMeta
} from '../../lib/pdfjs';
import { OcrSession } from '../../lib/ocr';
import { bytesToBlob, downloadBlob, formatBytes, sanitizeBaseName, stripExtension } from '../../lib/format';
import {
  optimizePdf,
  OptimizeAbortedError,
  type OptimizeMode,
  type OptimizePreset,
  type OptimizeResult,
  type OcrScope
} from './engine';

type Source = {
  file: File;
  bytes: Uint8Array;
  pdfjsDoc: PDFDocumentProxy;
  meta: PageMeta[];
  encrypted: boolean;
};

type StoredResult = OptimizeResult & { blob: Blob; url: string; name: string };

type OptimizeDraft = {
  source: Source | null;
  mode: OptimizeMode;
  preset: OptimizePreset;
  rasterScale: number;
  rasterQuality: number;
  imageQuality: number;
  imageMaxDimension: number;
  ocr: boolean;
  ocrScope: OcrScope;
  result: StoredResult | null;
};

let optimizeDraft: OptimizeDraft | null = null;

const SMART_PRESETS: Record<Exclude<OptimizePreset, 'custom'>, { imageQuality: number; imageMaxDimension: number }> = {
  small: { imageQuality: 65, imageMaxDimension: 1280 },
  balanced: { imageQuality: 82, imageMaxDimension: 1800 },
  quality: { imageQuality: 92, imageMaxDimension: 2800 }
};

const RASTER_PRESETS: Record<Exclude<OptimizePreset, 'custom'>, { rasterScale: number; rasterQuality: number }> = {
  small: { rasterScale: 0.7, rasterQuality: 40 },
  balanced: { rasterScale: 1.0, rasterQuality: 60 },
  quality: { rasterScale: 1.5, rasterQuality: 80 }
};

function FirstPagePreview({ doc, label }: { doc: PDFDocumentProxy; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const canvas = ref.current;
    if (!canvas) return;
    setError(false);
    renderPdfPage(doc, 0, 0, 560)
      .then((rendered) => {
        if (cancelled) return;
        canvas.width = rendered.canvas.width;
        canvas.height = rendered.canvas.height;
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.drawImage(rendered.canvas, 0, 0);
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [doc]);
  return (
    <div className="optimize-preview" aria-label={label}>
      {error ? (
        <div className="optimize-preview__error"><Icon name="broken_image" /><span>Preview unavailable</span></div>
      ) : (
        <canvas ref={ref} />
      )}
    </div>
  );
}

export default function OptimizePage() {
  const [source, setSource] = useState<Source | null>(() => optimizeDraft?.source ?? null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [mode, setMode] = useState<OptimizeMode>(() => optimizeDraft?.mode ?? 'smart');
  const [preset, setPreset] = useState<OptimizePreset>(() => optimizeDraft?.preset ?? 'balanced');
  const [rasterScale, setRasterScale] = useState(() => optimizeDraft?.rasterScale ?? 1.0);
  const [rasterQuality, setRasterQuality] = useState(() => optimizeDraft?.rasterQuality ?? 60);
  const [imageQuality, setImageQuality] = useState(() => optimizeDraft?.imageQuality ?? 82);
  const [imageMaxDimension, setImageMaxDimension] = useState(() => optimizeDraft?.imageMaxDimension ?? 1800);
  const [ocr, setOcr] = useState(() => optimizeDraft?.ocr ?? false);
  const [ocrScope, setOcrScope] = useState<OcrScope>(() => optimizeDraft?.ocrScope ?? 'scanned');
  const [progress, setProgress] = useState<{ pct: number; detail: string; canceling: boolean } | null>(null);
  const [result, setResult] = useState<StoredResult | null>(() => optimizeDraft?.result ?? null);
  const [resultOpen, setResultOpen] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abort = useRef(false);
  const ocrSession = useRef<OcrSession | null>(null);
  const resultUrl = useRef<string | null>(optimizeDraft?.result?.url ?? null);
  const showToast = useUiStore((state) => state.showToast);

  const previousSource = useRef<Source | null>(optimizeDraft?.source ?? null);

  useEffect(() => {
    optimizeDraft = {
      source,
      mode,
      preset,
      rasterScale,
      rasterQuality,
      imageQuality,
      imageMaxDimension,
      ocr,
      ocrScope,
      result
    };
  }, [source, mode, preset, rasterScale, rasterQuality, imageQuality, imageMaxDimension, ocr, ocrScope, result]);

  useEffect(() => {
    if (previousSource.current && previousSource.current !== source) {
      void destroyPdf(previousSource.current.pdfjsDoc);
    }
    previousSource.current = source;
  }, [source]);

  useEffect(() => {
    return () => {
      abort.current = true;
      ocrSession.current?.cancel();
    };
  }, []);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!source) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [source]);

  const busy = !!progress;
  const savedPct = result ? Math.round((1 - result.outputSize / Math.max(1, result.originalSize)) * 100) : 0;

  const choosePreset = (next: Exclude<OptimizePreset, 'custom'>) => {
    setPreset(next);
    if (mode === 'smart') {
      const value = SMART_PRESETS[next];
      setImageQuality(value.imageQuality);
      setImageMaxDimension(value.imageMaxDimension);
    } else {
      const value = RASTER_PRESETS[next];
      setRasterScale(value.rasterScale);
      setRasterQuality(value.rasterQuality);
    }
  };

  const chooseMode = (next: OptimizeMode) => {
    setMode(next);
    if (next === 'smart') {
      const value = SMART_PRESETS[preset === 'custom' ? 'balanced' : preset];
      setImageQuality(value.imageQuality);
      setImageMaxDimension(value.imageMaxDimension);
    } else {
      const value = RASTER_PRESETS[preset === 'custom' ? 'balanced' : preset];
      setRasterScale(value.rasterScale);
      setRasterQuality(value.rasterQuality);
    }
  };

  const clearResult = () => {
    setResultOpen(false);
    if (resultUrl.current) {
      URL.revokeObjectURL(resultUrl.current);
      resultUrl.current = null;
    }
    setResult(null);
  };

  const resetAll = async () => {
    abort.current = true;
    ocrSession.current?.cancel();
    if (resultUrl.current) {
      URL.revokeObjectURL(resultUrl.current);
      resultUrl.current = null;
    }
    if (source) await destroyPdf(source.pdfjsDoc);
    setSource(null);
    setResult(null);
    setResultOpen(false);
    setProgress(null);
    setError('');
    setPreset('balanced');
    setMode('smart');
    setRasterScale(1);
    setRasterQuality(60);
    setImageQuality(82);
    setImageMaxDimension(1800);
    setOcr(false);
    setOcrScope('scanned');
  };

  const selectFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Choose a PDF file to optimize.');
      return;
    }
    if (!file.size) {
      setError('This file is empty.');
      return;
    }
    if (file.size > 250 * 1024 * 1024) {
      setError('This PDF is larger than 250 MB. Try trimming it first.');
      return;
    }
    setLoadingFile(true);
    setError('');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const doc = await openPdfWithPassword(bytes, file.name);
      const meta = await readPageMeta(doc);
      clearResult();
      setSource({ file, bytes, pdfjsDoc: doc, meta, encrypted: false });
      setLoadingFile(false);
    } catch (err) {
      setLoadingFile(false);
      if (err instanceof PdfPasswordCancelled) {
        showToast('Skipped the protected PDF.', { timeout: 2800 });
      } else {
        setError(err instanceof Error ? err.message : 'This PDF could not be opened.');
      }
    }
  };

  const startOptimize = async () => {
    if (!source || busy) return;
    abort.current = false;
    setError('');
    clearResult();
    setProgress({ pct: 0, detail: 'Starting…', canceling: false });
    try {
      const output = await optimizePdf({
        bytes: source.bytes,
        pdfjsDoc: source.pdfjsDoc,
        pageMeta: source.meta.map((meta) => ({ width: meta.width, height: meta.height })),
        settings: {
          mode,
          preset,
          rasterScale,
          rasterQuality: rasterQuality / 100,
          imageQuality: imageQuality / 100,
          imageMaxDimension,
          ocr,
          ocrScope
        },
        shouldAbort: () => abort.current,
        onProgress: (fraction, detail) => {
          setProgress((current) => current ? { ...current, pct: Math.min(100, Math.max(0, fraction)), detail } : current);
        },
        onOcrSession: (session) => {
          ocrSession.current = session;
        }
      });
      abort.current = false;
      const blob = bytesToBlob(output.bytes);
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
      const url = URL.createObjectURL(blob);
      resultUrl.current = url;
      const base = sanitizeBaseName(`${stripExtension(source.file.name)} optimized`);
      setResult({ ...output, blob, url, name: base });
      setResultOpen(true);
      setProgress(null);
    } catch (err) {
      setProgress(null);
      if (abort.current || err instanceof OptimizeAbortedError || (err as { code?: string })?.code === 'aborted' || (err as { name?: string })?.name === 'AbortError') {
        showToast('Optimization canceled.', { timeout: 2800 });
      } else {
        setError(err instanceof Error ? err.message : 'The PDF could not be optimized.');
      }
    } finally {
      abort.current = false;
      ocrSession.current = null;
    }
  };

  const requestCancel = () => {
    if (!progress) return;
    abort.current = true;
    ocrSession.current?.cancel();
    setProgress((current) => current ? { ...current, canceling: true, detail: 'Finishing the current page, then stopping…' } : current);
  };

  const download = () => {
    if (!result) return;
    downloadBlob(result.blob, `${sanitizeBaseName(result.name)}.pdf`);
  };

  const downloadOcrText = () => {
    if (!result?.ocrText) return;
    downloadBlob(new Blob([result.ocrText], { type: 'text/plain;charset=utf-8' }), `${sanitizeBaseName(result.name)}-ocr.txt`);
  };

  const dragging = useGlobalFileDrop({
    enabled: !busy && !loadingFile,
    onFiles: (files) => {
      const file = files.find((candidate) => candidate.name.toLowerCase().endsWith('.pdf') || candidate.type === 'application/pdf');
      if (file) void selectFile(file);
      else setError('Choose a PDF file to optimize.');
    }
  });


  return (
    <div className="page optimize-page">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="visually-hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void selectFile(file);
        }}
      />
      <PageHead
        title="Optimize"
        icon="bolt"
        tone="optimize"
        actions={
          source ? (
            <>
              <button
                className="icon-btn"
                type="button"
                aria-label="Choose another PDF"
                title="Choose another PDF"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy || loadingFile}
              >
                <Icon name="swap_horiz" />
              </button>
              <button
                className="icon-btn"
                type="button"
                aria-label="Reset"
                title="Reset"
                onClick={() => void resetAll()}
                disabled={busy || loadingFile}
              >
                <Icon name="restart_alt" />
              </button>
            </>
          ) : null
        }
      />

      {!source ? (
        <section className="tool-empty optimize-empty">
          <DropZone
            tone="optimize"
            accept=".pdf,application/pdf"
            multiple={false}
            title="Add PDF"
            subtitle="Smart · Raster · OCR"
            onFiles={(files) => files[0] && void selectFile(files[0])}
            disabled={loadingFile}
            inputLabel="Choose a PDF to optimize"
          />
        </section>
      ) : (
        <div className="optimize-workspace">
          <section className="optimize-doc card">
            <div className="optimize-doc__head">
              <div>
                <h2 title={source.file.name}>{source.file.name}</h2>
                <p>{source.meta.length} {source.meta.length === 1 ? 'page' : 'pages'} · {formatBytes(source.file.size)}</p>
              </div>
              <span className="icon-badge icon-badge--optimize"><Icon name="picture_as_pdf" /></span>
            </div>
            <div className="optimize-doc__preview">
              {loadingFile ? <div className="optimize-preview skeleton" /> : <FirstPagePreview doc={source.pdfjsDoc} label={`First page of ${source.file.name}`} />}
            </div>
            {result ? (
              <div className={`optimize-result-card ${savedPct >= 0 ? 'is-smaller' : 'is-larger'}`}>
                <div className="optimize-result-card__head">
                  <span className="icon-badge icon-badge--success"><Icon name="check" filled /></span>
                  <div>
                    <strong>{savedPct > 0 ? `${savedPct}% smaller` : 'Done'}</strong>
                    <span>{formatBytes(result.originalSize)} → {formatBytes(result.outputSize)}</span>
                  </div>
                </div>
                <div className="optimize-result-card__actions">
                  <button className="btn btn--optimize" type="button" onClick={download}><Icon name="download" />Download</button>
                </div>
                {result.ocrText ? (
                  <button className="chip" type="button" onClick={downloadOcrText}><Icon name="text_snippet" />OCR text</button>
                ) : null}
              </div>
            ) : null}
          </section>

          <aside className="optimize-settings card">
            <div className="optimize-settings__head">
              <h2>Settings</h2>
            </div>

            <div className="optimize-section optimize-section--first">
              <Segmented
                label="Optimization method"
                value={mode}
                onChange={(value) => chooseMode(value)}
                options={[
                  { value: 'smart', label: 'Smart', icon: 'account_tree' },
                  { value: 'raster', label: 'Raster', icon: 'image' }
                ]}
              />
            </div>

            <div className="optimize-section">
              <p className="opt-label">Preset</p>
              <div className="optimize-presets">
                {(['small', 'balanced', 'quality'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={preset === option ? 'is-active' : ''}
                    onClick={() => choosePreset(option)}
                  >
                    <Icon name={option === 'small' ? 'compress' : option === 'balanced' ? 'balance' : 'high_quality'} />
                    {option === 'small' ? 'Smallest' : option === 'balanced' ? 'Balanced' : 'Quality'}
                  </button>
                ))}
              </div>
            </div>

            <div className="optimize-section">
              <p className="opt-label">Compression</p>
              {mode === 'smart' ? (
                <>
                  <div className="range-row"><label htmlFor="opt-image-quality">Quality</label><span className="value-badge">{imageQuality}%</span></div>
                  <input
                    id="opt-image-quality"
                    type="range"
                    min="40"
                    max="95"
                    step="5"
                    value={imageQuality}
                    onChange={(event) => {
                      setImageQuality(Number(event.target.value));
                      setPreset('custom');
                    }}
                  />
                  <div className="range-row"><label htmlFor="opt-image-size">Max size</label><span className="value-badge">{imageMaxDimension}px</span></div>
                  <input
                    id="opt-image-size"
                    type="range"
                    min="960"
                    max="3200"
                    step="160"
                    value={imageMaxDimension}
                    onChange={(event) => {
                      setImageMaxDimension(Number(event.target.value));
                      setPreset('custom');
                    }}
                  />
                </>
              ) : (
                <>
                  <div className="range-row"><label htmlFor="opt-raster-scale">Scale</label><span className="value-badge">{rasterScale.toFixed(1)}×</span></div>
                  <input
                    id="opt-raster-scale"
                    type="range"
                    min="0.4"
                    max="2"
                    step="0.1"
                    value={rasterScale}
                    onChange={(event) => {
                      setRasterScale(Number(event.target.value));
                      setPreset('custom');
                    }}
                  />
                  <div className="range-row"><label htmlFor="opt-raster-quality">Quality</label><span className="value-badge">{rasterQuality}%</span></div>
                  <input
                    id="opt-raster-quality"
                    type="range"
                    min="10"
                    max="95"
                    step="5"
                    value={rasterQuality}
                    onChange={(event) => {
                      setRasterQuality(Number(event.target.value));
                      setPreset('custom');
                    }}
                  />
                </>
              )}
            </div>

            <div className="optimize-section">
              <SwitchRow
                id="opt-ocr"
                title="OCR"
                checked={ocr}
                onChange={(value) => {
                  setOcr(value);
                  if (value && ocrScope === 'off') setOcrScope('scanned');
                }}
              />
              {ocr ? (
                <div className="optimize-ocr">
                  <Segmented
                    label="OCR scope"
                    value={ocrScope}
                    onChange={(value) => setOcrScope(value)}
                    options={[
                      { value: 'scanned', label: 'Scanned', icon: 'auto_fix_high' },
                      { value: 'all', label: 'All', icon: 'select_all' }
                    ]}
                  />
                </div>
              ) : null}
            </div>

            <div className="optimize-settings__foot">
              <button className="btn btn--optimize btn--block btn--lg" type="button" onClick={() => void startOptimize()} disabled={busy || loadingFile}>
                <Icon name="bolt" />
                {busy ? 'Optimizing…' : 'Optimize'}
              </button>
            </div>
          </aside>
        </div>
      )}

      <Modal open={!!progress} onClose={requestCancel} label="Optimization progress">
        {progress ? (
          <div className="merge-progress optimize-progress">
            <ProgressRing value={progress.pct} label="Optimize progress" />
            <h2>Optimizing</h2>
            <p>{progress.detail}</p>
            <ProgressBar value={progress.pct} label="Optimize progress" className="progress--optimize" />
            <button type="button" className="btn btn--text btn--sm" onClick={requestCancel} disabled={progress.canceling}>
              {progress.canceling ? 'Canceling…' : 'Cancel'}
            </button>
          </div>
        ) : null}
      </Modal>

      <Modal open={resultOpen && !!result} onClose={() => setResultOpen(false)} label="Optimization result">
        {result ? (
          <>
            <button type="button" className="icon-btn merge-result__close" aria-label="Close result" onClick={() => setResultOpen(false)}>
              <Icon name="close" />
            </button>
            <div className="merge-result__hero optimize-result__hero">
              <div className="merge-result__art">
                <span className="merge-result__check"><Icon name="compress" filled /></span>
              </div>
              <h2>{result.ocrPages ? 'Searchable.' : savedPct > 0 ? 'Smaller.' : 'Done.'}</h2>
            </div>
            <div className="modal__body">
              <div className="stats optimize-result__stats">
                <div className="stat"><b>{formatBytes(result.originalSize)}</b><span>before</span></div>
                <div className="stat stat--optimize"><b>{formatBytes(result.outputSize)}</b><span>after</span></div>
                <div className="stat stat--success"><b>{Math.abs(savedPct)}%</b><span>{savedPct >= 0 ? 'saved' : 'larger'}</span></div>
              </div>
              {result.autoRaster ? (
                <p className="banner banner--warning" style={{ marginTop: 12 }}>
                  <Icon name="lock" /> Rasterized
                </p>
              ) : null}
              {result.imagesCompressed ? (
                <p className="banner banner--success" style={{ marginTop: 12 }}>
                  <Icon name="image" /> {result.imagesCompressed} {result.imagesCompressed === 1 ? 'image' : 'images'} optimized
                </p>
              ) : null}
              {result.ocrPages ? (
                <p className="banner banner--success" style={{ marginTop: 12 }}>
                  <Icon name="text_fields" /> OCR · {result.ocrPages} {result.ocrPages === 1 ? 'page' : 'pages'}
                </p>
              ) : null}
              <div className="merge-result__actions optimize-result__actions">
                <button className="btn btn--optimize btn--xl" type="button" onClick={download}><Icon name="download" />Download</button>
                <button className="btn btn--outlined" type="button" onClick={() => setResultOpen(false)}>Back</button>
              </div>
              {result.ocrText ? (
                <button className="btn btn--text" type="button" onClick={downloadOcrText}><Icon name="text_snippet" />OCR text</button>
              ) : null}
            </div>
          </>
        ) : null}
      </Modal>

      <Modal open={!!error} onClose={() => setError('')} label="Optimization error">
        {error ? (
          <>
            <div className="modal__head">
              <div><span className="eyebrow">SOMETHING SNAGGED</span><h2>Could not optimize that PDF</h2></div>
              <span className="modal__icon modal__icon--error" style={{ margin: 0 }}><Icon name="error" /></span>
            </div>
            <div className="modal__body"><p className="modal__copy">{error}</p></div>
            <div className="modal__foot"><button className="btn btn--filled" type="button" onClick={() => setError('')}>Got it</button></div>
          </>
        ) : null}
      </Modal>

      <FileDropOverlay visible={dragging} label="Drop a PDF to optimize" />
    </div>
  );
}
