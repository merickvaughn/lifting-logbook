import type { LiftRecordResponse, TrainingMaxHistoryEntryResponse } from '@lifting-logbook/types';

import { accessibleNameInApp, liftDemoLink } from './liftDemo';
import { filterLiftSets, liftDetail } from './liftDetail';

const set = (over: Partial<LiftRecordResponse> & { id: string }): LiftRecordResponse =>
  ({
    program: 'lg',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-01',
    lift: 'Squat',
    setNum: 1,
    weight: 225,
    reps: 5,
    amrap: false,
    notes: '',
    ...over,
  }) as LiftRecordResponse;
const entry = (over: Partial<TrainingMaxHistoryEntryResponse> & { id: string }): TrainingMaxHistoryEntryResponse =>
  ({ date: '2026-11-01', lift: 'Squat', weight: 250, unit: 'lbs', source: 'program', isPR: false, ...over }) as TrainingMaxHistoryEntryResponse;
const none = { maxes: [], maxHistory: [], records: [], customLifts: [] };

describe('liftDetail (#3423, moved from the web’s lift page)', () => {
  it('takes the lift’s own max, and its history and sets newest first', () => {
    const detail = liftDetail('Squat', {
      maxes: [{ lift: 'Squat', weight: 315, dateUpdated: '2026-12-01' }, { lift: 'Deadlift', weight: 405, dateUpdated: '2026-12-01' }],
      maxHistory: [entry({ id: 'a', date: '2026-10-01' }), entry({ id: 'b', date: '2026-11-01' }), entry({ id: 'x', lift: 'Deadlift' })],
      records: [set({ id: 'old', date: '2026-11-01' }), set({ id: 'new', date: '2026-12-01' }), set({ id: 'dl', lift: 'Deadlift' })],
      customLifts: [],
    });
    expect(detail?.currentMax?.weight).toBe(315);
    expect(detail?.maxHistory.map((e) => e.id)).toEqual(['b', 'a']);
    expect(detail?.sets.map((r) => r.id)).toEqual(['new', 'old']);
  });

  it('names a grouped set’s partners from every lift’s sets, by their custom names', () => {
    const detail = liftDetail('Squat', {
      ...none,
      records: [set({ id: 's', setGroup: 'g' }), set({ id: 'c', lift: 'c-7', setGroup: 'g' })],
      customLifts: [{ id: 'c-7', name: 'Landmine Press' }],
    });
    expect(detail?.partners.s).toEqual(['Landmine Press']);
  });

  it('knows a catalog lift or a live custom lift before its first set, and nothing else', () => {
    expect(liftDetail('Front Squat', none)?.name).toBe('Front Squat');
    expect(liftDetail('c-7', { ...none, customLifts: [{ id: 'c-7', name: 'Landmine Press' }] })?.name).toBe('Landmine Press');
    expect(liftDetail('c-7', { ...none, customLifts: [{ id: 'c-7', name: 'Landmine Press', archived: true }] })).toBeNull();
    expect(liftDetail('Nope', none)).toBeNull();
  });
});

describe('filterLiftSets', () => {
  const sets = [set({ id: 'light', weight: 100 }), set({ id: 'heavy', weight: 300, date: '2026-04-02' })];

  it('keeps everything while the filters are blank', () => {
    expect(filterLiftSets(sets, { minWeight: '', dateContains: '' }, 'lbs')).toHaveLength(2);
  });

  it('compares the lightest weight in the unit it is typed in', () => {
    // 100 lbs is about 45 kg, 300 lbs about 136 kg.
    expect(filterLiftSets(sets, { minWeight: '50', dateContains: '' }, 'kg').map((r) => r.id)).toEqual(['heavy']);
  });

  it('keeps the sets whose date contains the text', () => {
    expect(filterLiftSets(sets, { minWeight: '', dateContains: '2026-04' }, 'lbs').map((r) => r.id)).toEqual(['heavy']);
  });
});

describe('accessibleNameInApp', () => {
  it('drops "opens in a new tab", and only that', () => {
    const link = liftDemoLink('Landmine Press', 'https://www.instagram.com/p/form/');
    expect(link.accessibleName).toMatch(/, opens in a new tab$/);
    expect(accessibleNameInApp(link)).toBe('How to (instagram.com): Landmine Press, your video link');
  });
});
