// Realtime for the plot-booking map: the unauthenticated /public-layout socket
// namespace, the same connection the legacy plot viewer uses.
//
// WHY /public-layout and no `auth` option: the default namespace is guarded by a
// JWT, and the legacy viewer once connected there without a token and was
// rejected on every handshake, so live status silently fell back to polling
// (see plot-layout.tsx). /public-layout takes `join {slug}`, needs no token and
// must not receive one. Owner-side booking events travel on the default
// namespace and are handled by the screen through getSocket().
import Constants from 'expo-constants';
import { io, Socket } from 'socket.io-client';
import { API_URL } from './api';
import type { PlotMapStatusEvent } from '../types/plotmap';

const DEFAULT_API_URL = 'https://sales-website-backend-624770114041.asia-south1.run.app/api';

/**
 * Socket.IO origin (scheme + host, no /api path).
 *
 * Previous behaviour: `new URL(API_URL).origin` with a `.replace` fallback, all
 * run from the Plot Map's mount effect. In the Hermes release bundle (vc19) this
 * threw "undefined is not a function" at socketOrigin, nothing caught it, and the
 * error boundary replaced the whole map. React Native's URL polyfill is partial
 * (`origin` is not reliably implemented) and the fallback assumed API_URL was a
 * string. Now it is plain string work with no URL class, and every input is
 * type-checked, so it always returns a string.
 */
export function deriveSocketOrigin(socketUrl?: unknown, apiUrl?: unknown): string {
  const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const explicit = clean(socketUrl);
  if (explicit) return explicit.replace(/\/+$/, '');
  const api = clean(apiUrl) || DEFAULT_API_URL;
  const m = /^(https?:\/\/[^/?#]+)/i.exec(api);
  return m ? m[1] : DEFAULT_API_URL.replace(/\/api\/?$/, '');
}

function socketOrigin(): string {
  const extra = (((Constants as any)?.expoConfig?.extra) ?? {}) as { socketUrl?: unknown };
  return deriveSocketOrigin(extra.socketUrl, API_URL);
}

export type PlotMapSocketHandlers = {
  onStatus: (ev: PlotMapStatusEvent) => void;
  onLayout: (ev: { layoutId: string; version: number }) => void;
  /** Socket is down: the caller relies on its 30 s poll (it always runs anyway). */
  onDown?: () => void;
};

/**
 * Returns a disposer. Failures are silent: polling alone is sufficient (addendum 8.1 rule 4).
 * A socket problem must never take the map down (the vc19 crash): any throw while
 * connecting degrades to polling only and returns a no-op disposer.
 */
export function connectPlotMapSocket(slug: string, h: PlotMapSocketHandlers): () => void {
  try {
    return connectUnsafe(slug, h);
  } catch (e) {
    console.warn('[plotmap] live updates unavailable, polling only', e);
    try { h.onDown?.(); } catch { /* ignore */ }
    return () => {};
  }
}

function connectUnsafe(slug: string, h: PlotMapSocketHandlers): () => void {
  const sock: Socket = io(`${socketOrigin()}/public-layout`, {
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    withCredentials: false,
    autoConnect: true,
  } as any);

  sock.on('connect', () => {
    (sock as any).emit('join', { slug }, () => { /* ack ignored: polling covers a refused join */ });
  });
  sock.on('plotmap_status', (ev: PlotMapStatusEvent) => h.onStatus(ev));
  sock.on('plotmap_layout', (ev: { layoutId: string; version: number }) => h.onLayout(ev));
  sock.on('disconnect', () => h.onDown?.());
  sock.on('connect_error', () => h.onDown?.());

  return () => {
    try {
      sock.removeAllListeners();
      sock.disconnect();
    } catch { /* already gone */ }
  };
}
