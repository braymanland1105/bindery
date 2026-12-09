import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, IconButton, Modal, ProgressBar, Segmented, SwitchRow } from '../../components/ui';
import { DropZone, PageHead } from '../../components/inputs';
import { FileDropOverlay, useGlobalFileDrop } from '../../components/useGlobalFileDrop';
import { useUiStore } from '../../app/uiStore';
import { destroyPdf, PdfPasswordCancelled } from '../../lib/pdfjs';
import {
  bytesToBlob,
  clamp,
  downloadBlob,
  formatBytes,
  openBlob,
  plural,
  safeStorageGet,
  safeStorageSet,
  sanitizeBaseName,
  stripExtension
} from '../../lib/format';
import {
  DEFAULT_HALFTONE_STYLE,
  DEFAULT_MARGIN_MM,
  DEFAULT_OVERLAP_MM,
  HALFTONE_ANGLES,
  HALFTONE_CONTRASTS,
  HALFTONE_SHAPES,
  DOT_SPACINGS_MM,
  PAPER_SIZES,
  TARGET_SIZES,
  UNIT_STEP,
  formatLength,
  fromUnit,
  imageDpi,
  planPoster,
  toUnit,
  type FitMode,
  type HalftoneEffect,
  type HalftoneShape,
  type HalftoneStyle,
  type PageOrientation,
  type PaperSlug,
  type TargetSlug,
  type Unit
} from './layout';
import {
  PosterAbortedError,
  generatePosterPdf,
  loadPosterFile,
  renderPosterPreview,
  setPosterPdfPage,
  sourceTarget,
  type PosterPlan,
  type PosterSource
} from './engine';

type TargetChoice = TargetSlug | 'source' | 'custom';

type StoredResult = {
  blob: Blob;
  url: string;
  name: string;
  size: number;
  sheets: number;
  cols: number;
  rows: number;
  orientation: string;
};

type PosterDraft = {
  source: PosterSource | null;
  unit: Unit;
  targetSlug: TargetChoice;
  customW: number;
  customH: number;
  paperSlug: PaperSlug;
  orientation: PageOrientation;
  margin: number;
  overlap: number;
  fit: FitMode;
  dpi: number;
  marks: boolean;
  vector: boolean;
  effect: HalftoneEffect;
  pitch: number;
  style: HalftoneStyle;
  result: StoredResult | null;
};

let posterDraft: PosterDraft | null = null;

const ACCEPT = '.pdf,application/pdf,image/png,image/jpeg,image/webp';

function LengthField({
  id,
  label,
  value,
  unit,
  min,
  max,
  onChange,
  hint
}: {
  id: string;
  label: string;
  value: number;
  unit: Unit;
  min: number;
  max: number;
  onChange: (mm: number) => void;
  hint?: string;
}) {
  const [text, setText] = useState(() => formatLength(value, unit));

  useEffect(() => {
    setText(formatLength(value, unit));
  }, [value, unit]);

  return (
    <label className="field" htmlFor={id}>
      <span className="field__label">
        {label} <em className="poster-unit">{unit}</em>
      </span>
      <input
        id={id}
        className="text-field poster-number"
        type="number"
        inputMode="decimal"
        min={toUnit(min, unit)}
        max={toUnit(max, unit)}
        step={UNIT_STEP[unit]}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          const raw = Number(next);
          if (!Number.isFinite(raw)) return;
          const mm = fromUnit(raw, unit);
          if (mm >= min && mm <= max) onChange(mm);
        }}
        onBlur={() => {
          const raw = Number(text);
          const mm = Number.isFinite(raw) ? clamp(fromUnit(raw, unit), min, max) : value;
          onChange(mm);
          setText(formatLength(mm, unit));
        }}
      />
      {hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

function PosterPreviewCanvas({
  source,
  plan,
  effect,
  style,
  pitch
}: {
  source: PosterSource | null;
  plan: PosterPlan | null;
  effect: HalftoneEffect;
  style: HalftoneStyle;
  pitch: number;
}) {
  const holderRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    setError('');
    const timer = window.setTimeout(() => {
      renderPosterPreview(source, plan, 680, {
        effect,
        style,
        pitch,
        shouldAbort: () => cancelled
      })
        .then((canvas) => {
          if (cancelled) return;
          const holder = holderRef.current;
          if (!holder) return;
          if (!canvas) {
            holder.replaceChildren();
            setBusy(false);
            return;
          }
          holder.replaceChildren(canvas);
          setBusy(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setBusy(false);
          setError(err instanceof Error ? err.message : 'The preview could not be drawn.');
        });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, plan, effect, style, pitch]);

  return (
    <div className="poster-preview" aria-label="Poster tiling preview" aria-busy={busy}>
      <div ref={holderRef} className="poster-preview__canvas" />
      {busy ? (
        <span className="poster-preview__busy" role="status">
          <Icon name="auto_awesome" />Updating preview…
        </span>
      ) : null}
      {error ? (
        <div className="poster-preview__error">
          <Icon name="broken_image" />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}

export default function PosterPage() {
  const [source, setSource] = useState<PosterSource | null>(() => posterDraft?.source ?? null);
  const [unit, setUnit] = useState<Unit>(() => {
    const saved = posterDraft?.unit ?? safeStorageGet('bindery.poster.unit');
    return saved === 'cm' || saved === 'in' ? saved : 'mm';
  });
  const [targetSlug, setTargetSlug] = useState<TargetChoice>(() => posterDraft?.targetSlug ?? 'a1');
  const [customW, setCustomW] = useState(() => posterDraft?.customW ?? 700);
  const [customH, setCustomH] = useState(() => posterDraft?.customH ?? 1000);
  const [paperSlug, setPaperSlug] = useState<PaperSlug>(() => posterDraft?.paperSlug ?? 'a4');
  const [orientation, setOrientation] = useState<PageOrientation>(() => posterDraft?.orientation ?? 'auto');
  const [margin, setMargin] = useState(() => posterDraft?.margin ?? DEFAULT_MARGIN_MM);
  const [overlap, setOverlap] = useState(() => posterDraft?.overlap ?? DEFAULT_OVERLAP_MM);
  const [fit, setFit] = useState<FitMode>(() => posterDraft?.fit ?? 'fit');
  const [dpi, setDpi] = useState(() => posterDraft?.dpi ?? 150);
  const [marks, setMarks] = useState(() => posterDraft?.marks ?? true);
  const [vector, setVector] = useState(() => posterDraft?.vector ?? true);
  const [effect, setEffect] = useState<HalftoneEffect>(() => posterDraft?.effect ?? 'none');
  const [pitch, setPitch] = useState(() => posterDraft?.pitch ?? 8);
  const [style, setStyle] = useState<HalftoneStyle>(() => posterDraft?.style ?? DEFAULT_HALFTONE_STYLE);
  const [result, setResult] = useState<StoredResult | null>(() => posterDraft?.result ?? null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState<{ pct: number; detail: string } | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const buildToken = useRef(0);
  const sourceRef = useRef<PosterSource | null>(source);
  const showToast = useUiStore((state) => state.showToast);

  sourceRef.current = source;

  const target = useMemo(() => {
    if (targetSlug === 'source') {
      const same = sourceTarget(source);
      if (same) return same;
    }
    if (targetSlug === 'custom') {
      return { w: customW, h: customH, name: 'Custom poster size' };
    }
    const preset = TARGET_SIZES[targetSlug as TargetSlug] ?? TARGET_SIZES.a1;
    return { w: preset.w, h: preset.h, name: preset.name };
  }, [targetSlug, source, customW, customH]);

  const plan = useMemo(() => {
    const paper = PAPER_SIZES[paperSlug] ?? PAPER_SIZES.a4;
    const sourceW = source?.kind === 'image' ? source.width : source?.widthPt ?? 1;
    const sourceH = source?.kind === 'image' ? source.height : source?.heightPt ?? 1;
    return planPoster({
      targetW: target.w,
      targetH: target.h,
      paperW: paper.w,
      paperH: paper.h,
      margin,
      overlap,
      fitMode: fit,
      orientation,
      sourceW,
      sourceH
    });
  }, [source, target.w, target.h, paperSlug, margin, overlap, fit, orientation]);

  const settingsSignature = useMemo(
    () =>
      JSON.stringify([
        source?.id ?? null,
        source?.kind === 'pdf' ? source.pageNumber : null,
        targetSlug,
        customW,
        customH,
        paperSlug,
        orientation,
        margin,
        overlap,
        fit,
        dpi,
        marks,
        vector,
        effect,
        pitch,
        style.shape,
        style.angle,
        style.contrast,
        style.invert
      ]),
    [
      source,
      targetSlug,
      customW,
      customH,
      paperSlug,
      orientation,
      margin,
      overlap,
      fit,
      dpi,
      marks,
      vector,
      effect,
      pitch,
      style
    ]
  );
  const signatureRef = useRef(settingsSignature);
  const lastSignatureRef = useRef(settingsSignature);

  useEffect(() => {
    signatureRef.current = settingsSignature;
    if (lastSignatureRef.current === settingsSignature) return;
    lastSignatureRef.current = settingsSignature;
    setResult((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }, [settingsSignature]);

  useEffect(() => {
    posterDraft = {
      source,
      unit,
      targetSlug,
      customW,
      customH,
      paperSlug,
      orientation,
      margin,
      overlap,
      fit,
      dpi,
      marks,
      vector,
      effect,
      pitch,
      style,
      result
    };
  }, [
    source,
    unit,
    targetSlug,
    customW,
    customH,
    paperSlug,
    orientation,
    margin,
    overlap,
    fit,
    dpi,
    marks,
    vector,
    effect,
    pitch,
    style,
    result
  ]);

  useEffect(() => {
    safeStorageSet('bindery.poster.unit', unit);
  }, [unit]);

  useEffect(() => {
    return () => {
      buildToken.current += 1;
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

  const chooseFile = useCallback(
    async (file: File) => {
      if (loadingFile || building) return;
      const isAccepted =
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|pdf)$/i.test(file.name) ||
        file.type === 'application/pdf';
      if (!isAccepted) {
        setError({ title: 'That file cannot be tiled', message: 'Choose a PDF, PNG, JPG, or WebP file.' });
        return;
      }
      setLoadingFile(true);
      setLoadingPage(false);
      try {
        const next = await loadPosterFile(file);
        const previous = sourceRef.current;
        setSource(next);
        if (next.kind === 'image' && targetSlug === 'source') setTargetSlug('a1');
        if (previous?.kind === 'pdf') void destroyPdf(previous.pdfjsDoc);
        showToast(`Ready to tile ${file.name}.`);
      } catch (err) {
        if (err instanceof PdfPasswordCancelled) {
          showToast('Skipped the protected PDF.', { timeout: 2800 });
        } else {
          setError({
            title: 'That file could not be opened',
            message: err instanceof Error ? err.message : 'Please try another file.'
          });
        }
      } finally {
        setLoadingFile(false);
      }
    },
    [building, loadingFile, showToast, targetSlug]
  );

  const changePage = async (delta: number) => {
    if (!source || source.kind !== 'pdf' || loadingPage || building) return;
    const next = clamp(source.pageNumber + delta, 1, source.pageCount);
    if (next === source.pageNumber) return;
    setLoadingPage(true);
    try {
      setSource(await setPosterPdfPage(source, next));
    } catch (err) {
      setError({
        title: 'That page could not be read',
        message: err instanceof Error ? err.message : 'Try another page.'
      });
    } finally {
      setLoadingPage(false);
    }
  };

  const resetAll = async () => {
    buildToken.current += 1;
    const previous = source;
    setBuilding(false);
    setBuildProgress(null);
    setResult((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
    setSource(null);
    setTargetSlug('a1');
    setCustomW(700);
    setCustomH(1000);
    setPaperSlug('a4');
    setOrientation('auto');
    setMargin(DEFAULT_MARGIN_MM);
    setOverlap(DEFAULT_OVERLAP_MM);
    setFit('fit');
    setDpi(150);
    setMarks(true);
    setVector(true);
    setEffect('none');
    setPitch(8);
    setStyle(DEFAULT_HALFTONE_STYLE);
    setError(null);
    if (previous?.kind === 'pdf') void destroyPdf(previous.pdfjsDoc);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const startBuild = async () => {
    if (!source || !plan || building) return;
    if (plan.sheets > 120) {
      setError({
        title: 'That is a lot of paper',
        message: `This plan needs ${plan.sheets} sheets. Reduce the poster size or choose larger printer paper.`
      });
      return;
    }
    const token = ++buildToken.current;
    const startedSignature = signatureRef.current;
    setBuilding(true);
    setBuildProgress({ pct: 0, detail: 'Preparing the poster…' });
    try {
      const output = await generatePosterPdf({
        source,
        plan,
        paperSlug,
        dpi,
        marks,
        effect,
        style,
        pitch,
        vector,
        shouldAbort: () => token !== buildToken.current,
        onProgress: (fraction, detail) => {
          if (token === buildToken.current) setBuildProgress({ pct: fraction * 100, detail });
        }
      });
      if (token !== buildToken.current || signatureRef.current !== startedSignature) return;
      const blob = bytesToBlob(output.bytes);
      const base = sanitizeBaseName(`${stripExtension(source.name)} poster`);
      const name = `${base}-${output.cols}x${output.rows}-${output.orientation}.pdf`;
      const url = URL.createObjectURL(blob);
      setResult((current) => {
        if (current) URL.revokeObjectURL(current.url);
        return {
          blob,
          url,
          name,
          size: blob.size,
          sheets: output.sheets,
          cols: output.cols,
          rows: output.rows,
          orientation: output.orientation
        };
      });
      showToast(`Poster ready — ${output.sheets} ${plural(output.sheets, 'sheet')}.`);
    } catch (err) {
      if (token !== buildToken.current) return;
      if (err instanceof PosterAbortedError || (err as { code?: string })?.code === 'aborted') return;
      setError({
        title: 'The poster could not be built',
        message: err instanceof Error ? err.message : 'Please try again with different settings.'
      });
    } finally {
      if (token === buildToken.current) {
        setBuilding(false);
        setBuildProgress(null);
      }
    }
  };

  const cancelBuild = () => {
    buildToken.current += 1;
    setBuilding(false);
    setBuildProgress(null);
    showToast('Poster build cancelled. Change a setting to try again.', { timeout: 3200 });
  };

  const download = () => {
    if (!result) return;
    downloadBlob(result.blob, result.name);
  };

  const print = () => {
    if (!result) return;
    openBlob(result.blob);
    showToast(
      `Print ${result.orientation} pages at 100% — turn off “fit to page”.${
        marks ? ' Check the 50 mm ruler on the first sheet.' : ''
      }`,
      { timeout: 9000 }
    );
  };

  const dropFiles = (files: File[]) => {
    const file = files.find(
      (candidate) =>
        candidate.type.startsWith('image/') ||
        candidate.type === 'application/pdf' ||
        /\.(png|jpe?g|webp|pdf)$/i.test(candidate.name)
    );
    if (file) void chooseFile(file);
    else setError({ title: 'That file cannot be tiled', message: 'Choose a PDF, PNG, JPG, or WebP file.' });
  };

  const dragging = useGlobalFileDrop({
    enabled: !loadingFile && !building,
    onFiles: dropFiles
  });

  const customVisible = targetSlug === 'custom';
  const sameAsSource = source?.kind === 'pdf' ? sourceTarget(source) : null;
  const approxDpi = source?.kind === 'image' ? imageDpi(source, plan) : null;
  const tooMany = !!plan && plan.sheets > 120;
  const canVector = source?.kind === 'pdf' && !source.rotated && effect === 'none';
  const pdfSource = source?.kind === 'pdf' ? source : null;

  return (
    <div className="page poster-page">
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT}
        className="visually-hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void chooseFile(file);
        }}
      />

      <PageHead
        title="Poster"
        icon="wallpaper"
        tone="poster"
        actions={
          source ? (
            <>
              <button
                className="icon-btn"
                type="button"
                aria-label="Choose another file"
                title="Choose another file"
                onClick={() => fileInputRef.current?.click()}
                disabled={loadingFile || building}
              >
                <Icon name="swap_horiz" />
              </button>
              <button
                className="icon-btn"
                type="button"
                aria-label="Reset poster"
                title="Reset poster"
                onClick={() => void resetAll()}
                disabled={loadingFile || building}
              >
                <Icon name="restart_alt" />
              </button>
            </>
          ) : null
        }
      />

      {!source ? (
        <section className="tool-empty poster-empty">
          <div className="poster-empty__copy">
            <span className="eyebrow eyebrow--poster">Any size</span>
            <h2>Big poster.<br />Normal printer.</h2>
            <p>
              Turn one image or PDF page into a grid of true-scale sheets. Add overlap, cut marks,
              and alignment guides, then tape the tiles into one big print.
            </p>
            <div className="poster-empty__chips">
              <span className="chip chip--poster"><Icon name="crop_free" />Tiles to A0 and beyond</span>
              <span className="chip chip--poster"><Icon name="straighten" />True scale</span>
              <span className="chip chip--poster"><Icon name="lock" />On-device</span>
            </div>
          </div>
          <DropZone
            tone="poster"
            accept={ACCEPT}
            multiple={false}
            title="Add a poster file"
            subtitle="PDF · PNG · JPG · WebP"
            onFiles={dropFiles}
            disabled={loadingFile}
            inputLabel="Choose a PDF or image to print as a poster"
          />
          <div className="poster-empty__steps">
            <div><span>1</span><b>Choose a size</b><em>Pick a preset or enter your own.</em></div>
            <div><span>2</span><b>Print at 100%</b><em>Use “Actual size”, not “Fit”.</em></div>
            <div><span>3</span><b>Trim and join</b><em>Align the overlaps and tape.</em></div>
          </div>
        </section>
      ) : (
        <div className="poster-workspace">
          <aside className="poster-sidebar">
            <section className="card poster-source" aria-label="Poster source">
              <div className="poster-source__head">
                <span className={`icon-badge icon-badge--poster`}>
                  <Icon name={source.kind === 'pdf' ? 'picture_as_pdf' : 'image'} />
                </span>
                <div className="poster-source__copy">
                  <strong title={source.name}>{source.name}</strong>
                  <span>
                    {source.kind === 'pdf'
                      ? `PDF page ${source.pageNumber} of ${source.pageCount} · ${formatLength(source.widthMm, unit)} × ${formatLength(source.heightMm, unit)} ${unit}`
                      : `${source.width} × ${source.height} px${approxDpi ? ` · ≈ ${approxDpi} DPI at this size` : ''}`}
                  </span>
                </div>
                <IconButton
                  icon="swap_horiz"
                  label="Choose another file"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={loadingFile || building}
                />
              </div>

              {pdfSource && pdfSource.pageCount > 1 ? (
                <div className="poster-page-picker">
                  <IconButton
                    icon="chevron_left"
                    label="Previous PDF page"
                    onClick={() => void changePage(-1)}
                    disabled={pdfSource.pageNumber <= 1 || loadingPage || building}
                  />
                  <div>
                    <span>Source page</span>
                    <b>{pdfSource.pageNumber} / {pdfSource.pageCount}</b>
                  </div>
                  <IconButton
                    icon="chevron_right"
                    label="Next PDF page"
                    onClick={() => void changePage(1)}
                    disabled={pdfSource.pageNumber >= pdfSource.pageCount || loadingPage || building}
                  />
                </div>
              ) : null}

              <div className="poster-source__meta">
                <span className="chip">{formatBytes(source.size)}</span>
                {source.kind === 'pdf' && source.rotated ? (
                  <span className="chip chip--poster">Rotated · tiles as image</span>
                ) : null}
                {source.kind === 'pdf' && !source.rotated ? (
                  <span className="chip chip--poster">
                    {vector && effect === 'none' ? 'Vector output' : 'Image output'}
                  </span>
                ) : null}
              </div>
              {approxDpi != null && approxDpi < 100 ? (
                <p className="poster-dpi-warning">
                  <Icon name="warning" />
                  About {approxDpi} DPI at this poster size — the print may look soft. Choose a smaller poster or a larger image.
                </p>
              ) : null}
            </section>

            <section className="card poster-settings" aria-labelledby="poster-settings-heading">
              <div className="poster-settings__head">
                <h2 id="poster-settings-heading">Poster setup</h2>
                <Segmented
                  label="Measurement unit"
                  value={unit}
                  onChange={(value) => setUnit(value)}
                  options={[
                    { value: 'mm', label: 'mm' },
                    { value: 'cm', label: 'cm' },
                    { value: 'in', label: 'in' }
                  ]}
                />
              </div>

              <div className="poster-section">
                <p className="opt-label">Poster size</p>
                <label className="field" htmlFor="poster-target">
                  <span className="visually-hidden">Poster size</span>
                  <select
                    id="poster-target"
                    className="poster-select"
                    value={targetSlug}
                    onChange={(event) => setTargetSlug(event.target.value as TargetChoice)}
                  >
                    {sameAsSource ? <option value="source">{sameAsSource.name}</option> : null}
                    {(Object.values(TARGET_SIZES) as Array<(typeof TARGET_SIZES)[TargetSlug]>).map((preset) => (
                      <option key={preset.slug} value={preset.slug}>{preset.name}</option>
                    ))}
                    <option value="custom">Custom size…</option>
                  </select>
                </label>
                {customVisible ? (
                  <div className="poster-field-row">
                    <LengthField
                      id="poster-custom-w"
                      label="Width"
                      value={customW}
                      unit={unit}
                      min={20}
                      max={5000}
                      onChange={setCustomW}
                    />
                    <LengthField
                      id="poster-custom-h"
                      label="Height"
                      value={customH}
                      unit={unit}
                      min={20}
                      max={5000}
                      onChange={setCustomH}
                    />
                  </div>
                ) : null}
              </div>

              <div className="poster-section">
                <p className="opt-label">Printer paper</p>
                <label className="field" htmlFor="poster-paper">
                  <span className="visually-hidden">Printer paper</span>
                  <select
                    id="poster-paper"
                    className="poster-select"
                    value={paperSlug}
                    onChange={(event) => setPaperSlug(event.target.value as PaperSlug)}
                  >
                    {Object.values(PAPER_SIZES).map((preset) => (
                      <option key={preset.slug} value={preset.slug}>{preset.name}</option>
                    ))}
                  </select>
                </label>
                <p className="opt-label">Page orientation</p>
                <Segmented
                  label="Page orientation"
                  value={orientation}
                  onChange={(value) => setOrientation(value)}
                  options={[
                    { value: 'auto', label: 'Auto', icon: 'auto_awesome' },
                    { value: 'portrait', label: 'Portrait', icon: 'crop_portrait' },
                    { value: 'landscape', label: 'Landscape', icon: 'crop_16_9' }
                  ]}
                />
                <p className="poster-help">
                  {orientation === 'auto'
                    ? 'Auto picks the orientation that prints the fewest sheets; blank pages are skipped.'
                    : `${orientation === 'landscape' ? 'Landscape' : 'Portrait'} pages are forced — blank pages outside the artwork are still skipped.`}
                </p>
              </div>

              <div className="poster-section">
                <p className="opt-label">Fit and margins</p>
                <Segmented
                  label="Artwork placement"
                  value={fit}
                  onChange={(value) => setFit(value)}
                  options={[
                    { value: 'fit', label: 'Fit', icon: 'fit_screen' },
                    { value: 'fill', label: 'Fill', icon: 'crop' }
                  ]}
                />
                <div className="poster-field-row">
                  <LengthField
                    id="poster-margin"
                    label="Printer margin"
                    value={margin}
                    unit={unit}
                    min={0}
                    max={20}
                    onChange={setMargin}
                  />
                  <LengthField
                    id="poster-overlap"
                    label="Overlap"
                    value={overlap}
                    unit={unit}
                    min={0}
                    max={40}
                    onChange={setOverlap}
                  />
                </div>
                <p className="poster-help">
                  Every join repeats the overlap so trimming errors do not open a white gap.
                </p>
              </div>

              <div className="poster-section">
                <p className="opt-label">Quality</p>
                <label className="field" htmlFor="poster-dpi">
                  <span className="field__label">Output DPI</span>
                  <select
                    id="poster-dpi"
                    className="poster-select"
                    value={dpi}
                    onChange={(event) => setDpi(Number(event.target.value))}
                  >
                    <option value={96}>96 — draft</option>
                    <option value={150}>150 — poster standard</option>
                    <option value={300}>300 — close viewing</option>
                  </select>
                </label>
                {pdfSource ? (
                  canVector ? (
                    <SwitchRow
                      id="poster-vector"
                      title="Keep PDF vector"
                      description="Sharp at any size; DPI is not used."
                      checked={vector}
                      onChange={setVector}
                    />
                  ) : (
                    <p className="poster-help">
                      {effect !== 'none'
                        ? 'Halftone effects are built from a rendered image.'
                        : 'This page is rotated or uses a custom unit, so it tiles as an image at the output DPI.'}
                    </p>
                  )
                ) : null}
              </div>

              <div className="poster-section">
                <p className="opt-label">Finishing</p>
                <SwitchRow
                  id="poster-marks"
                  title="Cut marks & guides"
                  description="Corner ticks, dashed joints, and a 50 mm scale check."
                  checked={marks}
                  onChange={setMarks}
                />
                <label className="field poster-effect-field" htmlFor="poster-effect">
                  <span className="field__label">Effect</span>
                  <select
                    id="poster-effect"
                    className="poster-select"
                    value={effect}
                    onChange={(event) => setEffect(event.target.value as HalftoneEffect)}
                  >
                    <option value="none">None — the picture as it is</option>
                    <option value="black">Halftone dots, black</option>
                    <option value="colour">Halftone dots, colour</option>
                  </select>
                </label>
                {effect !== 'none' ? (
                  <div className="poster-halftone">
                    <div className="poster-field-row">
                      <label className="field" htmlFor="poster-pitch">
                        <span className="field__label">Dot spacing <em className="poster-unit">{unit}</em></span>
                        <select
                          id="poster-pitch"
                          className="poster-select"
                          value={pitch}
                          onChange={(event) => setPitch(Number(event.target.value))}
                        >
                          {DOT_SPACINGS_MM.map((mm) => (
                            <option key={mm} value={mm}>{formatLength(mm, unit)} {unit}</option>
                          ))}
                        </select>
                      </label>
                      <label className="field" htmlFor="poster-shape">
                        <span className="field__label">Shape</span>
                        <select
                          id="poster-shape"
                          className="poster-select"
                          value={style.shape}
                          onChange={(event) => setStyle({ ...style, shape: event.target.value as HalftoneShape })}
                        >
                          {HALFTONE_SHAPES.map((shape) => (
                            <option key={shape} value={shape}>
                              {shape === 'circle' ? 'Dots' : shape === 'square' ? 'Squares' : 'Lines'}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="poster-field-row">
                      <label className="field" htmlFor="poster-angle">
                        <span className="field__label">Screen angle</span>
                        <select
                          id="poster-angle"
                          className="poster-select"
                          value={style.angle}
                          onChange={(event) => setStyle({ ...style, angle: Number(event.target.value) })}
                        >
                          {HALFTONE_ANGLES.map((angle) => (
                            <option key={angle} value={angle}>{angle}°</option>
                          ))}
                        </select>
                      </label>
                      <label className="field" htmlFor="poster-contrast">
                        <span className="field__label">Contrast</span>
                        <select
                          id="poster-contrast"
                          className="poster-select"
                          value={style.contrast}
                          onChange={(event) => setStyle({ ...style, contrast: Number(event.target.value) })}
                        >
                          {HALFTONE_CONTRASTS.map((value) => (
                            <option key={value} value={value}>
                              {value === 1 ? 'As the picture' : value === 1.5 ? 'Stronger' : 'Strongest'}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <SwitchRow
                      id="poster-invert"
                      title="Invert"
                      description="Print a negative of the image."
                      checked={style.invert}
                      onChange={(value) => setStyle({ ...style, invert: value })}
                    />
                  </div>
                ) : null}
              </div>
            </section>
          </aside>

          <section className="card poster-preview-card" aria-labelledby="poster-preview-heading">
            <div className="poster-preview-head">
              <div>
                <span className="merge-kicker">Live tiling</span>
                <h2 id="poster-preview-heading">Poster preview</h2>
                <p>
                  {plan
                    ? `${plan.usedCols} × ${plan.usedRows} used grid · ${plan.sheets} ${plural(plan.sheets, 'sheet')} · ${plan.orientation} pages${
                        plan.fullSheets > plan.sheets
                          ? ` · ${plan.fullSheets - plan.sheets} blank ${plural(plan.fullSheets - plan.sheets, 'page')} skipped`
                          : ''
                      }`
                    : 'Adjust the margin and overlap so the paper has printable area.'}
                </p>
              </div>
              <div className="poster-preview-actions">
                {result ? (
                  <>
                    <button className="btn btn--outlined" type="button" onClick={print}>
                      <Icon name="print" />Print
                    </button>
                    <button className="btn btn--poster" type="button" onClick={download}>
                      <Icon name="download" />Download
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            <div className="poster-canvas-shell">
              <PosterPreviewCanvas
                source={source}
                plan={plan}
                effect={effect}
                style={style}
                pitch={pitch}
              />
              <span className="poster-canvas-badge">
                <Icon name="crop_free" />
                {plan ? `${plan.usedCols} × ${plan.usedRows}` : '—'}
              </span>
            </div>

            <div className="poster-facts" aria-label="Poster summary">
              <div>
                <b>{plan ? plan.sheets : '—'}</b>
                <span>{plan && plan.sheets === 1 ? 'sheet' : 'sheets'}</span>
              </div>
              <div>
                <b>{plan ? `${plan.usedCols} × ${plan.usedRows}` : '—'}</b>
                <span>used grid</span>
              </div>
              <div>
                <b>{plan ? `${formatLength(plan.tileW, unit)} × ${formatLength(plan.tileH, unit)}` : '—'}</b>
                <span>each page · {unit}</span>
              </div>
              <div>
                <b>{plan ? `${formatLength(plan.usedW, unit)} × ${formatLength(plan.usedH, unit)}` : '—'}</b>
                <span>printed block · {unit}</span>
              </div>
            </div>

            <div className="poster-print-note">
              <Icon name="straighten" />
              <div>
                <b>Print at 100% — never “Fit to page”.</b>
                <span>
                  {plan
                    ? `Use ${plan.orientation} ${PAPER_SIZES[paperSlug]?.short ?? 'paper'} and ${
                        marks ? 'check the 50 mm ruler on the first sheet.' : 'measure the first sheet to confirm 100% scale.'
                      }`
                    : 'Check the paper, margin, and overlap values.'}
                </span>
              </div>
            </div>

            {building ? (
              <div className="poster-build-bar" role="status" aria-live="polite">
                <div className="poster-build-bar__copy">
                  <Icon name="auto_awesome" />
                  <span>{buildProgress?.detail ?? 'Building…'}</span>
                  <b>{Math.round(buildProgress?.pct ?? 0)}%</b>
                </div>
                <ProgressBar value={buildProgress?.pct ?? 0} label="Poster build progress" className="progress--poster" />
                <button type="button" className="btn btn--text btn--sm" onClick={cancelBuild}>Stop</button>
              </div>
            ) : null}

            {result ? (
              <div className="poster-result">
                <span className="icon-badge icon-badge--success"><Icon name="check" filled /></span>
                <div>
                  <b>Poster ready</b>
                  <span>
                    {result.sheets} {plural(result.sheets, 'sheet')} · {result.cols} × {result.rows} grid · {formatBytes(result.size)}
                  </span>
                </div>
                <button className="btn btn--text btn--sm" type="button" onClick={download}>
                  <Icon name="download" />Save PDF
                </button>
              </div>
            ) : null}

            <div className="poster-generate-row">
              <button
                className="btn btn--poster btn--lg"
                type="button"
                onClick={() => void startBuild()}
                disabled={!source || !plan || building || tooMany}
              >
                <Icon name="wallpaper" />
                {building ? 'Building poster…' : result ? 'Rebuild poster PDF' : 'Generate poster PDF'}
              </button>
              <span className="poster-generate-note">
                {tooMany
                  ? `That plan needs ${plan?.sheets} sheets. Choose a smaller poster or larger paper.`
                  : plan
                    ? `${plan.sheets} ${plural(plan.sheets, 'page')} · ${plan.orientation} · true scale`
                    : 'Reduce the margin or overlap to fit the paper.'}
              </span>
            </div>

            <details className="poster-guide">
              <summary><Icon name="help" />Assembly guide</summary>
              <ol>
                <li><strong>Print at 100%.</strong> Print the first sheet alone and measure the ruler — 50 mm, or 2 in on Letter and Tabloid. If it is short, the page was scaled.</li>
                <li><strong>Trim at the ticks.</strong> On every tile except the left column, trim the left margin at the corner ticks. Do the same for the top margin of every row except the first.</li>
                <li><strong>Align on the dashed line.</strong> Lay each trimmed edge onto its neighbour so it sits on the printed dashed guide. The overlap strip lines up seamlessly.</li>
                <li><strong>Tape from the back.</strong> Hold each joint with small tape tabs, check the front, then tape the full joint on the back.</li>
              </ol>
            </details>
          </section>
        </div>
      )}

      <Modal open={!!error} onClose={() => setError(null)} label="Poster error">
        {error ? (
          <>
            <div className="modal__head">
              <div><span className="eyebrow">SOMETHING SNAGGED</span><h2>{error.title}</h2></div>
              <span className="modal__icon modal__icon--error" style={{ margin: 0 }}><Icon name="error" /></span>
            </div>
            <div className="modal__body"><p className="modal__copy">{error.message}</p></div>
            <div className="modal__foot"><button className="btn btn--filled" type="button" onClick={() => setError(null)}>Got it</button></div>
          </>
        ) : null}
      </Modal>

      <FileDropOverlay visible={dragging} label="Drop a PDF or image to tile" />
    </div>
  );
}
