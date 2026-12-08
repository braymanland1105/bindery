import { useEffect, useRef, useState } from 'react';

export function useGlobalFileDrop(options: {
  enabled: boolean;
  onFiles: (files: File[]) => void;
  accept?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const onFilesRef = useRef(options.onFiles);
  onFilesRef.current = options.onFiles;
  const enabledRef = useRef(options.enabled);
  enabledRef.current = options.enabled;

  useEffect(() => {
    const hasPayload = (event: DragEvent) =>
      !!event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files');
    const isBlocked = () => !enabledRef.current || !!document.querySelector('dialog[open]');
    const onEnter = (event: DragEvent) => {
      if (!hasPayload(event) || isBlocked()) return;
      event.preventDefault();
      depth.current += 1;
      setDragging(true);
    };
    const onOver = (event: DragEvent) => {
      if (!hasPayload(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (event: DragEvent) => {
      if (!hasPayload(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    const reset = () => {
      depth.current = 0;
      setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      reset();
      if (!hasPayload(event)) return;
      event.preventDefault();
      if (isBlocked()) return;
      const target = event.target instanceof Element ? event.target.closest('.dropzone') : null;
      if (target) return;
      const files = Array.from(event.dataTransfer?.files || []).filter((file) => file && file.name);
      if (files.length) onFilesRef.current(files);
    };
    window.addEventListener('dragenter', onEnter, true);
    window.addEventListener('dragover', onOver, true);
    window.addEventListener('dragleave', onLeave, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragend', reset, true);
    return () => {
      window.removeEventListener('dragenter', onEnter, true);
      window.removeEventListener('dragover', onOver, true);
      window.removeEventListener('dragleave', onLeave, true);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('dragend', reset, true);
    };
  }, []);

  return dragging;
}

export function FileDropOverlay({ visible, label = 'Drop to add files' }: { visible: boolean; label?: string }) {
  if (!visible) return null;
  return (
    <div className="file-drop-overlay" aria-hidden="true">
      <div className="file-drop-overlay__card">
        <span className="dropzone__icon"><span className="icon">file_download</span></span>
        <strong>{label}</strong>
        <span>Files never leave this device</span>
      </div>
    </div>
  );
}
