import { GROUP_DOCUMENT_MIME_TYPES, formatFileSize, isAllowedDocumentMime, safeDocumentFileName } from '../documents';

describe('isAllowedDocumentMime', () => {
  it('accepts every listed type and ignores case/parameters', () => {
    GROUP_DOCUMENT_MIME_TYPES.forEach((m) => expect(isAllowedDocumentMime(m)).toBe(true));
    expect(isAllowedDocumentMime('TEXT/PLAIN; charset=utf-8')).toBe(true);
  });
  it('rejects others and empty values', () => {
    expect(isAllowedDocumentMime('video/mp4')).toBe(false);
    expect(isAllowedDocumentMime('application/zip')).toBe(false);
    expect(isAllowedDocumentMime('')).toBe(false);
    expect(isAllowedDocumentMime(undefined)).toBe(false);
  });
});

describe('formatFileSize', () => {
  it('formats B, KB and MB', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(340 * 1024)).toBe('340 KB');
    expect(formatFileSize(1.2 * 1024 * 1024)).toBe('1.2 MB');
  });
  it('returns 0 B for bad input', () => {
    expect(formatFileSize(undefined)).toBe('0 B');
    expect(formatFileSize(NaN)).toBe('0 B');
    expect(formatFileSize(-5)).toBe('0 B');
  });
});

describe('safeDocumentFileName', () => {
  it('strips path parts and illegal characters', () => {
    expect(safeDocumentFileName('a/b\\Sale:deed?.pdf', 'application/pdf')).toBe('Sale_deed_.pdf');
  });
  it('adds an extension from the mime type when missing', () => {
    expect(safeDocumentFileName('Brochure', 'application/pdf')).toBe('Brochure.pdf');
    expect(safeDocumentFileName('Sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('Sheet.xlsx');
  });
  it('keeps an existing extension and falls back for empty names', () => {
    expect(safeDocumentFileName('plan.png', 'application/pdf')).toBe('plan.png');
    expect(safeDocumentFileName('', 'text/csv')).toBe('document.csv');
    expect(safeDocumentFileName('..', null)).toBe('document');
  });
});
