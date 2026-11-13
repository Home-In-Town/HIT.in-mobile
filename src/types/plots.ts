// Shared types for the interactive plot layout feature.
// These mirror the shapes returned by the backend's toPublicLayout / toPublicPlot
// (PlotLayoutService.js). The internal DB model uses `area` (m²); the public API
// renames it to `areaSqm` — all mobile code uses `areaSqm`.

export type PlotStatus = 'available' | 'booked' | 'sold' | 'on-hold';

export type LayoutPlot = {
  id: string;
  plotNumber: string;
  status: PlotStatus;
  facing?: 'north' | 'south' | 'east' | 'west';
  /** Area in square metres — renamed from internal `area` field by toPublicPlot */
  areaSqm: number | null;
  price?: number | null;
  path: Array<{ lat: number; lng: number }>;
  unit?: {
    corner?: string;
    dimensions?: string;
  } | null;
};

export type OverlayTransform = {
  center: { lat: number; lng: number };
  bearing: number;
  widthM: number;
  heightM: number;
};

export type LayoutOverlay = {
  imageUrl: string;
  previewUrl?: string | null;
  detailUrl?: string | null;
  transform: OverlayTransform | null;
};

export type LayoutCta = {
  buttonText?: string;
  phoneNumber?: string;
  whatsappNumber?: string;
  projectName?: string;
};

export type PublicLayout = {
  slug: string;
  projectId: string;
  projectName: string;
  priceMode: 'per-plot' | 'per-sqft' | 'hidden';
  pricePerSqFt?: number | null;
  plots: LayoutPlot[];
  overlay: LayoutOverlay | null;
  cta: LayoutCta;
};

export type PanelLines = {
  number: string | null;
  status: string | null;
  facing: string | null;
  areaSqFt: string | null;
  areaSqM: string | null;
  priceLine: string | null;
  unitCorner: string | null;
  unitDimensions: string | null;
  whatsapp: string | null;
};
