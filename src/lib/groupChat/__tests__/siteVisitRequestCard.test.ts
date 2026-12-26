import { formatClockTime, formatRequestDay, isRoomPicker, parseClockTime, siteVisitRequestView } from '../siteVisitRequestCard';

const base = {
  request: 'r1', audience: 'builder' as const, project: 'p1', projectName: 'Skyline',
  requesterId: 'u1', requesterName: 'Ravi', scheduledFor: '2026-12-30T00:00:00.000Z', scheduledTime: '11:00 AM',
  status: 'pending' as const,
};

describe('formatClockTime / parseClockTime', () => {
  it('formats a Date as 12-hour text with AM/PM', () => {
    expect(formatClockTime(new Date(2026, 11, 30, 11, 0))).toBe('11:00 AM');
    expect(formatClockTime(new Date(2026, 11, 30, 0, 5))).toBe('12:05 AM');
    expect(formatClockTime(new Date(2026, 11, 30, 12, 0))).toBe('12:00 PM');
    expect(formatClockTime(new Date(2026, 11, 30, 21, 30))).toBe('9:30 PM');
  });

  it('parses it back, and returns null for text it cannot read', () => {
    const d = parseClockTime('9:30 PM', new Date(2026, 11, 30))!;
    expect([d.getHours(), d.getMinutes()]).toEqual([21, 30]);
    const noon = parseClockTime('12:00 AM', new Date(2026, 11, 30))!;
    expect(noon.getHours()).toBe(0);
    expect(parseClockTime('soon')).toBeNull();
    expect(parseClockTime('')).toBeNull();
    expect(parseClockTime(undefined)).toBeNull();
  });
});

describe('formatRequestDay', () => {
  it('formats an ISO day and returns empty for junk', () => {
    expect(formatRequestDay('2026-12-30T00:00:00.000Z')).toBe('30 Dec 2026');
    expect(formatRequestDay('2026-01-05')).toBe('5 Jan 2026');
    expect(formatRequestDay('x')).toBe('');
    expect(formatRequestDay('2026-13-01')).toBe('');
  });
});

describe('siteVisitRequestView', () => {
  it('shows a pending request with the Accept button only for a Picker', () => {
    const asPicker = siteVisitRequestView(base, true, 'picker1')!;
    expect(asPicker.showAccept).toBe(true);
    expect(asPicker.tag).toBe('Site visit booked');
    expect(asPicker.headline).toBe('Ravi booked a site visit');
    expect(asPicker.when).toBe('30 Dec 2026, 11:00 AM');
    expect(siteVisitRequestView(base, false, 'plain')!.showAccept).toBe(false);
  });

  it('labels the property-group card as a request', () => {
    expect(siteVisitRequestView({ ...base, audience: 'project' }, false)!.tag).toBe('Site visit request');
  });

  it('says You for the requester, and never offers them Accept even if they are a Picker', () => {
    const own = siteVisitRequestView(base, true, 'u1')!;
    expect(own.headline).toBe('You booked a site visit');
    expect(own.showAccept).toBe(false);
  });

  it('shows who accepted and hides Accept once accepted', () => {
    const v = siteVisitRequestView({ ...base, status: 'accepted', acceptedByName: 'Pooja' }, true, 'picker1')!;
    expect(v.accepted).toBe(true);
    expect(v.tag).toBe('Site visit accepted');
    expect(v.acceptedLine).toBe('Accepted by Pooja');
    expect(v.showAccept).toBe(false);
    expect(siteVisitRequestView({ ...base, status: 'accepted' }, false)!.acceptedLine).toBe('Accepted by a Picker');
  });

  it('returns null without a request id or a snapshot, so the text bubble is used', () => {
    expect(siteVisitRequestView(undefined, true)).toBeNull();
    expect(siteVisitRequestView({ ...base, request: '' }, true)).toBeNull();
  });
});

describe('isRoomPicker', () => {
  const members = [
    { user: { id: 'a' }, groupRole: 'picker/site_visit' },
    { user: { id: 'b' }, groupRole: 'support_team' },
    { user: { id: 'c' }, groupRole: null },
  ];
  it('is true only for the Picker role', () => {
    expect(isRoomPicker(members, 'a')).toBe(true);
    expect(isRoomPicker(members, 'b')).toBe(false);
    expect(isRoomPicker(members, 'c')).toBe(false);
    expect(isRoomPicker(members, undefined)).toBe(false);
    expect(isRoomPicker(undefined, 'a')).toBe(false);
  });
  it('lets a role change made in this session win', () => {
    expect(isRoomPicker(members, 'a', { a: null })).toBe(false);
    expect(isRoomPicker(members, 'b', { b: 'picker/site_visit' })).toBe(true);
  });
});
