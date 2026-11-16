// Types for the plot-booking map (contract "plotmap/1", addendum sections 7 and 8).
// These are separate from src/types/plots.ts on purpose: that file describes the
// legacy geo-referenced overlay (lat/lng paths), this one describes an image with
// normalised 0..1 polygons. Mixing them would let a legacy plot be passed to the
// new hit-test by mistake.

export type PlotKind = 'plot' | 'cp' | 'road' | 'open' | 'other';

/** Public / broker wire status. Non-owner viewers never see sold or on-hold. */
export type PublicPlotStatus = 'available' | 'booked';
/** Owner-side wire status (adds the two internal values). */
export type OwnerPlotStatus = 'available' | 'booked' | 'sold' | 'on-hold';
export type PlotWireStatus = OwnerPlotStatus;

export type BookingStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'expired'
  | 'released';

export interface PlotMapBookingSummary {
  id: string;
  status: BookingStatus;
  since: string;
  requester: { id: string; name: string; companyName?: string | null; phone: string };
}

export interface PlotMapPlot {
  id: string;
  key: string;
  number?: string | null;
  kind: PlotKind;
  /** Normalised [x, y] pairs, 0..1 of the source image. */
  poly: number[][];
  labelAt?: number[];
  area?: number | null;
  areaUnit?: 'sqm' | 'sqft' | 'sqyd' | null;
  areaApprox?: boolean;
  /** Text for non-plot kinds ("C.P.", "30 Mt Wide Road"). */
  label?: string | null;
  /** Only present when kind === 'plot'. */
  status?: PlotWireStatus;
  // Owner-side only:
  statusVersion?: number;
  pendingCount?: number;
  booking?: PlotMapBookingSummary | null;
}

export interface PlotMapViewer {
  role: 'broker' | 'owner_side';
  canRequest: boolean;
  reason: string | null;
}

export interface PlotMapMyRequest {
  bookingId: string;
  plotId: string;
  status: 'pending' | 'approved';
  createdAt: string;
  expiresAt: string;
}

export interface PlotMapCounts {
  plots: number;
  available: number;
  booked: number;
  sold?: number;
  onHold?: number;
  pending?: number;
}

export interface PlotMapPayload {
  layoutId: string;
  version: number;
  seq: number;
  project: { name: string; city: string };
  image: { url: string; w: number; h: number };
  plots: PlotMapPlot[];
  counts: PlotMapCounts;
  /** Absent on the public (E1) payload. */
  viewer?: PlotMapViewer;
  myRequests?: PlotMapMyRequest[];
}

export type PlotMapPollResponse =
  | { layoutId: string; version: number; seq: number; changed: false }
  | {
      layoutId: string;
      version: number;
      seq: number;
      changed: true;
      statuses: Record<string, PlotWireStatus>;
      pending?: Record<string, number>;
    };

export interface BookingForRequester {
  id: string;
  projectId: string;
  plotId: string;
  plotNumber: string;
  plotArea?: number | null;
  status: BookingStatus;
  note?: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string | null;
  decisionReason?: string | null;
  autoRejected?: boolean;
}

export interface BookingRequesterProfile {
  id: string;
  name: string;
  phone: string;
  role?: string;
  companyName?: string | null;
  designation?: string | null;
  reraAgentNo?: string | null;
  profilePictureUrl?: string | null;
  businessCity?: string | null;
  verified?: boolean;
  verifiedVia?: string | null;
}

export interface BookingForOwner extends BookingForRequester {
  layoutId: string;
  requester: BookingRequesterProfile;
  decidedBy?: { id: string; name: string } | null;
  events?: Array<{ at: string; by?: string | null; type: string; reason?: string | null }>;
}

export interface PlotRef {
  id: string;
  status: OwnerPlotStatus;
  statusVersion: number;
}

export type BookingListStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'expired'
  | 'released'
  | 'all';

/** Realtime `plotmap_status` payload on the /public-layout namespace. */
export interface PlotMapStatusEvent {
  layoutId: string;
  seq: number;
  changes: Array<{ id: string; status: PublicPlotStatus }>;
}
