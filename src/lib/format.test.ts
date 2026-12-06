import { describe, expect, it } from 'vitest';
import { formatBytes, sanitizeBaseName, stripExtension } from './format';

describe('format helpers', () => {
  it('formats sizes with sensible units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(3.5 * 1024 * 1024)).toBe('3.5 MB');
  });

  it('strips a single extension', () => {
    expect(stripExtension('report.final.docx')).toBe('report.final');
    expect(stripExtension('no-extension')).toBe('no-extension');
  });

  it('sanitizes download names and protects reserved names', () => {
    expect(sanitizeBaseName('My: report?.pdf')).toBe('My- report-');
    expect(sanitizeBaseName('CON')).toBe('Bindery CON');
    expect(sanitizeBaseName('   ')).toBe('Document');
  });
});
