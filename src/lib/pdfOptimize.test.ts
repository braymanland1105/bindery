import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { savePdfWithoutMetadata } from './pdfOptimize';

describe('PDF metadata stripping', () => {
  it('writes no document-info fields', async () => {
    const doc = await PDFDocument.create();
    doc.setTitle('Secret title');
    doc.setAuthor('Secret author');
    doc.setSubject('Secret subject');
    doc.addPage([595, 842]);
    const bytes = await savePdfWithoutMetadata(doc);
    const reloaded = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(reloaded.getTitle()).toBeUndefined();
    expect(reloaded.getAuthor()).toBeUndefined();
    expect(reloaded.getSubject()).toBeUndefined();
    const withInfo = reloaded as unknown as { getInfoDict: () => { keys: () => unknown[] } };
    expect(withInfo.getInfoDict().keys()).toHaveLength(0);
  });
});
