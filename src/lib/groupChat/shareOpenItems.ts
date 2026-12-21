// Rows of the "Share & Open" list, shared by the builder-card popup.
// The property-room header builds the same list inline (GroupChatEmbedded);
// this keeps the show/hide rules for the popup in one tested place.

export type ShareOpenKey =
  | 'quotation' | 'sharePdf' | 'shareGallery' | 'shareVideos' | 'shareLink' | 'qr' | 'openMap';

export interface ShareOpenItem { key: ShareOpenKey; label: string }

export interface MapSource {
  googleMapLink?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
}

/**
 * Map target for "Open in Map". Number.isFinite, not a truthiness test:
 * latitude 0 is a real coordinate and `lat && lng` rejected it. null / '' are
 * treated as missing as well, because Number(null) is 0 and would otherwise
 * point at the Gulf of Guinea for a project with no coordinates.
 */
export function mapUrlFor(project?: MapSource | null): string {
  if (!project) return '';
  if (project.googleMapLink) return String(project.googleMapLink);
  const missing = (v: unknown) => v === null || v === undefined || v === '';
  if (missing(project.latitude) || missing(project.longitude)) return '';
  const lat = Number(project.latitude);
  const lng = Number(project.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng)
    ? `https://www.google.com/maps?q=${lat},${lng}`
    : '';
}

export function buildShareOpenItems(p: {
  brochureUrl?: string | null;
  galleryImages?: unknown[] | null;
  videos?: unknown[] | null;
  googleMapLink?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
}): ShareOpenItem[] {
  const items: ShareOpenItem[] = [{ key: 'quotation', label: 'Quotation' }];
  if (p.brochureUrl) items.push({ key: 'sharePdf', label: 'Share PDF' });
  if (p.galleryImages && p.galleryImages.length > 0) items.push({ key: 'shareGallery', label: 'Share Gallery' });
  if (p.videos && p.videos.length > 0) items.push({ key: 'shareVideos', label: 'Share Videos' });
  items.push({ key: 'shareLink', label: 'Share Property Link' });
  items.push({ key: 'qr', label: 'QR Code' });
  if (mapUrlFor(p)) items.push({ key: 'openMap', label: 'Open in Map' });
  return items;
}
