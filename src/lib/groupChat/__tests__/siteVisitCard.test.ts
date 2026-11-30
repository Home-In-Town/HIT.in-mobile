import {
  firstNameOnly, formatVisitDay, scheduleOutcomeNotice, siteVisitCardView, validateVisitSchedule,
} from '../siteVisitCard';
import { canScheduleSiteVisit } from '../rooms';

const sv = (over: any = {}): any => ({
  visit: 'v1', kind: 'arrived', project: 'p1', projectName: 'Green Valley', leadName: 'Ravi', performedByName: 'Amit', ...over,
});

describe('siteVisitCardView', () => {
  it('scheduled: date and time, first name only', () => {
    const v = siteVisitCardView(sv({ kind: 'scheduled', leadName: 'Ravi Kumar Sharma', scheduledFor: '2026-11-12T00:00:00.000Z', scheduledTime: '11:00 AM' }))!;
    expect(v.tag).toBe('Site visit scheduled');
    expect(v.tone).toBe('info');
    expect(v.when).toBe('12 Nov 2026 · 11:00 AM');
    expect(v.sub).toBe('with Ravi · by Amit');
    expect(v.project).toBe('Green Valley');
  });
  it('scheduled without a date still renders', () => {
    const v = siteVisitCardView(sv({ kind: 'scheduled' }))!;
    expect(v.when).toBe('');
    expect(v.accessibility).not.toContain(' on ');
  });
  it('arrived', () => {
    const v = siteVisitCardView(sv())!;
    expect(v).toMatchObject({ tag: 'Arrived on site', tone: 'progress', dwell: '' });
  });
  it('completed: dwell shown only when measured (0 is a real value, undefined is not)', () => {
    expect(siteVisitCardView(sv({ kind: 'completed', dwellMinutes: 42 }))!.dwell).toBe('42 min on site');
    expect(siteVisitCardView(sv({ kind: 'completed', dwellMinutes: 0 }))!.dwell).toBe('0 min on site');
    expect(siteVisitCardView(sv({ kind: 'completed' }))!.dwell).toBe('');
    expect(siteVisitCardView(sv({ kind: 'completed' }))!.tone).toBe('done');
  });
  it('cancelled', () => {
    expect(siteVisitCardView(sv({ kind: 'cancelled' }))).toMatchObject({ tag: 'Site visit cancelled', tone: 'cancelled' });
  });
  it('unknown kind or missing snapshot returns null so the bubble falls back to the text', () => {
    expect(siteVisitCardView(sv({ kind: 'rescheduled' }))).toBeNull();
    expect(siteVisitCardView(undefined)).toBeNull();
    expect(siteVisitCardView(null)).toBeNull();
  });
  it('old cards that stored a full name are still shown as a first name', () => {
    expect(siteVisitCardView(sv({ leadName: 'Sunita Patil' }))!.sub).toBe('with Sunita · by Amit');
  });
  it('missing names and project fall back to plain words', () => {
    const v = siteVisitCardView(sv({ leadName: '', performedByName: '', projectName: '' }))!;
    expect(v.sub).toBe('with a client');
    expect(v.project).toBe('the site');
  });
});

describe('small formatters', () => {
  it('firstNameOnly', () => {
    expect(firstNameOnly('  Ravi   Kumar ')).toBe('Ravi');
    expect(firstNameOnly('')).toBe('a client');
    expect(firstNameOnly(null)).toBe('a client');
  });
  it('formatVisitDay', () => {
    expect(formatVisitDay('2026-01-05')).toBe('5 Jan 2026');
    expect(formatVisitDay('2026-13-05')).toBe('');
    expect(formatVisitDay('garbage')).toBe('');
    expect(formatVisitDay(undefined)).toBe('');
  });
});

describe('scheduleOutcomeNotice', () => {
  it('posted card = success', () => {
    expect(scheduleOutcomeNotice({ created: true, groupCard: { posted: true, reason: null } }).type).toBe('success');
  });
  it('older server with no groupCard is not reported as a failure', () => {
    expect(scheduleOutcomeNotice({ created: true }).type).toBe('success');
  });
  it('not a member: says so, never auto-adds', () => {
    const n = scheduleOutcomeNotice({ created: true, groupCard: { posted: false, reason: 'NOT_MEMBER' } });
    expect(n.type).toBe('info');
    expect(n.text).toMatch(/not a member/i);
  });
  it('no project room', () => {
    expect(scheduleOutcomeNotice({ created: true, groupCard: { posted: false, reason: 'NO_PROJECT_ROOM' } }).text).toMatch(/no group/i);
  });
  it('an already-open visit posts no second card', () => {
    const n = scheduleOutcomeNotice({ created: false, groupCard: { posted: false, reason: 'EXISTING_VISIT' } });
    expect(n.text).toMatch(/already open/i);
  });
  it('other failures get a generic notice', () => {
    expect(scheduleOutcomeNotice({ created: true, groupCard: { posted: false, reason: 'ERROR' } }).text).toMatch(/could not be posted/i);
  });
});

describe('validateVisitSchedule', () => {
  it('accepts a real date and a time', () => {
    expect(validateVisitSchedule('2026-11-12', '11:00 AM')).toBeNull();
  });
  it('rejects bad formats, impossible days and an empty time', () => {
    expect(validateVisitSchedule('12-11-2026', '11:00')).not.toBeNull();
    expect(validateVisitSchedule('2026-02-30', '11:00')).not.toBeNull();
    expect(validateVisitSchedule('2026-11-12', '  ')).not.toBeNull();
    expect(validateVisitSchedule('', '')).not.toBeNull();
  });
});

describe('canScheduleSiteVisit (project rooms only)', () => {
  const room = (over: any): any => ({ id: 'r', roomType: 'project', project: { id: 'p1' }, ...over });
  it('project room with a project id', () => {
    expect(canScheduleSiteVisit(room({}))).toBe(true);
  });
  it('not for builder, area or universal rooms, the AI room, or a room with no project', () => {
    expect(canScheduleSiteVisit(room({ roomType: 'builder' }))).toBe(false);
    expect(canScheduleSiteVisit(room({ roomType: 'area' }))).toBe(false);
    expect(canScheduleSiteVisit(room({ isUniversal: true }))).toBe(false);
    expect(canScheduleSiteVisit(room({}), true)).toBe(false);
    expect(canScheduleSiteVisit(room({ project: undefined }))).toBe(false);
    expect(canScheduleSiteVisit(null)).toBe(false);
  });
});
