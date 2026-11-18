// Upload of one plot-map source image to /files/proxy-upload with progress.
//
// WHY XHR and not fetch: fetch has no upload progress in React Native, and a
// 25 MB plan over mobile data needs a per-row percentage and a stall abort.
// Previous behaviour (api.ts uploadAndSave): fetch, no progress, no timeout.
//
// WHY the XHR result is wrapped in a Response and passed to handleResponse: so a
// 401 reaches the registered session-expired handler and a 429 gets the same
// Retry-After parsing as every other call.
import { API_URL, authHeaders, handleResponse } from './api';
import { PlotMapError, toPlotMapError } from './plotMapApi';
import type { UploadResult } from '../types/plotmapEditor';

export const STALL_MS = 60_000;

export type UploadAsset = {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
};

const extOf = (s: string | null | undefined) => {
  const m = /\.([A-Za-z0-9]+)(?:\?.*)?$/.exec(s || '');
  return m ? m[1].toLowerCase() : '';
};

/**
 * File part name + MIME. The server checks `file.mimetype` against jpeg/png/webp
 * and then the magic bytes, so the MIME must be real: the picker's mimeType when it
 * gives one, else derived from the extension. The name always ends with the
 * matching extension (a `.png` name with a jpeg type would be rejected).
 */
export function resolveUploadMeta(asset: UploadAsset): { name: string; type: string } | null {
  const ext = extOf(asset.name) || extOf(asset.uri);
  let type = (asset.mimeType || '').toLowerCase();
  if (type === 'image/jpg') type = 'image/jpeg';
  if (!type) type = ext === 'png' ? 'image/png' : 'image/jpeg';
  if (type !== 'image/png' && type !== 'image/jpeg') return null;
  const suffix = type === 'image/png' ? '.png' : '.jpg';
  const stem = (asset.name || 'plan').replace(/\.[A-Za-z0-9]+$/, '') || 'plan';
  return { name: `${stem}${suffix}`, type };
}

export type UploadHandle = { promise: Promise<UploadResult>; abort: () => void };

export function uploadPlotmapImage(opts: {
  projectId: string;
  asset: UploadAsset;
  onProgress?: (pct: number) => void;
}): UploadHandle {
  let xhrRef: XMLHttpRequest | null = null;
  let aborted = false;

  const promise = (async (): Promise<UploadResult> => {
    const meta = resolveUploadMeta(opts.asset);
    // Defensive: validatePick already blocks PDF/WebP, so a PDF can never go up as plotmap-image.
    if (!meta) throw new PlotMapError('Only PNG or JPEG', 400, 'NOT_IMAGE', null, null);

    // authHeaders() always adds Content-Type: application/json; with multipart that
    // would break the boundary RN sets itself.
    const { 'Content-Type': _ct, ...headers } = await authHeaders();
    if (aborted) throw new PlotMapError('Upload cancelled', 0, 'ABORTED', null, null);

    return new Promise<UploadResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhrRef = xhr;
      let stall: ReturnType<typeof setTimeout> | null = null;
      const arm = () => {
        if (stall) clearTimeout(stall);
        stall = setTimeout(() => {
          // Reject first: xhr.abort() fires onabort synchronously, which would otherwise win with ABORTED
          // and a stalled upload would look like the user removing the row.
          reject(new PlotMapError('Upload atak gaya', 0, 'STALL', null, null));
          try { xhr.abort(); } catch { /* already done */ }
        }, STALL_MS);
      };
      const done = () => { if (stall) clearTimeout(stall); stall = null; };

      const form = new FormData();
      form.append('file', { uri: opts.asset.uri, name: meta.name, type: meta.type } as any);
      form.append('projectId', opts.projectId);
      form.append('type', 'plotmap-image');

      xhr.open('POST', `${API_URL}/files/proxy-upload`);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      if (xhr.upload) {
        xhr.upload.onprogress = (e: any) => {
          arm();
          if (e && e.lengthComputable && e.total > 0) {
            opts.onProgress?.(Math.min(100, Math.round((e.loaded / e.total) * 100)));
          }
        };
      }
      xhr.onload = async () => {
        done();
        try {
          const retry = xhr.getResponseHeader('Retry-After');
          const res = new Response(xhr.responseText, {
            status: xhr.status,
            headers: retry != null ? { 'Retry-After': retry } : {},
          });
          const data = await handleResponse<any>(res);
          const fileKey = data?.fileKey ?? data?.key;
          if (typeof fileKey !== 'string' || !fileKey) {
            reject(new PlotMapError('Upload response galat', 502, 'BAD_RESPONSE', null, data));
            return;
          }
          resolve({
            fileKey,
            fileUrl: typeof data.fileUrl === 'string' ? data.fileUrl : undefined,
            width: typeof data.width === 'number' ? data.width : undefined,
            height: typeof data.height === 'number' ? data.height : undefined,
          });
        } catch (e) {
          reject(toPlotMapError(e));
        }
      };
      xhr.onerror = () => { done(); reject(toPlotMapError(new TypeError('Network request failed'))); };
      xhr.onabort = () => {
        done();
        reject(new PlotMapError('Upload cancelled', 0, 'ABORTED', null, null));
      };
      arm();
      xhr.send(form as any);
    });
  })();

  return {
    promise,
    abort: () => {
      aborted = true;
      try { xhrRef?.abort(); } catch { /* nothing in flight */ }
    },
  };
}
