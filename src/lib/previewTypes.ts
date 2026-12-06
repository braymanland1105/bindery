import type { PDFDocumentProxy } from './pdfjs';

export type PreviewSourceKind = 'pdf' | 'docx' | 'image';

export type PreviewSource = {
  id: string;
  name: string;
  kind: PreviewSourceKind;
  pdfjsDoc: PDFDocumentProxy;
};

export type PreviewPage = {
  id: string;
  sourceId: string;
  srcIndex: number;
  rotation: number;
  width: number;
  height: number;
  blank?: boolean;
};
