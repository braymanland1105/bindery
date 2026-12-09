import { useRef, useState } from 'react';
import { Icon } from './ui';

export function DropZone({
  onFiles,
  accept,
  multiple = true,
  title = 'Drop files here',
  subtitle = 'or click to browse',
  tone = 'default',
  compact = false,
  disabled = false,
  inputLabel
}: {
  onFiles: (files: File[]) => void;
  accept: string;
  multiple?: boolean;
  title?: string;
  subtitle?: string;
  tone?: 'default' | 'merge' | 'word' | 'optimize' | 'impose' | 'poster';
  compact?: boolean;
  disabled?: boolean;
  inputLabel?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const openPicker = () => {
    if (disabled) return;
    if (!inputRef.current) return;
    inputRef.current.value = '';
    inputRef.current.click();
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDragging(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files || []).filter((file) => file && file.name);
    if (files.length) onFiles(files);
  };

  const toneClass = tone === 'default' ? '' : `dropzone--${tone}`;

  return (
    <div
      className={`dropzone ${toneClass} ${compact ? 'dropzone--compact' : ''} ${dragging ? 'is-dragover' : ''}`.trim()}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={inputLabel ?? `${title}. ${subtitle}`}
      aria-disabled={disabled}
      onClick={openPicker}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openPicker();
        }
      }}
      onDragEnter={(event) => {
        event.preventDefault();
        if (disabled) return;
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <span className="dropzone__icon">
        <Icon name={dragging ? 'file_download' : 'cloud_upload'} filled={dragging} />
      </span>
      <strong>{dragging ? 'Drop to add' : title}</strong>
      <span>{subtitle}</span>
      <input
        ref={inputRef}
        className="visually-hidden"
        type="file"
        accept={accept}
        multiple={multiple}
        tabIndex={-1}
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}

export function PageHead({
  title,
  icon,
  tone,
  actions
}: {
  title: string;
  icon: string;
  tone?: 'merge' | 'word' | 'optimize' | 'impose' | 'poster';
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__copy page-head__copy--simple">
        <span className={`page-head__badge ${tone ? `page-head__badge--${tone}` : ''}`.trim()}>
          <Icon name={icon} />
        </span>
        <h1 className="page-title">{title}</h1>
      </div>
      {actions ? <div className="tool-actions">{actions}</div> : null}
    </header>
  );
}
