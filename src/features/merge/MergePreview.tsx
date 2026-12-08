import { useEffect, useRef, useState } from 'react';
import type { PreviewPage, PreviewSource } from '../../lib/previewTypes';
import { Icon, IconButton, Modal } from '../../components/ui';
import { renderPdfPage } from '../../lib/pdfjs';

const ZOOM = [1, 1.42, 2];

export function MergePreview({
  open,
  page,
  source,
  index,
  total,
  onClose,
  onPrev,
  onNext,
  onRotate
}: {
  open: boolean;
  page: PreviewPage | null;
  source: PreviewSource | null;
  index: number;
  total: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRotate?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const tokenRef = useRef(0);

  useEffect(() => {
    if (open) setZoom(0);
  }, [open, page?.id]);

  useEffect(() => {
    if (!open || !page) return;
    const token = ++tokenRef.current;
    setLoading(true);
    setError('');
    const canvas = canvasRef.current;
    if (!canvas) return;
    const drawBlank = () => {
      const displayW = page.rotation % 180 === 0 ? page.width : page.height;
      const displayH = page.rotation % 180 === 0 ? page.height : page.width;
      const width = 1400;
      canvas.width = width;
      canvas.height = Math.round((width * displayH) / Math.max(1, displayW));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      setLoading(false);
    };
    if (page.blank || page.sourceId === 'blank') {
      drawBlank();
      return;
    }
    if (!source) {
      setError('This page is no longer available.');
      setLoading(false);
      return;
    }
    const renderWidth = Math.min(2600, zoom === 0 ? 2000 : 1800 * ZOOM[zoom]);
    renderPdfPage(source.pdfjsDoc, page.srcIndex, page.rotation, renderWidth, { maxScale: 6 })
      .then((rendered) => {
        if (token !== tokenRef.current) return;
        canvas.width = rendered.canvas.width;
        canvas.height = rendered.canvas.height;
        const context = canvas.getContext('2d');
        if (context) context.drawImage(rendered.canvas, 0, 0);
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
        setLoading(false);
      })
      .catch((err) => {
        if (token !== tokenRef.current) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : 'This page could not be rendered.');
      });
    return () => {
      tokenRef.current += 1;
    };
  }, [open, page, source, zoom]);

  const sourceLabel = page?.blank || page?.sourceId === 'blank'
    ? 'Blank page'
    : source
      ? `Source page ${(page?.srcIndex ?? 0) + 1}`
      : 'Page preview';

  const zoomStyle =
    zoom === 0
      ? ({ width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '100%' } as const)
      : ({ width: `${ZOOM[zoom] * 100}%`, height: 'auto', maxWidth: 'none', maxHeight: 'none' } as const);

  return (
    <Modal open={open} onClose={onClose} label="Page preview" className="modal--preview">
      <div className="preview-shell" onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          onPrev();
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          onNext();
        } else if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          setZoom((current) => Math.min(ZOOM.length - 1, current + 1));
        } else if (event.key === '-') {
          event.preventDefault();
          setZoom((current) => Math.max(0, current - 1));
        }
      }}>
        <div className="preview-head">
          <div className="preview-file">
            <span className="icon-badge" style={{ background: 'rgba(255,255,255,.1)', color: '#fff' }}>
              <Icon name={page?.blank || page?.sourceId === 'blank' ? 'note_add' : source ? (source.kind === 'pdf' ? 'picture_as_pdf' : source.kind === 'docx' ? 'description' : 'image') : 'description'} />
            </span>
            <span className="preview-file__copy">
              <strong>{source?.name ?? 'Page preview'}</strong>
              <span>{sourceLabel}</span>
            </span>
          </div>
          <div className="preview-tools">
            {onRotate ? <IconButton icon="rotate_right" label="Rotate this page 90 degrees" onClick={onRotate} /> : null}
            <IconButton icon="close" label="Close preview" onClick={onClose} />
          </div>
        </div>
        <div className="preview-stage">
          <button type="button" className="icon-btn preview-arrow prev" aria-label="Previous page" onClick={onPrev} disabled={index <= 0}>
            <Icon name="chevron_left" />
          </button>
          <div className="preview-scroll" ref={(element) => {
            if (!element) return;
            // Native focus helps the key handler receive arrow keys.
            if (open) element.tabIndex = 0;
          }}>
            {loading ? (
              <div className="preview-loader"><span className="spinner" /><span>Rendering page…</span></div>
            ) : null}
            {error ? <div className="preview-loader"><Icon name="broken_image" /><span>{error}</span></div> : null}
            <canvas ref={canvasRef} style={{ ...zoomStyle, opacity: loading || error ? 0 : 1 }} />
          </div>
          <button type="button" className="icon-btn preview-arrow next" aria-label="Next page" onClick={onNext} disabled={index >= total - 1}>
            <Icon name="chevron_right" />
          </button>
        </div>
        <div className="preview-foot">
          <span className="preview-counter">Page {index + 1} of {total}</span>
          <div className="preview-zoom" role="group" aria-label="Preview zoom">
            <IconButton icon="remove" label="Zoom out" onClick={() => setZoom((current) => Math.max(0, current - 1))} disabled={zoom === 0} />
            <span>{zoom === 0 ? 'Fit' : `${Math.round(ZOOM[zoom] * 100)}%`}</span>
            <IconButton icon="add" label="Zoom in" onClick={() => setZoom((current) => Math.min(ZOOM.length - 1, current + 1))} disabled={zoom === ZOOM.length - 1} />
          </div>
        </div>
      </div>
    </Modal>
  );
}
