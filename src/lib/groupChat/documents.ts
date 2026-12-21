// Pure helpers for the group "Documentation" sheet (no React Native imports so
// jest can run them in the node environment).

// Mirrors the backend allowlist for POST/PUT /group-chat/rooms/:roomId/documents.
// Kept identical on purpose: the server is the authority, this list only lets the
// picker and the pre-upload check refuse a file before it is sent.
export const GROUP_DOCUMENT_MIME_TYPES: string[] = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'image/jpeg',
  'image/png',
  'image/webp',
];

const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function isAllowedDocumentMime(mime?: string | null): boolean {
  if (!mime) return false;
  return GROUP_DOCUMENT_MIME_TYPES.includes(String(mime).toLowerCase().split(';')[0].trim());
}

export function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// A name that is safe as a cache-directory file name. Document names are free text
// set by group admins (e.g. "Sale deed / 2024"), so a "/" must not become a path
// separator. When the name has no extension one is added from the mime type so the
// OS share sheet can pick an app for it.
export function safeDocumentFileName(name?: string | null, mimeType?: string | null): string {
  let base = String(name || '').split(/[\\/]/).pop() || '';
  base = base.replace(/[^\w.\- ()]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (!base) base = 'document';
  if (!/\.[A-Za-z0-9]{1,5}$/.test(base)) {
    const ext = EXT_BY_MIME[String(mimeType || '').toLowerCase().split(';')[0].trim()];
    if (ext) base = `${base}.${ext}`;
  }
  return base;
}
