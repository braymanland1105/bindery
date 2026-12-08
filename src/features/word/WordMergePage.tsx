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
import { Icon, IconButton, Modal, ProgressBar, ProgressRing } from '../../components/ui';
import { DropZone, PageHead } from '../../components/inputs';
import { askConfirm, useUiStore } from '../../app/uiStore';
import { PageThumb } from '../merge/MergeThumb';
import { MergePreview } from '../merge/MergePreview';
import {
  DocxMergeAbortedError,
  mergeWordDocuments,
  prepareWordFile,
  previewMergedWord,
  type WordPage,
  type WordSource
} from './engine';
import { destroyPdf } from '../../lib/pdfjs';
import {
  bytesToBlob,
  downloadBlob,
  formatBytes,
  formatDuration,
  openBlob,
  plural,
  sanitizeBaseName
} from '../../lib/format';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ACCEPT = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const COLORS = ['#53779f', '#5f7a78', '#a1775d', '#8d6f83', '#5b7f99', '#7b7595'];

type WordGroup = {
  source: WordSource;
  pages: WordPage[];
};

type Task = { title: string; detail: string; pct: number };
type ProgressState = { title: string; detail: string; pct: number; canceling: boolean };
type ErrorInfo = { title: string; message: string } | null;

type WordResult = {
  blob: Blob;
  name: string;
  pages: number;
  sources: number;
  size: number;
  elapsed: number;
  preview: { source: WordSource; pages: WordPage[] } | null;
};

let wordDraft: WordGroup[] | null = null;

function initialsDateName(prefix: string): string {
  const date = new Date();
  return `${prefix} ${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function WordGroupCard({
  group,
  index,
  disabled,
  onRemove,
  onPreview
}: {
  group: WordGroup;
  index: number;
  disabled: boolean;
  onRemove: () => void;
  onPreview: (pageId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: group.source.id,
    disabled
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    ['--file-color' as string]: group.source.color
  } as React.CSSProperties;

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`word-group ${isDragging ? 'is-dragging' : ''}`.trim()}
      data-word-group={group.source.id}
    >
      <header className="word-group__head">
        <button
          type="button"
          className="word-group__grip"
          aria-label={`Drag ${group.source.name} to reorder`}
          title="Drag to reorder"
          disabled={disabled}
          {...attributes}
          {...listeners}
        >
          <Icon name="drag_indicator" />
        </button>
        <span className="word-group__index">{index + 1}</span>
        <div className="word-group__copy">
          <strong title={group.source.name}>{group.source.name}</strong>
          <span>
            {group.source.pageCount} {plural(group.source.pageCount, 'page')} · {formatBytes(group.source.size)}
            {group.source.engine === 'reflow' ? ' · Simplified' : ''}
          </span>
        </div>
        <button
          type="button"
          className="merge-source-remove"
          aria-label={`Remove ${group.source.name}`}
          title="Remove"
          onClick={onRemove}
          disabled={disabled}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="word-group__pages">
        {group.pages.map((page, pageIndex) => (
          <button
            key={page.id}
            type="button"
            className="word-page"
            aria-label={`Preview page ${pageIndex + 1} of ${group.source.name}`}
            onClick={() => onPreview(page.id)}
          >
            <PageThumb source={group.source} page={page} alt="" width={320} />
            <span className="word-page__number">{pageIndex + 1}</span>
          </button>
        ))}
      </div>
    </article>
  );
}

export default function WordMergePage() {
  const [groups, setGroups] = useState<WordGroup[]>(() => wordDraft ?? []);
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [result, setResult] = useState<WordResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [resultName, setResultName] = useState('');
  const [resultPreviewOpen, setResultPreviewOpen] = useState(false);
  const [resultPreviewIndex, setResultPreviewIndex] = useState(0);
  const [errorInfo, setErrorInfo] = useState<ErrorInfo>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const colorCursor = useRef(0);
  const abort = useRef(false);
  const draggingDepth = useRef(0);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const addFilesRef = useRef<(files: File[]) => void>(() => undefined);
  const groupsRef = useRef(groups);
  const resultRef = useRef<WordResult | null>(result);
  const showToast = useUiStore((state) => state.showToast);

  groupsRef.current = groups;
  resultRef.current = result;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    wordDraft = groups.length ? groups : null;
  }, [groups]);

  useEffect(
    () => () => {
      const currentResult = resultRef.current;
      if (!currentResult?.preview) return;
      const live = new Set(groupsRef.current.map((group) => group.source.id));
      if (!live.has(currentResult.preview.source.id)) void destroyPdf(currentResult.preview.source.pdfjsDoc);
    },
    []
  );

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!groups.length) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [groups.length]);

  const sourceMap = useMemo(
    () => new Map(groups.map((group) => [group.source.id, group.source])),
    [groups]
  );
  const allPages = useMemo(() => groups.flatMap((group) => group.pages), [groups]);
  const totalPages = allPages.length;
  const previewPage = previewPageId ? allPages.find((page) => page.id === previewPageId) ?? null : null;
  const previewSource = previewPage ? sourceMap.get(previewPage.sourceId) ?? null : null;
  const previewIndex = previewPage ? allPages.findIndex((page) => page.id === previewPage.id) : 0;

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (importing || merging) {
        showToast(importing ? 'Still preparing.' : 'A merge is running.');
        return;
      }
      const usable = files.filter((file) => file && file.name);
      if (!usable.length) return;
      const hadGroups = groups.length > 0;
      setImporting(true);
      setTask({ title: 'Preparing', detail: 'Reading…', pct: 0 });
      const errors: string[] = [];
      let warning = '';
      const added: WordGroup[] = [];

      for (let index = 0; index < usable.length; index += 1) {
        const file = usable[index];
        setTask({ title: 'Preparing', detail: file.name, pct: (index / usable.length) * 100 });
        try {
          const color = COLORS[colorCursor.current % COLORS.length];
          colorCursor.current += 1;
          const prepared = await prepareWordFile(file, {
            color,
            onProgress: (percent, detail) => {
              setTask({
                title: 'Preparing',
                detail: `${detail} · ${file.name}`,
                pct: ((index + percent / 100) / usable.length) * 100
              });
            }
          });
          added.push({ source: prepared.source, pages: prepared.pages });
          if (prepared.warning && !warning) warning = `${file.name}: ${prepared.warning}`;
          setTask({ title: 'Preparing', detail: `Added ${file.name}`, pct: ((index + 1) / usable.length) * 100 });
        } catch (error) {
          errors.push(
            `${file.name} — ${error instanceof Error ? error.message : 'This file could not be read.'}`
          );
        }
      }

      if (added.length) setGroups((current) => [...current, ...added]);
      setImporting(false);
      setTask(null);
      if (added.length && !hadGroups) {
        setTimeout(() => workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 160);
      }
      if (warning) {
        showToast('Simplified Word layout used.', {
          actionLabel: 'Details',
          timeout: 9000,
          onAction: () => setErrorInfo({ title: 'Simplified Word layout', message: warning })
        });
      }
      if (errors.length) {
        const message = errors.slice(0, 4).join('\n') + (errors.length > 4 ? `\n…and ${errors.length - 4} more.` : '');
        if (!added.length) {
          setErrorInfo({ title: 'Could not add those files', message });
        } else {
          showToast(`${errors.length} ${plural(errors.length, 'file')} could not be added.`, {
            actionLabel: 'Details',
            timeout: 9000,
            onAction: () => setErrorInfo({ title: 'Files that could not be added', message })
          });
        }
      }
    },
    [groups.length, importing, merging, showToast]
  );

  addFilesRef.current = (files) => {
    void handleFiles(files);
  };

  useEffect(() => {
    const hasFilePayload = (event: DragEvent) =>
      !!event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files');
    const resetOverlay = () => {
      draggingDepth.current = 0;
      setDraggingFiles(false);
    };
    const onEnter = (event: DragEvent) => {
      if (!hasFilePayload(event) || document.querySelector('dialog[open]') || importing || merging) return;
      event.preventDefault();
      draggingDepth.current += 1;
      setDraggingFiles(true);
    };
    const onOver = (event: DragEvent) => {
      if (!hasFilePayload(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFilePayload(event)) return;
      draggingDepth.current = Math.max(0, draggingDepth.current - 1);
      if (draggingDepth.current === 0) setDraggingFiles(false);
    };
    const onDrop = (event: DragEvent) => {
      resetOverlay();
      if (!hasFilePayload(event)) return;
      event.preventDefault();
      if (document.querySelector('dialog[open]') || importing || merging) return;
      const target = event.target instanceof Element ? event.target.closest('.dropzone') : null;
      if (target) return;
      const files = Array.from(event.dataTransfer?.files || []).filter((file) => file && file.name);
      if (files.length) addFilesRef.current(files);
    };
    window.addEventListener('dragenter', onEnter, true);
    window.addEventListener('dragover', onOver, true);
    window.addEventListener('dragleave', onLeave, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragend', resetOverlay, true);
    return () => {
      window.removeEventListener('dragenter', onEnter, true);
      window.removeEventListener('dragover', onOver, true);
      window.removeEventListener('dragleave', onLeave, true);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('dragend', resetOverlay, true);
    };
  }, [importing, merging]);

  const removeGroup = (id: string) => {
    const group = groups.find((entry) => entry.source.id === id);
    setGroups((current) => current.filter((entry) => entry.source.id !== id));
    if (previewPage?.sourceId === id) setPreviewPageId(null);
    if (group && (!result?.preview || result.preview.source.id !== group.source.id)) {
      void destroyPdf(group.source.pdfjsDoc);
    }
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setGroups((current) => {
      const from = current.findIndex((group) => group.source.id === active.id);
      const to = current.findIndex((group) => group.source.id === over.id);
      if (from < 0 || to < 0) return current;
      return arrayMove(current, from, to);
    });
  };

  const clearAll = async () => {
    if (!groups.length) return;
    const confirmed = await askConfirm({
      title: 'Start over?',
      message: 'Your original files stay untouched.',
      okLabel: 'Start over',
      cancelLabel: 'Keep working',
      danger: true
    });
    if (!confirmed) return;
    for (const group of groups) void destroyPdf(group.source.pdfjsDoc);
    if (result?.preview) void destroyPdf(result.preview.source.pdfjsDoc);
    setGroups([]);
    setResult(null);
    setResultOpen(false);
    setResultPreviewOpen(false);
    setPreviewPageId(null);
    wordDraft = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const startMerge = async () => {
    if (merging || importing || !groups.length) return;
    abort.current = false;
    setMerging(true);
    setProgress({ title: 'Merging', detail: 'Preparing…', pct: 0, canceling: false });
    try {
      const output = await mergeWordDocuments({
        sources: groups.map((group) => group.source),
        shouldAbort: () => abort.current,
        onProgress: (percent, detail) => {
          setProgress((current) => (current ? { ...current, detail, pct: percent * 0.76 } : current));
        }
      });
      if (abort.current) throw new DocxMergeAbortedError();
      const baseName = initialsDateName('Merged Word');
      let preview: WordResult['preview'] = null;
      if (groups.length === 1) {
        preview = { source: groups[0].source, pages: groups[0].pages };
        setProgress((current) => (current ? { ...current, detail: 'Ready.', pct: 100 } : current));
      } else {
        setProgress((current) => (current ? { ...current, detail: 'Building the preview…', pct: 78 } : current));
        try {
          preview = await previewMergedWord(output.bytes, `${baseName}.docx`, (percent, detail) => {
            setProgress((current) => (current ? { ...current, detail, pct: 78 + percent * 0.21 } : current));
          });
        } catch {
          preview = null;
          showToast('Preview unavailable.', { timeout: 3200 });
        }
      }
      if (abort.current) throw new DocxMergeAbortedError();
      if (result?.preview && !groups.some((group) => group.source.id === result.preview!.source.id)) {
        void destroyPdf(result.preview.source.pdfjsDoc);
      }
      const blob = bytesToBlob(output.bytes, DOCX_MIME);
      setResult({
        blob,
        name: baseName,
        pages: preview?.pages.length ?? output.pages,
        sources: output.sources,
        size: output.size,
        elapsed: output.elapsed,
        preview
      });
      setResultName(baseName);
      setResultOpen(true);
      setResultPreviewIndex(0);
      setProgress(null);
    } catch (error) {
      setProgress(null);
      if (error instanceof DocxMergeAbortedError || (error as { code?: string })?.code === 'aborted') {
        showToast('Merge canceled.', { timeout: 2800 });
      } else {
        setErrorInfo({
          title: 'The merge could not finish',
          message: error instanceof Error ? error.message : 'Please try again.'
        });
      }
    } finally {
      setMerging(false);
      abort.current = false;
    }
  };

  const requestMergeCancel = () => {
    if (!merging) return;
    abort.current = true;
    setProgress((current) =>
      current ? { ...current, canceling: true, detail: 'Finishing this step, then stopping.' } : current
    );
  };

  const downloadResult = () => {
    if (!result) return;
    const base = sanitizeBaseName(resultName.replace(/\.docx$/i, ''), result.name);
    setResultName(base);
    downloadBlob(result.blob, `${base}.docx`);
  };

  const resultPreviewPages = result?.preview?.pages ?? [];
  const resultPreviewPage = resultPreviewPages[resultPreviewIndex] ?? null;

  return (
    <div className="page word-merge-page">
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="visually-hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) void handleFiles(files);
        }}
      />

      <PageHead
        title="Word"
        icon="description"
        tone="word"
        actions={
          groups.length ? (
            <IconButton
              icon="restart_alt"
              label="Start over"
              onClick={() => void clearAll()}
              disabled={importing || merging}
            />
          ) : null
        }
      />

      {!groups.length ? (
        <section className="tool-empty word-empty">
          <DropZone
            tone="word"
            accept={ACCEPT}
            multiple
            title="Add Word documents"
            subtitle=".docx"
            onFiles={(files) => void handleFiles(files)}
            disabled={importing || merging}
            inputLabel="Add Word documents to merge"
          />
        </section>
      ) : (
        <div className="merge-workspace word-workspace" ref={workspaceRef}>
          <aside className="merge-sources card" aria-label="Word documents">
            <div className="merge-sources__head">
              <div className="inline">
                <span className="merge-kicker">Sources</span>
                <span className="count-badge">{groups.length}</span>
              </div>
              <IconButton
                icon="add"
                label="Add Word documents"
                onClick={() => fileInputRef.current?.click()}
                disabled={importing || merging}
              />
            </div>
            <div className="merge-source-list">
              {groups.map((group, index) => (
                <article
                  className="merge-source-card"
                  key={group.source.id}
                  style={{ ['--file-color' as string]: group.source.color }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Find ${group.source.name}`}
                  onClick={() => {
                    const card = document.querySelector<HTMLElement>(
                      `[data-word-group="${group.source.id}"]`
                    );
                    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    card?.classList.add('flash');
                    setTimeout(() => card?.classList.remove('flash'), 1200);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      const card = document.querySelector<HTMLElement>(
                        `[data-word-group="${group.source.id}"]`
                      );
                      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                  }}
                >
                  <span className="merge-source-stripe" />
                  <span className="merge-source-cover">
                    {group.pages[0] ? <PageThumb source={group.source} page={group.pages[0]} alt="" width={240} /> : null}
                  </span>
                  <span className="merge-source-info">
                    <strong title={group.source.name}>{index + 1}. {group.source.name}</strong>
                    <span>
                      {group.source.pageCount} {plural(group.source.pageCount, 'page')} · {formatBytes(group.source.size)}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="merge-source-remove"
                    aria-label={`Remove ${group.source.name}`}
                    title="Remove"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeGroup(group.source.id);
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </article>
              ))}
            </div>
          </aside>

          <section className="merge-pages card" aria-labelledby="word-order-heading">
            <div className="merge-toolbar">
              <div className="merge-toolbar__title">
                <h2 id="word-order-heading" className="visually-hidden">Document order</h2>
                <span className="count-badge">{totalPages}</span>
                <span className="merge-hint">Drag to reorder</span>
              </div>
            </div>
            <div className="merge-pages-scroll word-pages-scroll">
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext
                  items={groups.map((group) => group.source.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="word-groups">
                    {groups.map((group, index) => (
                      <WordGroupCard
                        key={group.source.id}
                        group={group}
                        index={index}
                        disabled={importing || merging}
                        onRemove={() => removeGroup(group.source.id)}
                        onPreview={(pageId) => setPreviewPageId(pageId)}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </div>
          </section>
        </div>
      )}

      {groups.length ? (
        <div className="merge-dock word-dock" role="toolbar" aria-label="Word merge actions">
          <div className="merge-dock__left">
            <span className="merge-dock__stack" aria-hidden="true"><i /><i /><i /></span>
            <span className="merge-dock__copy">
              <strong>{totalPages} {plural(totalPages, 'page')}</strong>
              <span>{groups.length} {plural(groups.length, 'document')}</span>
            </span>
          </div>
          <div className="merge-dock__right">
            <button
              type="button"
              className="btn btn--word btn--lg"
              onClick={() => void startMerge()}
              disabled={merging || importing}
            >
              <Icon name="description" />
              {merging ? 'Merging…' : 'Merge'}
              <Icon name="arrow_forward" />
            </button>
          </div>
        </div>
      ) : null}

      {task ? (
        <div className="task-capsule" role="status" aria-live="polite">
          <span className="task-capsule__icon"><Icon name="description" /></span>
          <div className="task-capsule__copy">
            <strong>{task.title}</strong>
            <span>{task.detail}</span>
            <ProgressBar value={task.pct} label="Preparing Word documents" />
          </div>
          <span className="task-capsule__pct">{Math.round(task.pct)}%</span>
        </div>
      ) : null}

      {draggingFiles ? (
        <div className="file-drop-overlay" aria-hidden="true">
          <div className="file-drop-overlay__card">
            <span className="dropzone__icon"><Icon name="file_download" /></span>
            <strong>Drop to add</strong>
            <span>.docx</span>
          </div>
        </div>
      ) : null}

      <MergePreview
        open={!!previewPage}
        page={previewPage}
        source={previewSource}
        index={previewIndex}
        total={totalPages}
        onClose={() => setPreviewPageId(null)}
        onPrev={() => {
          const next = allPages[previewIndex - 1];
          if (next) setPreviewPageId(next.id);
        }}
        onNext={() => {
          const next = allPages[previewIndex + 1];
          if (next) setPreviewPageId(next.id);
        }}
      />

      <Modal open={!!progress} onClose={requestMergeCancel} label="Merge progress">
        {progress ? (
          <div className="merge-progress">
            <ProgressRing value={progress.pct} label="Merge progress" />
            <h2>{progress.title}</h2>
            <p>{progress.detail}</p>
            <ProgressBar value={progress.pct} label="Merge progress" className="progress--word" />
            <button
              type="button"
              className="btn btn--text btn--sm"
              onClick={requestMergeCancel}
              disabled={progress.canceling}
            >
              {progress.canceling ? 'Canceling…' : 'Cancel'}
            </button>
          </div>
        ) : null}
      </Modal>

      <Modal open={!!errorInfo} onClose={() => setErrorInfo(null)} label="Error">
        {errorInfo ? (
          <>
            <div className="modal__head">
              <div>
                <h2>{errorInfo.title}</h2>
              </div>
              <span className="modal__icon modal__icon--error" style={{ margin: 0 }}><Icon name="error" /></span>
            </div>
            <div className="modal__body">
              <p className="modal__copy">{errorInfo.message}</p>
            </div>
            <div className="modal__foot">
              <button className="btn btn--filled" type="button" onClick={() => setErrorInfo(null)}>Close</button>
            </div>
          </>
        ) : null}
      </Modal>

      <Modal open={resultOpen && !!result} onClose={() => setResultOpen(false)} label="Merge complete">
        {result ? (
          <>
            <button
              type="button"
              className="icon-btn merge-result__close"
              aria-label="Close result"
              onClick={() => setResultOpen(false)}
            >
              <Icon name="close" />
            </button>
            <div className="merge-result__hero">
              <div className="merge-result__art" aria-hidden="true">
                <span className="confetti c1" /><span className="confetti c2" /><span className="confetti c3" />
                <span className="merge-result__check"><Icon name="check" filled /></span>
              </div>
              <h2>Ready.</h2>
            </div>
            <div className="modal__body merge-result__body">
              {result.preview && result.preview.pages[0] ? (
                <button
                  type="button"
                  className="word-result-preview"
                  aria-label="Preview merged Word document"
                  onClick={() => {
                    setResultPreviewIndex(0);
                    setResultPreviewOpen(true);
                  }}
                >
                  <PageThumb source={result.preview.source} page={result.preview.pages[0]} alt="" width={420} />
                  <span className="word-result-preview__zoom"><Icon name="zoom_in" /></span>
                </button>
              ) : null}
              <div className="stats">
                <div className="stat"><b>{result.pages}</b><span>pages</span></div>
                <div className="stat"><b>{formatBytes(result.size)}</b><span>size</span></div>
                <div className="stat"><b>{formatDuration(result.elapsed)}</b><span>time</span></div>
              </div>
              <label className="field merge-result__name">
                <span className="field__label">File name</span>
                <span className="merge-result__input">
                  <input
                    className="text-field"
                    value={resultName}
                    onChange={(event) => setResultName(event.target.value)}
                    onBlur={() =>
                      setResultName(
                        sanitizeBaseName(resultName.replace(/\.docx$/i, ''), result.name)
                      )
                    }
                  />
                  <span>.docx</span>
                </span>
              </label>
              <div className="merge-result__actions">
                <button type="button" className="btn btn--word btn--xl" onClick={downloadResult}>
                  <Icon name="download" />Download
                </button>
                <button type="button" className="btn btn--outlined" onClick={() => openBlob(result.blob)}>
                  <Icon name="open_in_new" />Open
                </button>
              </div>
              <button type="button" className="btn btn--text" onClick={() => setResultOpen(false)}>Back</button>
            </div>
          </>
        ) : null}
      </Modal>

      {result?.preview ? (
        <MergePreview
          open={resultPreviewOpen}
          page={resultPreviewPage}
          source={result.preview.source}
          index={resultPreviewIndex}
          total={resultPreviewPages.length}
          onClose={() => setResultPreviewOpen(false)}
          onPrev={() => setResultPreviewIndex((current) => Math.max(0, current - 1))}
          onNext={() =>
            setResultPreviewIndex((current) => Math.min(resultPreviewPages.length - 1, current + 1))
          }
        />
      ) : null}
    </div>
  );
}
