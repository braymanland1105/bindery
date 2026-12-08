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
  rectSortingStrategy,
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
  ProgressRing,
  Segmented
} from '../../components/ui';
import { DropZone, PageHead } from '../../components/inputs';
import { askConfirm, useUiStore } from '../../app/uiStore';
import {
  FILE_COLORS,
  ImportCancelledError,
  MergeAbortedError,
  MAX_FILE_BYTES,
  makeBlankPage,
  mergeDocuments,
  pageMetaToDocumentPages,
  prepareDocxFile,
  prepareImageFile,
  preparePdfFile,
  type MergePage,
  type MergeSource
} from './engine';
import { PageThumb } from './MergeThumb';
import { MergePreview } from './MergePreview';
import {
  bytesToBlob,
  clamp,
  downloadBlob,
  fileKind,
  formatBytes,
  formatDuration,
  makeId,
  nextFrame,
  openBlob,
  plural,
  safeStorageGet,
  safeStorageSet,
  sanitizeBaseName
} from '../../lib/format';
import { clearThumbnailCache } from './thumbnailQueue';

type OrderMode = 'documents' | 'pages';
type Zoom = 'sm' | 'md' | 'lg';
type Snapshot = {
  sources: MergeSource[];
  pages: MergePage[];
  selected: Set<string>;
  orderMode: OrderMode;
};

type Task = { title: string; detail: string; pct: number };
type ProgressState = { title: string; detail: string; pct: number; canceling: boolean };
type ErrorInfo = { title: string; message: string } | null;

type MergeResult = {
  blob: Blob;
  url: string;
  name: string;
  pages: number;
  sources: number;
  size: number;
  elapsed: number;
  imagesCompressed: number;
};

const ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp';

const ZOOM_ICONS: Record<Zoom, string> = { sm: 'density_small', md: 'density_medium', lg: 'density_large' };

type MergeDraft = {
  sources: MergeSource[];
  pages: MergePage[];
  orderMode: OrderMode;
  zoom: Zoom;
  numbers: boolean;
};

let mergeDraft: MergeDraft | null = null;

function initialZoom(): Zoom {
  const saved = safeStorageGet('bindery.merge.zoom');
  return saved === 'sm' || saved === 'lg' ? saved : 'md';
}

function initialOrder(): OrderMode {
  return safeStorageGet('bindery.merge.order') === 'pages' ? 'pages' : 'documents';
}

function initialsDateName(prefix: string): string {
  const date = new Date();
  return `${prefix} ${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function PageCard({
  page,
  index,
  source,
  selected,
  selectMode,
  previewing,
  menuOpen,
  onOpen,
  onToggle,
  onMenu,
  onAction
}: {
  page: MergePage;
  index: number;
  source: MergeSource | null;
  selected: boolean;
  selectMode: boolean;
  previewing: boolean;
  menuOpen: boolean;
  onOpen: () => void;
  onToggle: (event: React.MouseEvent) => void;
  onMenu: () => void;
  onAction: (action: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const blank = page.blank || page.sourceId === 'blank';
  const label = blank ? `Blank page ${index + 1}` : `${source?.name ?? 'Document'} page ${page.srcIndex + 1}`;
  return (
    <article
      ref={setNodeRef}
      className={`merge-page-card ${selected ? 'is-selected' : ''} ${isDragging ? 'is-dragging' : ''} ${menuOpen ? 'is-menu-open' : ''} ${previewing ? 'is-previewing' : ''}`.trim()}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        ['--page-color' as string]: source?.color ?? 'var(--outline)'
      }}
      aria-label={`Merge position ${index + 1}, ${label}`}
    >
      <div className="merge-page-card__top">
        <span className="merge-page-card__index">{String(index + 1).padStart(2, '0')}</span>
        <span className="merge-page-card__dot" title={source?.name} />
        <span className="spacer" />
        <button
          type="button"
          className="merge-grip"
          aria-label={`Drag page ${index + 1} to reorder`}
          title="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <Icon name="drag_indicator" />
        </button>
        <button
          type="button"
          className="merge-more"
          aria-label={`Actions for page ${index + 1}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.stopPropagation();
            onMenu();
          }}
        >
          <Icon name="more_horiz" />
        </button>
      </div>

      <button
        type="button"
        className="merge-page-open"
        aria-label={selectMode ? `${selected ? 'Deselect' : 'Select'} ${label}` : `Preview ${label}`}
        aria-pressed={selectMode ? selected : undefined}
        onClick={(event) => {
          if (selectMode) onToggle(event);
          else onOpen();
        }}
      >
        <PageThumb source={source} page={page} alt={label} width={480} />
        {selectMode ? (
          <span className={`merge-check ${selected ? 'is-on' : ''}`}>
            <Icon name="check" />
          </span>
        ) : null}
      </button>

      <div className="merge-page-card__foot">
        <span title={blank ? 'Blank page' : source?.name}>{blank ? 'Blank page' : source?.name ?? 'Document'}</span>
        {!blank && source?.kind === 'docx' && source.engine === 'reflow' ? (
          <Icon name="info" style={{ fontSize: 14 }} />
        ) : null}
      </div>

      {menuOpen ? (
        <div className="merge-page-menu" role="menu" onClick={(event) => event.stopPropagation()}>
          <button type="button" role="menuitem" onClick={() => onAction('preview')}><Icon name="visibility" />Preview</button>
          <button type="button" role="menuitem" onClick={() => onAction('left')} disabled={index === 0}><Icon name="arrow_back" />Move left</button>
          <button type="button" role="menuitem" onClick={() => onAction('right')}><Icon name="arrow_forward" />Move right</button>
          <div className="merge-menu-sep" />
          <button type="button" role="menuitem" onClick={() => onAction('rotate')}><Icon name="rotate_right" />Rotate 90°</button>
          <button type="button" role="menuitem" onClick={() => onAction('duplicate')}><Icon name="content_copy" />Duplicate</button>
          <button type="button" role="menuitem" onClick={() => onAction('blank')}><Icon name="note_add" />Insert blank after</button>
          <div className="merge-menu-sep" />
          <button type="button" role="menuitem" className="danger" onClick={() => onAction('delete')}><Icon name="delete" />Delete</button>
        </div>
      ) : null}
    </article>
  );
}

function DocumentCard({
  source,
  cover,
  index,
  onOpenPage
}: {
  source: MergeSource;
  cover: MergePage;
  index: number;
  onOpenPage: (pageId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: source.id });
  const pages = source.pageCount;
  return (
    <article
      ref={setNodeRef}
      className={`merge-doc-card ${isDragging ? 'is-dragging' : ''}`.trim()}
      style={{ transform: CSS.Transform.toString(transform), transition, ['--file-color' as string]: source.color }}
      aria-label={`Document ${index + 1}: ${source.name}, ${pages} pages`}
    >
      <button type="button" className="merge-doc-grip" aria-label={`Drag ${source.name} to reorder`} {...attributes} {...listeners}>
        <Icon name="drag_indicator" />
      </button>
      <button type="button" className="merge-doc-cover" onClick={() => onOpenPage(cover.id)} aria-label={`Preview ${source.name}`}>
        <PageThumb source={source} page={cover} alt={`First page of ${source.name}`} width={320} />
      </button>
      <div className="merge-doc-info">
        <span className="merge-doc-kind">{source.kind === 'pdf' ? 'PDF' : source.kind === 'docx' ? 'WORD' : 'IMAGE'}</span>
        <strong title={source.name}>{source.name}</strong>
        <span>{source.pageCount} {pages === 1 ? 'page' : 'pages'} · {formatBytes(source.size)}</span>
        {source.kind === 'docx' && source.engine === 'reflow' ? <em>Simplified layout</em> : null}
      </div>
    </article>
  );
}

export default function MergePage() {
  const [sources, setSources] = useState<MergeSource[]>(() => mergeDraft?.sources ?? []);
  const [pages, setPages] = useState<MergePage[]>(() => mergeDraft?.pages ?? []);
  const [orderMode, setOrderModeState] = useState<OrderMode>(() => mergeDraft?.orderMode ?? initialOrder());
  const [zoom, setZoomState] = useState<Zoom>(() => mergeDraft?.zoom ?? initialZoom());
  const [numbers, setNumbersState] = useState(() => mergeDraft?.numbers ?? safeStorageGet('bindery.merge.numbers') === '1');
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [importing, setImporting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [result, setResult] = useState<MergeResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [resultName, setResultName] = useState('');
  const [errorInfo, setErrorInfo] = useState<ErrorInfo>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const colorCursor = useRef(0);
  const lastSelected = useRef<string | null>(null);
  const undo = useRef<Snapshot | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoToast = useRef<number | null>(null);
  const abort = useRef(false);
  const resultUrl = useRef<string | null>(null);
  const addFilesRef = useRef<(files: File[]) => void>(() => undefined);
  const draggingDepth = useRef(0);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const showToast = useUiStore((state) => state.showToast);
  const dismissToast = useUiStore((state) => state.dismissToast);


  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const sourceMap = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);
  const pageById = useMemo(() => new Map(pages.map((page) => [page.id, page])), [pages]);
  const documentsInOrder = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ source: MergeSource; cover: MergePage }> = [];
    for (const page of pages) {
      if (seen.has(page.sourceId)) continue;
      const source = sourceMap.get(page.sourceId);
      if (!source) continue;
      seen.add(page.sourceId);
      list.push({ source, cover: page });
    }
    return list;
  }, [pages, sourceMap]);
  const hasPages = pages.length > 0;

  const clearUndoTimer = useCallback(() => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    if (undoToast.current != null) {
      dismissToast(undoToast.current);
      undoToast.current = null;
    }
  }, [dismissToast]);

  const beginUndo = useCallback(() => {
    clearUndoTimer();
    undo.current = {
      sources: [...sources],
      pages: pages.map((page) => ({ ...page })),
      selected: new Set(selected),
      orderMode
    };
  }, [clearUndoTimer, orderMode, pages, selected, sources]);

  const scheduleUndo = useCallback(
    (message?: string) => {
      clearUndoTimer();
      if (message) {
        undoToast.current = showToast(message, {
          actionLabel: 'Undo',
          timeout: 10_000,
          onAction: () => {
            const snapshot = undo.current;
            if (!snapshot) return;
            undo.current = null;
            clearUndoTimer();
            setSources(snapshot.sources);
            setPages(snapshot.pages);
            setSelected(new Set());
            setSelectMode(false);
            setOrderModeState(snapshot.orderMode);
            setPreviewId(null);
            showToast('Restored.', { timeout: 2200 });
          }
        });
      }
      undoTimer.current = setTimeout(() => {
        undo.current = null;
        undoTimer.current = null;
        undoToast.current = null;
      }, 10_000);
    },
    [clearUndoTimer, showToast]
  );

  useEffect(() => () => clearUndoTimer(), [clearUndoTimer]);

  useEffect(() => {
    mergeDraft = { sources, pages, orderMode, zoom, numbers };
  }, [sources, pages, orderMode, zoom, numbers]);

  useEffect(() => {
    return () => {
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    };
  }, []);

  const setOrderMode = useCallback((mode: OrderMode) => {
    setOrderModeState(mode);
    safeStorageSet('bindery.merge.order', mode);
    if (mode === 'documents') {
      setSelectMode(false);
      setSelected(new Set());
      lastSelected.current = null;
      setMenuId(null);
    }
  }, []);

  const setZoom = useCallback((next: Zoom) => {
    setZoomState(next);
    safeStorageSet('bindery.merge.zoom', next);
  }, []);

  const setNumbers = useCallback((value: boolean) => {
    setNumbersState(value);
    safeStorageSet('bindery.merge.numbers', value ? '1' : '0');
  }, []);

  const pruneSources = useCallback((nextPages: MergePage[]) => {
    const used = new Set(nextPages.map((page) => page.sourceId));
    setSources((current) => current.filter((source) => used.has(source.id)));
  }, []);

  const selectedPages = useMemo(() => pages.filter((page) => selected.has(page.id)), [pages, selected]);

  const setSelectionMode = (enabled: boolean) => {
    setSelectMode(enabled);
    if (!enabled) {
      setSelected(new Set());
      lastSelected.current = null;
    }
    setMenuId(null);
  };

  const toggleSelect = (pageId: string, event?: React.MouseEvent) => {
    if (event?.shiftKey && lastSelected.current) {
      const from = pages.findIndex((page) => page.id === lastSelected.current);
      const to = pages.findIndex((page) => page.id === pageId);
      if (from >= 0 && to >= 0) {
        const start = Math.min(from, to);
        const end = Math.max(from, to);
        setSelected((current) => {
          const next = new Set(current);
          for (let index = start; index <= end; index += 1) next.add(pages[index].id);
          return next;
        });
        lastSelected.current = pageId;
        return;
      }
    }
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
    lastSelected.current = pageId;
  };

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (importing || merging) {
        showToast(importing ? 'Documents are still being prepared.' : 'A merge is already running.');
        return;
      }
      const usable = files.filter((file) => file && file.name);
      if (!usable.length) return;
      const hadPages = pages.length > 0;
      beginUndo();
      setImporting(true);
      setTask({ title: `Preparing ${usable.length} ${plural(usable.length, 'document')}`, detail: 'Reading your files locally…', pct: 0 });
      const errors: string[] = [];
      const skipped: string[] = [];
      let successes = 0;
      let firstNewPageId: string | null = null;
      for (let index = 0; index < usable.length; index += 1) {
        const file = usable[index];
        const localColors = FILE_COLORS[colorCursor.current % FILE_COLORS.length];
        setTask({ title: `Preparing ${usable.length} ${plural(usable.length, 'document')}`, detail: file.name, pct: (index / usable.length) * 100 });
        const progressFn = (fraction: number, detail: string) => {
          setTask({
            title: `Preparing ${usable.length} ${plural(usable.length, 'document')}`,
            detail: `${detail} · ${file.name}`,
            pct: ((index + clamp(fraction, 0, 1)) / usable.length) * 100
          });
        };
        try {
          const kind = fileKind(file);
          if (!kind) {
            if (/\.doc$/i.test(file.name)) {
              throw new Error('Legacy .doc files are not supported. Save as .docx or PDF and try again.');
            }
            throw new Error('Bindery supports PDF, DOCX, JPG, PNG and WebP files.');
          }
          if (!file.size) throw new Error('This file is empty.');
          if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than 100 MB.');
          colorCursor.current += 1;
          const prepared =
            kind === 'pdf'
              ? await preparePdfFile(file, localColors, progressFn)
              : kind === 'docx'
                ? await prepareDocxFile(file, localColors, progressFn)
                : await prepareImageFile(file, localColors, progressFn);
          const newPages = pageMetaToDocumentPages(prepared.source, prepared.meta);
          if (!firstNewPageId && newPages[0]) firstNewPageId = newPages[0].id;
          setSources((current) => [...current, prepared.source]);
          setPages((current) => [...current, ...newPages]);
          successes += 1;
          if ('warning' in prepared && prepared.warning) {
            showToast(`Simplified Word layout for ${file.name}.`, {
              actionLabel: 'Details',
              timeout: 9000,
              onAction: () =>
                setErrorInfo({
                  title: 'Simplified Word layout',
                  message: `${prepared.warning}\n\nThe high-fidelity engine could not lay out this file, so the compact converter was used.`
                })
            });
          }
          setTask({ title: `Preparing ${usable.length} ${plural(usable.length, 'document')}`, detail: `Added ${file.name}`, pct: ((index + 1) / usable.length) * 100 });
          await nextFrame();
        } catch (error) {
          if (error instanceof ImportCancelledError) {
            skipped.push(file.name);
            continue;
          }
          const message =
            error instanceof Error
              ? (error as { userMessage?: string }).userMessage ?? error.message
              : 'This file could not be read.';
          errors.push(`${file.name} — ${message}`);
        }
      }
      setImporting(false);
      setTask(null);
      if (successes) {
        scheduleUndo(`Added ${successes} ${plural(successes, 'document')}.`);
        setTimeout(() => {
          if (!hadPages) {
            workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          } else if (firstNewPageId) {
            const card = document.querySelector<HTMLElement>(`[data-page-id="${firstNewPageId}"]`);
            card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card?.classList.add('flash');
            setTimeout(() => card?.classList.remove('flash'), 1200);
          }
        }, 180);
      } else {
        undo.current = null;
      }
      if (skipped.length) {
        showToast(
          skipped.length === 1 ? `Skipped ${skipped[0]}.` : `${skipped.length} protected PDFs skipped.`,
          { timeout: 4200 }
        );
      }
      if (errors.length) {
        const detail = errors.slice(0, 4).join('\n') + (errors.length > 4 ? `\n…and ${errors.length - 4} more.` : '');
        if (!successes) {
          setErrorInfo({ title: 'Those files could not be added', message: detail });
        } else {
          showToast(`${errors.length} ${plural(errors.length, 'file')} could not be added.`, {
            actionLabel: 'Details',
            timeout: 9000,
            onAction: () => setErrorInfo({ title: 'Files that could not be added', message: detail })
          });
        }
      }
    },
    [beginUndo, importing, merging, pages.length, scheduleUndo, showToast]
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
    const onPaste = (event: ClipboardEvent) => {
      if (document.querySelector('dialog[open]') || importing || merging) return;
      const files = Array.from(event.clipboardData?.files || []).filter((file) => file.size);
      if (!files.length) return;
      const stamp = Date.now();
      const named = files.map((file, index) => {
        if (file.name) return file;
        const extension = file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : file.type === 'application/pdf' ? 'pdf' : 'bin';
        try {
          return new File([file], `Pasted file ${stamp}${index ? ` ${index + 1}` : ''}.${extension}`, { type: file.type });
        } catch {
          return file;
        }
      });
      event.preventDefault();
      addFilesRef.current(named);
    };
    window.addEventListener('dragenter', onEnter, true);
    window.addEventListener('dragover', onOver, true);
    window.addEventListener('dragleave', onLeave, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragend', resetOverlay, true);
    window.addEventListener('paste', onPaste, true);
    return () => {
      window.removeEventListener('dragenter', onEnter, true);
      window.removeEventListener('dragover', onOver, true);
      window.removeEventListener('dragleave', onLeave, true);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('dragend', resetOverlay, true);
      window.removeEventListener('paste', onPaste, true);
    };
  }, [importing, merging]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!pages.length) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [pages.length]);

  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest('.merge-page-menu') || target?.closest('.merge-more')) return;
      setMenuId(null);
    };
    window.addEventListener('pointerdown', closeMenus, true);
    return () => window.removeEventListener('pointerdown', closeMenus, true);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const dialogOpen = !!document.querySelector('dialog[open]');
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        fileInputRef.current?.click();
        return;
      }
      if (editing || dialogOpen) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && undo.current) {
        event.preventDefault();
        const snapshot = undo.current;
        undo.current = null;
        clearUndoTimer();
        setSources(snapshot.sources);
        setPages(snapshot.pages);
        setSelected(new Set());
        setSelectMode(false);
        setOrderModeState(snapshot.orderMode);
        setPreviewId(null);
        showToast('Restored.', { timeout: 2200 });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && selectMode) {
        event.preventDefault();
        setSelected(new Set(pages.map((page) => page.id)));
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectMode && selected.size) {
          event.preventDefault();
          deleteSelected();
        }
        return;
      }
      if (event.key === 'Escape') {
        if (menuId) {
          setMenuId(null);
          return;
        }
        if (selectMode) {
          setSelectionMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const removeSource = (sourceId: string) => {
    const source = sourceMap.get(sourceId);
    if (!source) return;
    beginUndo();
    const removedIds = new Set(pages.filter((page) => page.sourceId === sourceId).map((page) => page.id));
    const nextPages = pages.filter((page) => page.sourceId !== sourceId);
    setPages(nextPages);
    setSources((current) => current.filter((item) => item.id !== sourceId));
    setSelected((current) => {
      const next = new Set(current);
      removedIds.forEach((id) => next.delete(id));
      return next;
    });
    setMenuId(null);
    if (previewId && pageById.get(previewId)?.sourceId === sourceId) setPreviewId(null);
    scheduleUndo(`Removed ${source.name}.`);
  };

  const applyPageAction = (pageId: string, action: string) => {
    setMenuId(null);
    const page = pageById.get(pageId);
    if (!page) return;
    if (action === 'preview') {
      setPreviewId(pageId);
      return;
    }
    if (action === 'delete') {
      deletePage(pageId);
      return;
    }
    if (action === 'rotate') {
      beginUndo();
      setPages((current) => current.map((item) => item.id === pageId ? { ...item, rotation: (item.rotation + 90) % 360 } : item));
      scheduleUndo();
      return;
    }
    if (action === 'duplicate') {
      beginUndo();
      const clone: MergePage = { ...page, id: makeId('pg') };
      setPages((current) => {
        const index = current.findIndex((item) => item.id === pageId);
        const next = [...current];
        next.splice(index + 1, 0, clone);
        return next;
      });
      scheduleUndo();
      return;
    }
    if (action === 'blank') {
      beginUndo();
      setOrderMode('pages');
      const blank = makeBlankPage(page.width, page.height);
      setPages((current) => {
        const index = current.findIndex((item) => item.id === pageId);
        const next = [...current];
        next.splice(index + 1, 0, blank);
        return next;
      });
      scheduleUndo('Blank page added.');
      setTimeout(() => document.querySelector<HTMLElement>(`[data-page-id="${blank.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
      return;
    }
    if (action === 'left' || action === 'right') {
      const index = pages.findIndex((item) => item.id === pageId);
      const target = index + (action === 'left' ? -1 : 1);
      if (target < 0 || target >= pages.length) return;
      beginUndo();
      setPages((current) => arrayMove(current, index, target));
      scheduleUndo();
    }
  };

  const deletePage = (pageId: string) => {
    const page = pageById.get(pageId);
    if (!page) return;
    beginUndo();
    const next = pages.filter((item) => item.id !== pageId);
    setPages(next);
    pruneSources(next);
    setSelected((current) => {
      const set = new Set(current);
      set.delete(pageId);
      return set;
    });
    if (previewId === pageId) setPreviewId(null);
    scheduleUndo('Page removed.');
  };

  const deleteSelected = () => {
    if (!selected.size) return;
    beginUndo();
    const next = pages.filter((page) => !selected.has(page.id));
    setPages(next);
    pruneSources(next);
    setSelected(new Set());
    lastSelected.current = null;
    scheduleUndo(`${selected.size} ${plural(selected.size, 'page')} removed.`);
  };

  const handleBulk = (action: string) => {
    if (action === 'all') {
      setSelected(new Set(pages.map((page) => page.id)));
      return;
    }
    if (action === 'clear') {
      setSelected(new Set());
      return;
    }
    if (!selected.size) return;
    if (action === 'delete') {
      deleteSelected();
      return;
    }
    if (action === 'rotate') {
      beginUndo();
      setPages((current) => current.map((page) => selected.has(page.id) ? { ...page, rotation: (page.rotation + 90) % 360 } : page));
      scheduleUndo();
      return;
    }
    if (action === 'duplicate') {
      beginUndo();
      const next: MergePage[] = [];
      pages.forEach((page) => {
        next.push(page);
        if (selected.has(page.id)) next.push({ ...page, id: makeId('pg') });
      });
      setPages(next);
      scheduleUndo();
      return;
    }
    if (action === 'export') {
      void startMerge(selectedPages, 'Selected pages');
    }
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (orderMode === 'pages') {
      const from = pages.findIndex((page) => page.id === active.id);
      const to = pages.findIndex((page) => page.id === over.id);
      if (from < 0 || to < 0) return;
      beginUndo();
      setPages((current) => arrayMove(current, from, to));
      scheduleUndo();
    } else {
      const ids = documentsInOrder.map((item) => item.source.id);
      const from = ids.indexOf(String(active.id));
      const to = ids.indexOf(String(over.id));
      if (from < 0 || to < 0) return;
      beginUndo();
      const nextIds = arrayMove(ids, from, to);
      const nextSources = nextIds.map((id) => sourceMap.get(id)).filter(Boolean) as MergeSource[];
      const nextPages: MergePage[] = [];
      nextIds.forEach((id) => pages.filter((page) => page.sourceId === id).forEach((page) => nextPages.push(page)));
      setSources(nextSources);
      setPages(nextPages);
      scheduleUndo();
    }
  };

  const clearAll = async () => {
    if (!pages.length && !sources.length) return;
    const confirmed = await askConfirm({
      title: 'Start over?',
      message: 'This clears the merge desk. Your original files stay untouched.',
      okLabel: 'Start over',
      cancelLabel: 'Keep working',
      danger: true
    });
    if (!confirmed) return;
    beginUndo();
    setSources([]);
    setPages([]);
    setSelected(new Set());
    setSelectMode(false);
    setPreviewId(null);
    setOrderMode('documents');
    setResult(null);
    setResultOpen(false);
    if (resultUrl.current) {
      URL.revokeObjectURL(resultUrl.current);
      resultUrl.current = null;
    }
    clearThumbnailCache();
    scheduleUndo('Merge desk cleared.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const startMerge = async (pagesToMerge: MergePage[] = pages, label = 'Merged document') => {
    if (merging || importing) return;
    if (!pagesToMerge.length) {
      showToast('Add some pages first.');
      return;
    }
    abort.current = false;
    setMerging(true);
    setProgress({ title: 'Merging', detail: 'Preparing…', pct: 0, canceling: false });
    try {
      const output = await mergeDocuments({
        sources,
        pages: pagesToMerge,
        numbers,
        shouldAbort: () => abort.current,
        onProgress: (fraction, detail) => {
          setProgress((current) => current ? { ...current, detail, pct: fraction } : current);
        }
      });
      const blob = bytesToBlob(output.bytes);
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
      const url = URL.createObjectURL(blob);
      resultUrl.current = url;
      const name = initialsDateName(label);
      setResult({
        blob,
        url,
        name,
        pages: output.pages,
        sources: output.sources,
        size: output.size,
        elapsed: output.elapsed,
        imagesCompressed: output.imagesCompressed
      });
      setResultName(name);
      setResultOpen(true);
      setProgress(null);
    } catch (error) {
      setProgress(null);
      if (error instanceof MergeAbortedError || (error as { code?: string })?.code === 'aborted') {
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
    setProgress((current) => current ? { ...current, canceling: true, detail: 'Finishing this step, then stopping…' } : current);
  };

  const downloadResult = () => {
    if (!result) return;
    const base = sanitizeBaseName(resultName || result.name);
    setResultName(base);
    downloadBlob(result.blob, `${base}.pdf`);
  };

  const previewPage = previewId ? pageById.get(previewId) ?? null : null;
  const previewSource = previewPage && previewPage.sourceId !== 'blank' ? sourceMap.get(previewPage.sourceId) ?? null : null;
  const previewIndex = previewPage ? pages.findIndex((page) => page.id === previewPage.id) : 0;
  const previewTotal = pages.length;

  const navigatePreview = (delta: number) => {
    if (!previewPage) return;
    const next = pages[previewIndex + delta];
    if (next) setPreviewId(next.id);
  };

  const rotatePreview = () => {
    if (!previewPage) return;
    beginUndo();
    setPages((current) => current.map((page) => page.id === previewPage.id ? { ...page, rotation: (page.rotation + 90) % 360 } : page));
    scheduleUndo();
  };

  return (
    <div className="page merge-page">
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
        title="Merge"
        icon="merge_type"
        tone="merge"
        actions={
          hasPages ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="Start over"
              title="Start over"
              onClick={() => void clearAll()}
              disabled={importing || merging}
            >
              <Icon name="restart_alt" />
            </button>
          ) : null
        }
      />

      {!hasPages ? (
        <section className="tool-empty merge-empty">
          <DropZone
            tone="merge"
            accept={ACCEPT}
            multiple
            title="Add documents"
            subtitle="PDF · Word · images"
            onFiles={(files) => void handleFiles(files)}
            disabled={importing || merging}
            inputLabel="Add PDF, Word, or image files to merge"
          />
        </section>
      ) : (
        <div className="merge-workspace" ref={workspaceRef}>
          <aside className="merge-sources card" aria-label="Source documents">
            <div className="merge-sources__head">
              <div className="inline">
                <span className="merge-kicker">Sources</span>
                <span className="count-badge">{sources.length}</span>
              </div>
              <IconButton icon="add" label="Add files" onClick={() => fileInputRef.current?.click()} disabled={importing || merging} />
            </div>
            <div className="merge-source-list">
              {documentsInOrder.map(({ source, cover }, index) => (
                <article
                  className="merge-source-card"
                  key={source.id}
                  style={{ ['--file-color' as string]: source.color }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Find pages from ${source.name}`}
                  onClick={() => {
                    setOrderMode('pages');
                    setTimeout(() => {
                      const card = document.querySelector<HTMLElement>(`[data-page-id="${cover.id}"]`);
                      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      card?.classList.add('flash');
                      setTimeout(() => card?.classList.remove('flash'), 1200);
                    }, 100);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setOrderMode('pages');
                    }
                  }}
                >
                  <span className="merge-source-stripe" />
                  <span className="merge-source-cover">
                    <PageThumb source={source} page={cover} alt="" width={240} />
                  </span>
                  <span className="merge-source-info">
                    <strong title={source.name}>{index + 1}. {source.name}</strong>
                    <span>{source.pageCount} {plural(source.pageCount, 'page')} · {formatBytes(source.size)}</span>
                  </span>
                  <button
                    type="button"
                    className="merge-source-remove"
                    aria-label={`Remove ${source.name}`}
                    title={`Remove ${source.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      removeSource(source.id);
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </article>
              ))}
            </div>
          </aside>

          <section className="merge-pages card" aria-labelledby="merge-order-heading">
            <div className="merge-toolbar">
              <div className="merge-toolbar__title">
                <h2 id="merge-order-heading" className="visually-hidden">Page order</h2>
                <span className="count-badge">{orderMode === 'documents' ? sources.length : pages.length}</span>
              </div>
              <div className="merge-toolbar__tools">
                <Segmented
                  label="Reorder mode"
                  value={orderMode}
                  onChange={(mode) => setOrderMode(mode)}
                  options={[
                    { value: 'documents', label: 'Documents', icon: 'folder_copy' },
                    { value: 'pages', label: 'Pages', icon: 'description' }
                  ]}
                />
                {orderMode === 'pages' ? (
                  <>
                    <button
                      type="button"
                      className={`chip ${selectMode ? 'chip--primary' : ''}`.trim()}
                      aria-pressed={selectMode}
                      onClick={() => setSelectionMode(!selectMode)}
                    >
                      <Icon name="checklist" />
                      Select
                    </button>
                    <div className="merge-zoom" role="group" aria-label="Thumbnail size">
                      {(Object.keys(ZOOM_ICONS) as Zoom[]).map((level) => (
                        <IconButton
                          key={level}
                          icon={ZOOM_ICONS[level]}
                          label={level === 'sm' ? 'Small thumbnails' : level === 'md' ? 'Medium thumbnails' : 'Large thumbnails'}
                          className={zoom === level ? 'is-active' : ''}
                          onClick={() => setZoom(level)}
                        />
                      ))}
                    </div>
                  </>
                ) : null}
              </div>
            </div>

            {selectMode && orderMode === 'pages' ? (
              <div className="merge-selection-bar">
                <strong>{selected.size} selected</strong>
                <div className="merge-selection-actions">
                  <button className="chip" type="button" onClick={() => handleBulk('rotate')} disabled={!selected.size}><Icon name="rotate_right" />Rotate</button>
                  <button className="chip" type="button" onClick={() => handleBulk('duplicate')} disabled={!selected.size}><Icon name="content_copy" />Duplicate</button>
                  <button className="chip" type="button" onClick={() => handleBulk('export')} disabled={!selected.size}><Icon name="download" />Export</button>
                  <button className="chip" type="button" onClick={() => handleBulk('delete')} disabled={!selected.size}><Icon name="delete" />Delete</button>
                  <button className="chip" type="button" onClick={() => handleBulk('all')}><Icon name="select_all" />Select all</button>
                  <button className="chip" type="button" onClick={() => handleBulk('clear')}><Icon name="clear_all" />Clear</button>
                </div>
                <button type="button" className="btn btn--text btn--sm" onClick={() => setSelectionMode(false)}>Done</button>
              </div>
            ) : null}

            <div className="merge-pages-scroll">
              {orderMode === 'pages' ? (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                  <SortableContext items={pages.map((page) => page.id)} strategy={rectSortingStrategy}>
                    <div className="merge-page-grid" data-zoom={zoom}>
                      {pages.map((page, index) => (
                        <div key={page.id} data-page-id={page.id}>
                          <PageCard
                            page={page}
                            index={index}
                            source={page.sourceId === 'blank' ? null : sourceMap.get(page.sourceId) ?? null}
                            selected={selected.has(page.id)}
                            selectMode={selectMode}
                            previewing={previewId === page.id}
                            menuOpen={menuId === page.id}
                            onOpen={() => setPreviewId(page.id)}
                            onToggle={(event) => toggleSelect(page.id, event)}
                            onMenu={() => setMenuId((current) => current === page.id ? null : page.id)}
                            onAction={(action) => applyPageAction(page.id, action)}
                          />
                        </div>
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              ) : (
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                  <SortableContext items={documentsInOrder.map((item) => item.source.id)} strategy={verticalListSortingStrategy}>
                    <div className="merge-doc-list">
                      {documentsInOrder.map(({ source, cover }, index) => (
                        <DocumentCard
                          key={source.id}
                          source={source}
                          cover={cover}
                          index={index}
                          onOpenPage={(pageId) => setPreviewId(pageId)}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              )}
            </div>
          </section>
        </div>
      )}

      {hasPages ? (
        <div className="merge-dock" role="toolbar" aria-label="Merge actions">
          <div className="merge-dock__left">
            <span className="merge-dock__stack" aria-hidden="true"><i /><i /><i /></span>
            <span className="merge-dock__copy">
              <strong>{pages.length} {plural(pages.length, 'page')}</strong>
            </span>
          </div>
          <div className="merge-dock__right">
            <button
              type="button"
              className={`icon-btn merge-numbers ${numbers ? 'is-active' : ''}`.trim()}
              aria-label="Page numbers"
              aria-pressed={numbers}
              title="Page numbers"
              onClick={() => setNumbers(!numbers)}
            >
              <Icon name="format_list_numbered" />
            </button>
            <button type="button" className="btn btn--merge btn--lg" onClick={() => void startMerge()} disabled={merging || importing}>
              <Icon name="merge" />
              {merging ? 'Merging…' : 'Merge'}
              <Icon name="arrow_forward" />
            </button>
          </div>
        </div>
      ) : null}

      {task ? (
        <div className="task-capsule" role="status" aria-live="polite">
          <span className="task-capsule__icon"><Icon name="auto_awesome" /></span>
          <div className="task-capsule__copy">
            <strong>{task.title}</strong>
            <span>{task.detail}</span>
            <ProgressBar value={task.pct} label="Preparing documents" />
          </div>
          <span className="task-capsule__pct">{Math.round(task.pct)}%</span>
        </div>
      ) : null}

      {draggingFiles ? (
        <div className="file-drop-overlay" aria-hidden="true">
          <div className="file-drop-overlay__card">
            <span className="dropzone__icon"><Icon name="file_download" /></span>
            <strong>Drop to add files</strong>
            <span>PDF · DOCX · images</span>
          </div>
        </div>
      ) : null}

      <MergePreview
        open={!!previewPage}
        page={previewPage}
        source={previewSource}
        index={previewIndex}
        total={previewTotal}
        onClose={() => setPreviewId(null)}
        onPrev={() => navigatePreview(-1)}
        onNext={() => navigatePreview(1)}
        onRotate={rotatePreview}
      />

      <Modal open={!!progress} onClose={requestMergeCancel} label="Merge progress">
        {progress ? (
          <div className="merge-progress">
            <ProgressRing value={progress.pct} label="Merge progress" />
            <h2>{progress.title}</h2>
            <p>{progress.detail}</p>
            <ProgressBar value={progress.pct} label="Merge progress" />
            <button type="button" className="btn btn--text btn--sm" onClick={requestMergeCancel} disabled={progress.canceling}>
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
                <span className="eyebrow">SOMETHING SNAGGED</span>
                <h2>{errorInfo.title}</h2>
              </div>
              <span className="modal__icon modal__icon--error" style={{ margin: 0 }}><Icon name="error" /></span>
            </div>
            <div className="modal__body">
              <p className="modal__copy">{errorInfo.message}</p>
            </div>
            <div className="modal__foot">
              <button className="btn btn--filled" type="button" onClick={() => setErrorInfo(null)}>Got it</button>
            </div>
          </>
        ) : null}
      </Modal>

      <Modal open={resultOpen && !!result} onClose={() => setResultOpen(false)} label="Merge complete">
        {result ? (
          <>
            <button type="button" className="icon-btn merge-result__close" aria-label="Close result" onClick={() => setResultOpen(false)}>
              <Icon name="close" />
            </button>
            <div className="merge-result__hero">
              <div className="merge-result__art" aria-hidden="true">
                <span className="confetti c1" /><span className="confetti c2" /><span className="confetti c3" />
                <span className="confetti c4" /><span className="confetti c5" /><span className="confetti c6" />
                <span className="merge-result__check"><Icon name="check" filled /></span>
              </div>
              <h2>Ready.</h2>
            </div>
            <div className="modal__body merge-result__body">
              <div className="stats">
                <div className="stat"><b>{result.pages}</b><span>pages</span></div>
                <div className="stat"><b>{formatBytes(result.size)}</b><span>size</span></div>
                <div className="stat"><b>{formatDuration(result.elapsed)}</b><span>time</span></div>
              </div>
              {result.imagesCompressed > 0 ? (
                <p className="banner banner--success" style={{ marginTop: 12 }}>
                  <Icon name="compress" />
                  {result.imagesCompressed} {result.imagesCompressed === 1 ? 'image' : 'images'} optimized
                </p>
              ) : null}
              <label className="field merge-result__name">
                <span className="field__label">File name</span>
                <span className="merge-result__input"><input className="text-field" value={resultName} onChange={(event) => setResultName(event.target.value)} onBlur={() => setResultName(sanitizeBaseName(resultName, result.name))} /><span>.pdf</span></span>
              </label>
              <div className="merge-result__actions">
                <button type="button" className="btn btn--merge btn--xl" onClick={downloadResult}><Icon name="download" />Download</button>
                <button type="button" className="btn btn--outlined" onClick={() => openBlob(result.blob)}><Icon name="open_in_new" />Open</button>
              </div>
              <button type="button" className="btn btn--text" onClick={() => setResultOpen(false)}>Back</button>
            </div>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
