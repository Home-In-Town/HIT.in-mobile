import { buildThreadRows, dateLabelFor, rowIndexOfMessage } from '../threadRows';
import type { GroupMessage } from '../../api';

// Local-time constructor so the tests do not depend on the machine's timezone.
const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
const NOW = new Date(2026, 11, 12, 15, 0); // 12 Dec 2026, local

let n = 0;
const msg = (sender: string, createdAt: string, messageType = 'text'): GroupMessage => ({
  id: `m${++n}`,
  room: 'r',
  sender: { id: sender, name: sender, role: 'agent' },
  messageType,
  content: 'hi',
  createdAt,
} as GroupMessage);

describe('dateLabelFor', () => {
  it('labels today, yesterday and older days', () => {
    expect(dateLabelFor(new Date(2026, 11, 12, 1), NOW)).toBe('Today');
    expect(dateLabelFor(new Date(2026, 11, 11, 23), NOW)).toBe('Yesterday');
    expect(dateLabelFor(new Date(2026, 11, 10, 9), NOW)).toBe('10 Dec 2026');
  });
  it('handles the midnight boundary', () => {
    const justAfter = new Date(2026, 11, 13, 0, 1);
    expect(dateLabelFor(new Date(2026, 11, 12, 23, 59), justAfter)).toBe('Yesterday');
    expect(dateLabelFor(new Date(2026, 11, 13, 0, 0), justAfter)).toBe('Today');
  });
  it('crosses a month/year boundary for yesterday', () => {
    const jan1 = new Date(2027, 0, 1, 10);
    expect(dateLabelFor(new Date(2026, 11, 31, 20), jan1)).toBe('Yesterday');
  });
});

describe('buildThreadRows', () => {
  it('returns nothing for an empty list', () => {
    expect(buildThreadRows([], 'me', NOW)).toEqual([]);
  });

  it('puts one date row before the first message of each day', () => {
    const rows = buildThreadRows([
      msg('a', at(2026, 12, 11)),
      msg('a', at(2026, 12, 11, 13)),
      msg('a', at(2026, 12, 12)),
    ], 'me', NOW);
    expect(rows.map(r => r.kind)).toEqual(['date', 'msg', 'msg', 'date', 'msg']);
    expect(rows.filter(r => r.kind === 'date').map((r: any) => r.label)).toEqual(['Yesterday', 'Today']);
  });

  it('groups consecutive messages from one sender and marks the last of the run', () => {
    const rows = buildThreadRows([
      msg('a', at(2026, 12, 12, 10)),
      msg('a', at(2026, 12, 12, 11)),
      msg('b', at(2026, 12, 12, 12)),
    ], 'me', NOW).filter(r => r.kind === 'msg') as any[];
    expect(rows.map(r => [r.showHeader, r.isLastInRun])).toEqual([[true, false], [false, true], [true, true]]);
  });

  it('flags own messages by sender id and never treats an empty meId as me', () => {
    const rows = buildThreadRows([msg('me', at(2026, 12, 12)), msg('', at(2026, 12, 12))], 'me', NOW).filter(r => r.kind === 'msg') as any[];
    expect(rows.map(r => r.isMe)).toEqual([true, false]);
    const anon = buildThreadRows([msg('', at(2026, 12, 12))], '', NOW).filter(r => r.kind === 'msg') as any[];
    expect(anon[0].isMe).toBe(false);
  });

  it('breaks a run on a new day', () => {
    const rows = buildThreadRows([
      msg('a', at(2026, 12, 11, 23, 59)),
      msg('a', at(2026, 12, 12, 0, 1)),
    ], 'me', NOW).filter(r => r.kind === 'msg') as any[];
    expect(rows.map(r => [r.showHeader, r.isLastInRun])).toEqual([[true, true], [true, true]]);
  });

  it('breaks a run around a system message', () => {
    const rows = buildThreadRows([
      msg('a', at(2026, 12, 12, 10)),
      msg('sys', at(2026, 12, 12, 11), 'system'),
      msg('a', at(2026, 12, 12, 12)),
    ], 'me', NOW).filter(r => r.kind === 'msg') as any[];
    expect(rows.map(r => r.showHeader)).toEqual([true, true, true]);
    expect(rows[0].isLastInRun).toBe(true);
  });

  it('mixes text and inventory cards in one run', () => {
    const rows = buildThreadRows([
      msg('a', at(2026, 12, 12, 10)),
      msg('a', at(2026, 12, 12, 11), 'inventory_card'),
    ], 'me', NOW).filter(r => r.kind === 'msg') as any[];
    expect(rows.map(r => r.showHeader)).toEqual([true, false]);
  });

  it('drops hidden messages without splitting the run or leaving a row', () => {
    const hidden = msg('a', at(2026, 12, 12, 11), 'unit_update');
    const rows = buildThreadRows([
      msg('a', at(2026, 12, 12, 10)),
      hidden,
      msg('a', at(2026, 12, 12, 12)),
    ], 'me', NOW, m => m.id === hidden.id).filter(r => r.kind === 'msg') as any[];
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.showHeader)).toEqual([true, false]);
  });

  it('does not print NaN for an unparseable createdAt', () => {
    const rows = buildThreadRows([msg('a', 'not-a-date'), msg('a', at(2026, 12, 12))], 'me', NOW);
    expect(rows.filter(r => r.kind === 'date').map((r: any) => r.label)).toEqual(['Today']);
  });

  it('finds a message row index among date rows', () => {
    const target = msg('a', at(2026, 12, 12));
    const rows = buildThreadRows([msg('a', at(2026, 12, 11)), target], 'me', NOW);
    expect(rowIndexOfMessage(rows, target.id)).toBe(rows.length - 1);
    expect(rowIndexOfMessage(rows, 'missing')).toBe(-1);
  });
});
