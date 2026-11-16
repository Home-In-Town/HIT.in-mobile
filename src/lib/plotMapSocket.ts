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

function socketOrigin(): string {
  const extra = (Constants.expoConfig?.extra ?? {}) as { socketUrl?: string | null };
  if (extra.socketUrl) return extra.socketUrl.replace(/\/+$/, '');
  try {
    return new URL(API_URL).origin;
  } catch {
    return API_URL.replace(/\/api\/?$/, '');
  }
}

export type PlotMapSocketHandlers = {
  onStatus: (ev: PlotMapStatusEvent) => void;
  onLayout: (ev: { layoutId: string; version: number }) => void;
  /** Socket is down: the caller relies on its 30 s poll (it always runs anyway). */
  onDown?: () => void;
};

/** Returns a disposer. Failures are silent: polling alone is sufficient (addendum 8.1 rule 4). */
export function connectPlotMapSocket(slug: string, h: PlotMapSocketHandlers): () => void {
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
    sock.removeAllListeners();
    sock.disconnect();
  };
}
