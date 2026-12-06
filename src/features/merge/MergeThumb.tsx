import { useEffect, useRef, useState } from 'react';
import type { PreviewPage, PreviewSource } from '../../lib/previewTypes';
import { cachedThumbnail, requestThumbnail } from './thumbnailQueue';
import { Icon } from '../../components/ui';

export function PageThumb({
  source,
  page,
  className = '',
  alt,
  width = 420
}: {
  source: PreviewSource | null;
  page: PreviewPage;
  className?: string;
  alt: string;
  width?: number;
}) {
  const key = source ? `${source.id}:${page.srcIndex}:${page.rotation}` : `blank:${page.width}:${page.height}:${page.rotation}`;
  const [url, setUrl] = useState(() => (page.blank || !source ? '' : cachedThumbnail(key) ?? ''));
  const [failed, setFailed] = useState(false);
  const holderRef = useRef<HTMLSpanElement>(null);
  const displayWidth = page.rotation % 180 === 0 ? page.width : page.height;
  const displayHeight = page.rotation % 180 === 0 ? page.height : page.width;
  const ratio = displayWidth && displayHeight ? displayWidth / displayHeight : 0.772;

  useEffect(() => {
    setFailed(false);
    if (page.blank || !source) {
      setUrl('');
      return;
    }
    const cached = cachedThumbnail(key);
    if (cached) {
      setUrl(cached);
      return;
    }
    setUrl('');
    let cancelled = false;
    const load = () => {
      requestThumbnail(key, source.pdfjsDoc, page.srcIndex, page.rotation, width)
        .then((result) => {
          if (!cancelled) setUrl(result);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    };
    const node = holderRef.current;
    if (!node || !('IntersectionObserver' in window)) {
      load();
      return () => {
        cancelled = true;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: '500px 0px', threshold: 0.01 }
    );
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [key, page.blank, page.srcIndex, page.rotation, source, width]);

  return (
    <span
      className={`merge-thumb ${page.blank || !source ? 'merge-thumb--blank' : ''} ${className}`.trim()}
      style={{ aspectRatio: String(ratio) }}
      ref={holderRef}
      data-page-thumb={key}
    >
      {page.blank || !source ? (
        <span className="merge-thumb__blank">
          <Icon name="note_add" />
        </span>
      ) : url ? (
        <img src={url} alt={alt} draggable={false} />
      ) : failed ? (
        <span className="merge-thumb__blank merge-thumb__blank--error">
          <Icon name="broken_image" />
        </span>
      ) : (
        <span className="merge-thumb__skeleton skeleton" />
      )}
    </span>
  );
}
