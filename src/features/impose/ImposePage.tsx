import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Icon,
  IconButton,
  Modal,
  ProgressBar,
  Segmented,
  SwitchRow
} from '../../components/ui';
import { DropZone, PageHead } from '../../components/inputs';
import { FileDropOverlay, useGlobalFileDrop } from '../../components/useGlobalFileDrop';
import { askConfirm, useUiStore } from '../../app/uiStore';
import {
  buildImposedPdf,
  computeMapping,
  makeDemoPdf,
  prepareImposeFile,
  savedPercent,
  type Flip,
  type ImposeOutput,
  type ImposeSettings,
  type ImposeSource,
  type Paper
} from './engine';
import {
  openPdfJs,
  renderPdfPage,
  destroyPdf,
  type PDFDocumentProxy
} from '../../lib/pdfjs';
import { PdfPasswordCancelled } from '../../lib/pdfjs';
import {
  bytesToBlob,
  clamp,
  downloadBlob,
  formatBytes,
  openBlob,
  plural,
  safeStorageGet,
  safeStorageSet,
  sanitizeBaseName
} from '../../lib/format';

const COLORS = ['#4c46b8', '#006a67', '#8a5100', '#53779f', '#7b7595', '#5e8b6a'];

type Task = { title: string; detail: string; pct: number } | null;

type ImposeDraft = {
  sources: ImposeSource[];
  paper: Paper;
  flip: Flip;
  guides: boolean;
  numbers: boolean;
};

let imposeDraft: ImposeDraft | null = null;

function ImposeSourceRow({
  source,
  index,
  onRemove,
  disabled
}: {
  source: ImposeSource;
  index: number;
  onRemove: () => void;
  disabled: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: source.id });
  return (
    <article
      ref={setNodeRef}
      className={`impose-source ${isDragging ? 'is-dragging' : ''}`.trim()}
      style={{ transform: CSS.Transform.toString(transform), transition, ['--file-color' as string]: source.color }}
    >
      <button type="button" className="impose-source__grip" aria-label={`Drag ${source.name} to reorder`} {...attributes} {...listeners} disabled={disabled}>
        <Icon name="drag_indicator" />
      </button>
      <span className="impose-source__number">{String(index + 1).padStart(2, '0')}</span>
      <span className="impose-source__icon"><Icon name="picture_as_pdf" /></span>
      <span className="impose-source__copy">
        <strong title={source.name}>{source.name}</strong>
        <span>{source.meta.length} {plural(source.meta.length, 'page')} · {formatBytes(source.size)}</span>
      </span>
      <button type="button" className="impose-source__remove" aria-label={`Remove ${source.name}`} onClick={onRemove} disabled={disabled}>
        <Icon name="close" />
      </button>
    </article>
  );
}

function SheetSide({
  doc,
  pageNumber,
  label,
  mapping,
  showNumbers
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  label: string;
  mapping: Array<number | null>;
  showNumbers: boolean;
}) {
  const holderRef = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    setUrl('');
    setError(false);
  }, [doc, pageNumber]);

  useEffect(() => {
    const node = holderRef.current;
    if (!node || !('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setVisible(true);
        }
      },
      { rootMargin: '650px 0px', threshold: 0.01 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || url) return;
    let cancelled = false;
    renderPdfPage(doc, pageNumber - 1, 0, 1100, { maxScale: 3 })
      .then((rendered) => {
        if (cancelled) return;
        const data = rendered.canvas.toDataURL('image/jpeg', 0.85);
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
        setUrl(data);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber, url, visible]);

  return (
    <div className="impose-side" ref={holderRef}>
      <div className="impose-side__label">
        <span>{label}</span>
        {showNumbers ? (
          <span className="impose-side__map">
            {mapping.map((page, index) => (
              <span key={index}>{page == null ? 'blank' : `p.${page + 1}`}</span>
            ))}
          </span>
        ) : null}
      </div>
      <div className="impose-side__sheet">
        {error ? (
          <div className="impose-side__error"><Icon name="broken_image" /><span>Preview unavailable</span></div>
        ) : url ? (
          <img src={url} alt={`${label} side of the booklet sheet`} loading="lazy" />
        ) : (
          <div className="impose-side__skeleton skeleton" />
        )}
      </div>
    </div>
  );
}

export default function ImposePage() {
  const [sources, setSources] = useState<ImposeSource[]>(() => imposeDraft?.sources ?? []);
  const [paper, setPaper] = useState<Paper>(() => imposeDraft?.paper ?? (safeStorageGet('bindery.impose.paper') === 'Letter' ? 'Letter' : 'A4'));
  const [flip, setFlip] = useState<Flip>(() => imposeDraft?.flip ?? (safeStorageGet('bindery.impose.flip') === 'long' ? 'long' : 'short'));
  const [guides, setGuides] = useState(() => imposeDraft?.guides ?? safeStorageGet('bindery.impose.guides') !== '0');
  const [numbers, setNumbers] = useState(() => imposeDraft?.numbers ?? safeStorageGet('bindery.impose.numbers') !== '0');
  const [importing, setImporting] = useState(false);
  const [task, setTask] = useState<Task>(null);
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState<{ pct: number; detail: string } | null>(null);
  const [output, setOutput] = useState<ImposeOutput | null>(null);
  const [previewDoc, setPreviewDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const colorCursor = useRef(0);
  const buildToken = useRef(0);
  const buildTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const buildRef = useRef<() => Promise<void>>(async () => undefined);
  const previewDocRef = useRef<PDFDocumentProxy | null>(null);
  const sourcesRef = useRef<ImposeSource[]>([]);
  const showToast = useUiStore((state) => state.showToast);

  sourcesRef.current = sources;

  const totalPages = useMemo(() => sources.reduce((sum, source) => sum + source.meta.length, 0), [sources]);
  const sheetInfo = useMemo(() => computeMapping(totalPages, flip), [totalPages, flip]);
  const saved = totalPages ? savedPercent(totalPages) : 50;
  const padCount = Math.max(0, sheetInfo.padded - totalPages);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    imposeDraft = { sources, paper, flip, guides, numbers };
  }, [sources, paper, flip, guides, numbers]);

  useEffect(() => {
    safeStorageSet('bindery.impose.paper', paper);
    safeStorageSet('bindery.impose.flip', flip);
    safeStorageSet('bindery.impose.guides', guides ? '1' : '0');
    safeStorageSet('bindery.impose.numbers', numbers ? '1' : '0');
  }, [paper, flip, guides, numbers]);

  useEffect(() => {
    return () => {
      buildToken.current += 1;
      if (buildTimer.current) clearTimeout(buildTimer.current);
      void destroyPdf(previewDocRef.current);
    };
  }, []);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!sources.length) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [sources.length]);

  const clearPreview = async () => {
    const doc = previewDocRef.current;
    previewDocRef.current = null;
    setPreviewDoc(null);
    setOutput(null);
    if (doc) await destroyPdf(doc);
  };

  const build = useCallback(async () => {
    const currentSources = sourcesRef.current;
    const token = ++buildToken.current;
    if (!currentSources.length) {
      await clearPreview();
      setBuilding(false);
      return;
    }
    setBuilding(true);
    setBuildProgress({ pct: 0, detail: 'Reading your PDFs…' });
    try {
      const settings: ImposeSettings = { paper, flip, guides, numbers };
      const result = await buildImposedPdf({
        sources: currentSources,
        settings,
        shouldAbort: () => token !== buildToken.current,
        onProgress: (fraction, detail) => {
          if (token === buildToken.current) setBuildProgress({ pct: fraction, detail });
        }
      });
      if (token !== buildToken.current) return;
      const pdf = await openPdfJs(result.bytes);
      if (token !== buildToken.current) {
        await destroyPdf(pdf);
        return;
      }
      const previous = previewDocRef.current;
      previewDocRef.current = pdf;
      setPreviewDoc(pdf);
      setOutput(result);
      if (previous) await destroyPdf(previous);
    } catch (err) {
      if (token !== buildToken.current) return;
      if ((err as { code?: string })?.code === 'aborted') return;
      setError({
        title: 'The booklet could not be built',
        message: err instanceof Error ? err.message : 'Please try again with different files.'
      });
    } finally {
      if (token === buildToken.current) {
        setBuilding(false);
        setBuildProgress(null);
      }
    }
  }, [flip, guides, numbers, paper]);

  buildRef.current = build;

  useEffect(() => {
    if (!sources.length) {
      buildToken.current += 1;
      setBuilding(false);
      setBuildProgress(null);
      setOutput(null);
      const doc = previewDocRef.current;
      previewDocRef.current = null;
      setPreviewDoc(null);
      void destroyPdf(doc);
      return;
    }
    setBuilding(true);
    setBuildProgress({ pct: 0, detail: 'Updating preview…' });
    buildTimer.current = setTimeout(() => {
      buildTimer.current = null;
      void buildRef.current();
    }, 450);
    return () => {
      if (buildTimer.current) {
        clearTimeout(buildTimer.current);
        buildTimer.current = null;
      }
      buildToken.current += 1;
    };
  }, [sources, paper, flip, guides, numbers]);

  const cancelBuild = () => {
    if (buildTimer.current) {
      clearTimeout(buildTimer.current);
      buildTimer.current = null;
    }
    buildToken.current += 1;
    setBuilding(false);
    setBuildProgress(null);
    showToast('Preview update canceled. Change a setting to rebuild.', { timeout: 3200 });
  };

  const rebuildNow = () => {
    if (buildTimer.current) {
      clearTimeout(buildTimer.current);
      buildTimer.current = null;
    }
    void buildRef.current();
  };

  const addFiles = async (files: File[]) => {
    if (importing) return;
    const pdfFiles = files.filter((file) => file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf');
    const rejected = files.length - pdfFiles.length;
    if (!pdfFiles.length) {
      setError({ title: 'These files cannot be folded', message: 'Booklet accepts PDF files. Convert other documents to PDF first.' });
      return;
    }
    setImporting(true);
    const newSources: ImposeSource[] = [];
    const errors: string[] = [];
    for (let index = 0; index < pdfFiles.length; index += 1) {
      const file = pdfFiles[index];
      setTask({ title: `Preparing ${pdfFiles.length} ${plural(pdfFiles.length, 'PDF')}`, detail: file.name, pct: (index / pdfFiles.length) * 100 });
      try {
        const source = await prepareImposeFile(file, COLORS[colorCursor.current++ % COLORS.length], (fraction, detail) => {
          setTask({
            title: `Preparing ${pdfFiles.length} ${plural(pdfFiles.length, 'PDF')}`,
            detail: `${detail} · ${file.name}`,
            pct: ((index + clamp(fraction, 0, 1)) / pdfFiles.length) * 100
          });
        });
        newSources.push(source);
        setSources((current) => [...current, source]);
      } catch (err) {
        if (err instanceof PdfPasswordCancelled) continue;
        errors.push(`${file.name} — ${err instanceof Error ? err.message : 'Could not be read.'}`);
      }
    }
    setImporting(false);
    setTask(null);
    if (rejected) errors.push(`${rejected} non-PDF ${plural(rejected, 'file')} skipped.`);
    if (newSources.length) showToast(`Added ${newSources.length} ${plural(newSources.length, 'PDF')}.`);
    if (errors.length) {
      setError({
        title: newSources.length ? 'Some files could not be added' : 'Those PDFs could not be added',
        message: errors.slice(0, 6).join('\n') + (errors.length > 6 ? `\n…and ${errors.length - 6} more.` : '')
      });
    }
  };

  const loadDemo = async () => {
    if (importing) return;
    setImporting(true);
    setTask({ title: 'Building a demo booklet', detail: 'Creating 8 sample pages…', pct: 30 });
    try {
      const bytes = await makeDemoPdf();
      const file = new File([bytes as unknown as BlobPart], 'bindery-demo-8-pages.pdf', { type: 'application/pdf' });
      const source = await prepareImposeFile(file, COLORS[colorCursor.current++ % COLORS.length], (fraction, detail) => {
        setTask({ title: 'Building a demo booklet', detail, pct: 40 + fraction * 60 });
      });
      setSources((current) => [...current, source]);
      showToast('Demo booklet added — 8 logical pages.');
    } catch (err) {
      setError({ title: 'The demo could not be created', message: err instanceof Error ? err.message : 'Please try again.' });
    } finally {
      setImporting(false);
      setTask(null);
    }
  };

  const removeSource = (id: string) => {
    const target = sources.find((source) => source.id === id);
    if (target) void destroyPdf(target.pdfjsDoc);
    setSources((current) => current.filter((source) => source.id !== id));
  };

  const clearAll = async () => {
    if (!sources.length) return;
    const confirmed = await askConfirm({
      title: 'Clear the booklet?',
      message: 'This removes every source PDF from the Booklet desk. Your original files are untouched.',
      okLabel: 'Clear desk',
      cancelLabel: 'Keep working',
      danger: true
    });
    if (!confirmed) return;
    if (buildTimer.current) {
      clearTimeout(buildTimer.current);
      buildTimer.current = null;
    }
    buildToken.current += 1;
    for (const source of sources) void destroyPdf(source.pdfjsDoc);
    setSources([]);
    setOutput(null);
    setBuilding(false);
    setBuildProgress(null);
    await clearPreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = sources.findIndex((source) => source.id === active.id);
    const to = sources.findIndex((source) => source.id === over.id);
    if (from < 0 || to < 0) return;
    setSources((current) => arrayMove(current, from, to));
  };

  const blob = output ? bytesToBlob(output.bytes) : null;

  const download = () => {
    if (!output || !blob) return;
    const base = sanitizeBaseName(sources.length === 1 ? sources[0].name : 'document');
    downloadBlob(blob, `${base}-booklet-${paper.toLowerCase()}.pdf`);
  };

  const print = () => {
    if (!output || !blob) return;
    openBlob(blob);
    showToast(
      `Print double-sided, flip on the ${flip === 'long' ? 'long' : 'short'} edge, at 100% scale — then fold.`,
      { timeout: 8000 }
    );
  };

  const dragging = useGlobalFileDrop({
    enabled: !importing,
    onFiles: (files) => void addFiles(files)
  });

  return (
    <div className="page impose-page">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        className="visually-hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) void addFiles(files);
        }}
      />

      <PageHead
        title="Booklet"
        icon="menu_book"
        tone="impose"
        actions={
          <>
            <button className="btn btn--text btn--sm" type="button" onClick={() => void loadDemo()} disabled={importing}>
              <Icon name="auto_awesome" />Demo
            </button>
            {sources.length ? (
              <button className="icon-btn" type="button" aria-label="Clear" title="Clear" onClick={() => void clearAll()} disabled={importing}>
                <Icon name="restart_alt" />
              </button>
            ) : null}
          </>
        }
      />

      {!sources.length ? (
        <section className="tool-empty booklet-empty">
          <div className="booklet-empty__copy">
            <span className="eyebrow eyebrow--impose">Saddle-stitch</span>
            <h2>One PDF in.<br />A folded booklet out.</h2>
            <p>
              Pages are paired two-up in fold order, padded to a multiple of four, and placed on
              landscape sheets. Print double-sided, flip on the short edge, then fold the stack.
            </p>
            <div className="booklet-empty__chips">
              <span className="chip chip--impose"><Icon name="bolt" />Automatic imposition</span>
              <span className="chip chip--impose"><Icon name="print" />Duplex ready</span>
              <span className="chip chip--impose"><Icon name="lock" />On-device</span>
            </div>
          </div>
          <DropZone
            tone="impose"
            accept=".pdf,application/pdf"
            multiple
            title="Add PDFs"
            subtitle="Saddle-stitch · duplex · fold"
            onFiles={(files) => void addFiles(files)}
            disabled={importing}
            inputLabel="Add PDFs to make a booklet"
          />
          <div className="booklet-empty__steps">
            <div><span>1</span><b>Add your pages</b><em>One or more PDFs, in reading order.</em></div>
            <div><span>2</span><b>Print duplex</b><em>Landscape sheets, short-edge flip.</em></div>
            <div><span>3</span><b>Fold once</b><em>Nest the sheets and crease the middle.</em></div>
          </div>
        </section>
      ) : (
        <div className="impose-workspace">
          <div className="impose-sidebar">
            <section className="card impose-card" aria-label="Source PDFs">
              <div className="impose-card__head">
                <div className="inline">
                  <span className="merge-kicker">Sources</span>
                  <span className="count-badge">{sources.length}</span>
                </div>
                <IconButton icon="add" label="Add PDFs" onClick={() => fileInputRef.current?.click()} disabled={importing} />
              </div>
              <div className="impose-source-list">
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                  <SortableContext items={sources.map((source) => source.id)} strategy={verticalListSortingStrategy}>
                    {sources.map((source, index) => (
                      <ImposeSourceRow
                        key={source.id}
                        source={source}
                        index={index}
                        onRemove={() => removeSource(source.id)}
                        disabled={importing}
                      />
                    ))}
                  </SortableContext>
                </DndContext>
              </div>
            </section>

            <section className="card impose-card" aria-labelledby="impose-settings-heading">
              <div className="impose-card__head">
                <h2 id="impose-settings-heading">Setup</h2>
                <IconButton icon="refresh" label="Rebuild preview" onClick={rebuildNow} disabled={building || importing} />
              </div>
              <p className="opt-label">Paper</p>
              <Segmented
                label="Paper size"
                value={paper}
                onChange={(value) => setPaper(value)}
                options={[{ value: 'A4', label: 'A4' }, { value: 'Letter', label: 'Letter' }]}
              />
              <p className="opt-label">Duplex edge</p>
              <Segmented
                label="Duplex edge"
                value={flip}
                onChange={(value) => setFlip(value)}
                options={[{ value: 'short', label: 'Short-edge' }, { value: 'long', label: 'Long-edge' }]}
              />
              <p className="impose-help">
                {flip === 'long'
                  ? 'Long-edge printers turn the back upside down, so Bindery rotates it back for you.'
                  : 'Short-edge is the standard booklet flip. Check your printer’s duplex setting.'}
              </p>
              <div className="impose-switches">
                <SwitchRow
                  id="impose-guides"
                  title="Fold line"
                  description="Light dashed crease down the centre."
                  checked={guides}
                  onChange={setGuides}
                />
                <SwitchRow
                  id="impose-numbers"
                  title="Page labels"
                  description="Tiny page numbers for checking the order."
                  checked={numbers}
                  onChange={setNumbers}
                />
              </div>
              <div className="impose-layout-note">
                <Icon name="menu_book" />
                <span>
                  <b>{totalPages} pages → {sheetInfo.padded} booklet pages</b>
                  {sheetInfo.sheets} {plural(sheetInfo.sheets, 'sheet')} · {sheetInfo.sides} printed sides
                  {padCount ? ` · ${padCount} blank ${plural(padCount, 'slot')}` : ''}
                  {saved > 0 ? ` · ${saved}% less paper` : ''}
                </span>
              </div>
            </section>
          </div>

          <section className="card impose-preview-card" aria-labelledby="impose-preview-heading">
            <div className="impose-preview-head">
              <div>
                <h2 id="impose-preview-heading">Print sheets</h2>
                <p>
                  {building
                    ? buildProgress?.detail ?? 'Building…'
                    : output
                      ? `${output.sheetCount} ${plural(output.sheetCount, 'sheet')} · ${output.sides} sides · ${formatBytes(output.bytes.byteLength)}`
                      : '—'}
                </p>
              </div>
              <div className="impose-preview-actions">
                <button
                  className="btn btn--outlined"
                  type="button"
                  onClick={print}
                  disabled={!output || building}
                  title="Print landscape, duplex, 100% scale"
                >
                  <Icon name="print" />Print
                </button>
                <button className="btn btn--impose" type="button" onClick={download} disabled={!output || building}><Icon name="download" />Download</button>
              </div>
            </div>

            <div className="booklet-print-guide" aria-label="Printing steps">
              <span>
                <Icon name="print" />
                <b>Print duplex</b>
                <em>Landscape · 100% scale</em>
              </span>
              <span>
                <Icon name="sync_alt" />
                <b>Flip {flip === 'long' ? 'long' : 'short'} edge</b>
                <em>{flip === 'long' ? 'Backs are compensated' : 'Standard booklet flip'}</em>
              </span>
              <span>
                <Icon name="menu_book" />
                <b>Fold in half</b>
                <em>Nest in sheet order</em>
              </span>
            </div>

            {flip === 'long' ? (
              <p className="banner banner--warning booklet-long-edge">
                <Icon name="info" /> Long-edge duplex selected — back sides are rotated 180° so they read upright after printing.
              </p>
            ) : null}

            {building ? (
              <div className="impose-build-bar" role="status" aria-live="polite">
                <div className="impose-build-bar__copy">
                  <Icon name="auto_awesome" />
                  <span>{buildProgress?.detail ?? 'Building…'}</span>
                  <b>{Math.round(buildProgress?.pct ?? 0)}%</b>
                </div>
                <ProgressBar value={buildProgress?.pct ?? 0} label="Booklet progress" className="progress--impose" />
                <button type="button" className="btn btn--text btn--sm" onClick={cancelBuild}>Stop</button>
              </div>
            ) : null}

            {!output && !building ? (
              <div className="empty impose-preview-empty">
                <Icon name="menu_book" />
                <h3>No sheets</h3>
              </div>
            ) : null}

            {output && previewDoc ? (
              <div className="impose-sheets">
                {output.mapping.map((sheet, index) => (
                  <article className="impose-sheet-card" key={index}>
                    <header className="impose-sheet-card__head">
                      <b>Sheet {index + 1} of {output.sheetCount}</b>
                    </header>
                    <SheetSide
                      doc={previewDoc}
                      pageNumber={index * 2 + 1}
                      label="Outside"
                      mapping={sheet.front}
                      showNumbers={numbers}
                    />
                    <SheetSide
                      doc={previewDoc}
                      pageNumber={index * 2 + 2}
                      label="Inside"
                      mapping={sheet.back}
                      showNumbers={numbers}
                    />
                  </article>
                ))}
              </div>
            ) : null}
          </section>
        </div>
      )}

      {task ? (
        <div className="task-capsule" role="status" aria-live="polite">
          <span className="task-capsule__icon"><Icon name="auto_awesome" /></span>
          <div className="task-capsule__copy">
            <strong>{task.title}</strong>
            <span>{task.detail}</span>
            <ProgressBar value={task.pct} label="Preparing PDFs" />
          </div>
          <span className="task-capsule__pct">{Math.round(task.pct)}%</span>
        </div>
      ) : null}

      <Modal open={!!error} onClose={() => setError(null)} label="Booklet error">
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

      <FileDropOverlay visible={dragging} label="Drop PDFs to fold" />
    </div>
  );
}
