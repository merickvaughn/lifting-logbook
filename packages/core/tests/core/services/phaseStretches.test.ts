import { dayBefore, planStretch, settingPhase, stretchHolds } from '@src/core';

// Dated stretches of a diet or training phase (#1560, #1562).
describe('settingPhase', () => {
  it('accepts a phase of its own setting, Maintenance in both', () => {
    expect(settingPhase('diet', 'cut')).toEqual({ setting: 'diet', phase: 'cut' });
    expect(settingPhase('diet', 'maintenance')).toEqual({ setting: 'diet', phase: 'maintenance' });
    expect(settingPhase('training', 'maintenance')).toEqual({ setting: 'training', phase: 'maintenance' });
  });

  it('refuses a phase of the other setting, and an unknown setting', () => {
    expect(settingPhase('diet', 'strength')).toBeUndefined();
    expect(settingPhase('training', 'cut')).toBeUndefined();
    expect(settingPhase('sleep', 'cut')).toBeUndefined();
  });
});

describe('dayBefore', () => {
  it.each([
    ['2026-04-01', '2026-03-31'],
    ['2026-01-01', '2025-12-31'],
    ['2024-03-01', '2024-02-29'],
  ])('the day before %s is %s', (date, before) => {
    expect(dayBefore(date)).toBe(before);
  });
});

describe('stretchHolds', () => {
  const cut = { startDate: '2026-01-05', endDate: '2026-03-31' };

  it('holds its start and its end', () => {
    expect(stretchHolds(cut, '2026-01-05')).toBe(true);
    expect(stretchHolds(cut, '2026-03-31')).toBe(true);
    expect(stretchHolds(cut, '2026-04-01')).toBe(false);
    expect(stretchHolds(cut, '2026-01-04')).toBe(false);
  });

  it('runs on with no end when open', () => {
    expect(stretchHolds({ startDate: '2026-01-05', endDate: null }, '2030-01-01')).toBe(true);
  });
});

describe('planStretch', () => {
  const openCut = { id: 'cut', startDate: '2026-01-05', endDate: null };

  it('ends an open stretch the day before a new later one starts', () => {
    expect(planStretch([openCut], { startDate: '2026-04-01', endDate: null })).toEqual({
      kind: 'ok',
      endOpen: { id: 'cut', endDate: '2026-03-31' },
    });
  });

  it('refuses a new stretch that starts on an open one’s start', () => {
    expect(planStretch([openCut], { startDate: '2026-01-05', endDate: null })).toEqual({
      kind: 'overlap',
      with: openCut,
    });
  });

  it('refuses a new open stretch before an existing one, which it would run into', () => {
    expect(planStretch([openCut], { startDate: '2025-12-01', endDate: null })).toEqual({
      kind: 'overlap',
      with: openCut,
    });
  });

  it('allows a gap, and a stretch that ends the day before the next starts', () => {
    const closed = { id: 'a', startDate: '2026-01-05', endDate: '2026-03-31' };
    expect(planStretch([closed], { startDate: '2026-05-01', endDate: '2026-06-30' })).toEqual({ kind: 'ok' });
    expect(planStretch([closed], { startDate: '2025-12-01', endDate: '2026-01-04' })).toEqual({ kind: 'ok' });
  });

  it('refuses sharing even one date with a closed stretch', () => {
    const closed = { id: 'a', startDate: '2026-01-05', endDate: '2026-03-31' };
    expect(planStretch([closed], { startDate: '2026-03-31', endDate: null })).toEqual({ kind: 'overlap', with: closed });
  });

  it('refuses an end before the start', () => {
    expect(planStretch([], { startDate: '2026-04-01', endDate: '2026-03-31' })).toEqual({ kind: 'end-before-start' });
  });

  it('when auto-ending would still leave an overlap with a later stretch, refuses', () => {
    const later = { id: 'later', startDate: '2026-06-01', endDate: '2026-06-30' };
    expect(planStretch([openCut, later], { startDate: '2026-04-01', endDate: null })).toEqual({
      kind: 'overlap',
      with: later,
    });
  });

  it('checks a change against the others but never auto-ends one', () => {
    const bulk = { id: 'bulk', startDate: '2026-04-01', endDate: null };
    const cut = { id: 'cut', startDate: '2026-01-05', endDate: '2026-03-31' };
    // Moving the closed cut's end into the bulk overlaps; the bulk is not cut short.
    expect(planStretch([cut, bulk], { startDate: '2026-01-05', endDate: '2026-04-10' }, 'cut')).toEqual({
      kind: 'overlap',
      with: bulk,
    });
    // A change compares against the others, not itself.
    expect(planStretch([cut, bulk], { startDate: '2026-01-01', endDate: '2026-03-31' }, 'cut')).toEqual({ kind: 'ok' });
  });
});
