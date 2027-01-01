// spec: requirement-349
import type { FocusBlockResponse, PhaseStretchResponse, StrengthGoalResponse } from '@lifting-logbook/types';
import { prefilledFocusBlock } from './focusSetup';
import {
  focusBlockLines,
  focusBlockRequest,
  focusLengthChoices,
  focusListHeading,
  focusRunsText,
  focusStartOptions,
  focusStartProblem,
  goalLines,
  phaseBeginOutcome,
  phaseEndsHint,
  phaseInTheWayText,
  phaseText,
  pickedFocusLength,
  trainingPhaseOn,
  triedBlockStored,
} from './nextMacrocycleSteps';

/** The phone's day format, so the texts read as the phone shows them. */
const day = (iso: string) => `<${iso}>`;

function stretch(setting: 'diet' | 'training', phase: string, startDate: string, endDate: string | null, id?: string): PhaseStretchResponse {
  return { id: id ?? `${setting}-${phase}-${startDate}`, setting, phase, startDate, endDate, createdAt: '2026-01-01T00:00:00.000Z' } as PhaseStretchResponse;
}

describe('training phase', () => {
  const hypertrophy = stretch('training', 'hypertrophy', '2026-11-02', null);
  const cut = stretch('diet', 'cut', '2026-11-01', null);

  it('finds the training phase on a date, not a diet phase', () => {
    expect(trainingPhaseOn([cut, hypertrophy], '2026-12-14')).toBe(hypertrophy);
    expect(trainingPhaseOn([cut], '2026-12-14')).toBeUndefined();
    expect(trainingPhaseOn([hypertrophy], '2026-11-01')).toBeUndefined();
  });

  it('says the phase with its dates, in the screen’s day format', () => {
    expect(phaseText(hypertrophy, day)).toBe('Hypertrophy, since <2026-11-02>');
    expect(phaseText(stretch('training', 'strength', '2026-11-02', '2026-12-31'), day)).toBe('Strength, since <2026-11-02>, until <2026-12-31>');
    expect(phaseEndsHint(hypertrophy)).toBe('Hypertrophy ends the day before.');
  });

  it('says which phase is in the way', () => {
    expect(phaseInTheWayText(stretch('training', 'peaking', '2026-12-20', '2027-01-10'), 'Mon, Dec 14', day)).toBe(
      'To begin another phase on Mon, Dec 14, first change the dates of Peaking (from <2026-12-20>, until <2027-01-10>) on Settings → Phases.',
    );
  });

  describe('Begin phase', () => {
    const base = { phase: 'strength', startDate: '2026-12-14', formatDay: day };
    const saved = stretch('training', 'strength', '2026-12-14', null, 'new');
    const ended = { ...hypertrophy, endDate: '2026-12-13' };

    it('says what it saved and the phase it ended, from the list read back', () => {
      expect(phaseBeginOutcome({ ...base, stretches: [hypertrophy], result: { ok: true, data: saved }, fresh: [ended, saved] })).toEqual({
        kind: 'saved',
        stretches: [ended, saved],
        status: 'Saved. Strength begins <2026-12-14>. Hypertrophy now ends <2026-12-13>.',
      });
    });

    it('works out what the API did when the list can’t be read back', () => {
      const outcome = phaseBeginOutcome({ ...base, stretches: [hypertrophy], result: { ok: true, data: saved }, fresh: null });
      expect(outcome).toEqual({
        kind: 'saved',
        stretches: [ended, saved],
        status: 'Saved. Strength begins <2026-12-14>. Hypertrophy now ends <2026-12-13>.',
      });
    });

    it('takes a phase found on the start date for a lost answer', () => {
      expect(phaseBeginOutcome({ ...base, stretches: [], result: null, fresh: [saved] })).toMatchObject({ kind: 'saved' });
    });

    it('names the phase in the way of a refusal, else the API’s reason', () => {
      const peaking = stretch('training', 'peaking', '2026-12-20', null);
      const refused = { ok: false as const, conflictMessage: 'It overlaps another phase.' };
      expect(phaseBeginOutcome({ ...base, stretches: [peaking], result: refused, fresh: [peaking] })).toEqual({
        kind: 'error',
        message: 'This overlaps Peaking, since <2026-12-20>. Change its dates on Settings → Phases, then come back and press Begin phase again.',
      });
      expect(phaseBeginOutcome({ ...base, stretches: [], result: refused, fresh: [] })).toEqual({
        kind: 'error',
        message: 'It overlaps another phase. Change its dates on Settings → Phases, then come back and press Begin phase again.',
      });
    });

    it('says it wasn’t saved, or that it can’t tell', () => {
      expect(phaseBeginOutcome({ ...base, stretches: [], result: null, fresh: [] })).toEqual({
        kind: 'error',
        message: 'Couldn’t save the training phase. Try again.',
      });
      expect(phaseBeginOutcome({ ...base, stretches: [], result: null, fresh: null })).toEqual({
        kind: 'error',
        message: 'Couldn’t confirm the training phase was saved. Press Begin phase again: it won’t be saved twice.',
      });
    });
  });
});

describe('focus blocks', () => {
  const block = (id: string, area: string, start: string, end: string) =>
    ({ id, area, start, end, period: 'macrocycle', align: 'custom', rangeStart: start, rangeEnd: end, priority: 1 }) as FocusBlockResponse;

  it('lists the blocks during the macrocycle with where each stands on the start date', () => {
    const blocks = [block('a', 'Shoulders', '2026-12-01', '2027-01-31'), block('b', 'Glutes', '2027-01-04', '2027-02-28'), block('c', 'Back', '2027-03-01', '2027-03-31')];
    expect(focusBlockLines(blocks, '2026-12-14', '2027-02-14', day)).toEqual([
      { id: 'a', text: 'Shoulders, Dec 1 – Jan 31', when: 'active at the start' },
      { id: 'b', text: 'Glutes, Jan 4 – Feb 28', when: 'starts <2027-01-04>' },
    ]);
  });

  it('heads the list with the macrocycle’s dates', () => {
    expect(focusListHeading('2026-12-14', '2027-02-14', day)).toBe('Focus blocks between <2026-12-14> and <2027-02-14>, the macrocycle’s last workout:');
    expect(focusListHeading('2026-12-14', null, day)).toBe('Focus blocks from <2026-12-14> on:');
  });

  it('offers the macrocycle’s start first, only while it is ahead', () => {
    expect(focusStartOptions('2026-12-21', '2026-12-14')).toEqual([
      { label: 'With the macrocycle', date: '2026-12-21' },
      { label: 'Today', date: '2026-12-14' },
    ]);
    expect(focusStartOptions('2026-12-14', '2026-12-14')).toEqual([{ label: 'Today', date: '2026-12-14' }]);
  });

  it('offers a month, a quarter and the macrocycle, and drops the macrocycle without its end', () => {
    expect(focusLengthChoices('2026-12-14', '2026-12-14', '2027-02-14').map(([p]) => p)).toEqual(['monthly', 'quarterly', 'macrocycle']);
    expect(focusLengthChoices('2026-12-14', '2026-12-14', null).map(([p]) => p)).toEqual(['monthly', 'quarterly']);
    expect(focusLengthChoices('not a date', '2026-12-14', null)).toEqual([
      ['monthly', 'A month'],
      ['quarterly', 'A quarter'],
    ]);
    expect(pickedFocusLength('macrocycle', '2027-02-14')).toEqual({ period: 'macrocycle', end: '2027-02-14' });
    expect(pickedFocusLength('macrocycle', null)).toEqual({ period: 'quarterly' });
    expect(pickedFocusLength('monthly', '2027-02-14')).toEqual({ period: 'monthly' });
  });

  it('says how long it runs, and when that is past the macrocycle', () => {
    expect(focusRunsText({ period: 'monthly' }, '2026-12-14', '2026-12-14', '2027-02-14')).toBe(
      'Runs a month from its start, on a calendar of its own.',
    );
    expect(focusRunsText({ period: 'quarterly' }, '2026-12-14', '2026-12-14', '2027-02-14')).toMatch(
      /^Runs three months from its start, on a calendar of its own\. That is past the macrocycle’s last workout, /,
    );
  });

  it('refuses a start before today, or after the macrocycle’s last workout', () => {
    expect(focusStartProblem('2026-12-13', '2026-12-14', { period: 'monthly' })).toBe('Choose a start date from today on.');
    expect(focusStartProblem('', '2026-12-14', { period: 'monthly' })).toBe('Choose a start date from today on.');
    expect(focusStartProblem('2027-03-01', '2026-12-14', { period: 'macrocycle', end: '2027-02-14' })).toMatch(
      /^Choose a start on or before the macrocycle’s last workout, /,
    );
    expect(focusStartProblem('2026-12-21', '2026-12-14', { period: 'macrocycle', end: '2027-02-14' })).toBeNull();
  });

  it('sends a macrocycle block tied to the macrocycle’s start, and others by their period', () => {
    const prefilled = prefilledFocusBlock('Shoulders', '2026-12-21', '2026-12-14');
    expect(focusBlockRequest(prefilled, { period: 'macrocycle', end: '2027-02-14' }, '2026-12-21')).toEqual({
      ...prefilled,
      period: 'macrocycle',
      macrocycleStart: '2026-12-21',
      end: '2027-02-14',
    });
    expect(focusBlockRequest(prefilled, { period: 'quarterly' }, '2026-12-21')).toEqual({ ...prefilled, period: 'quarterly' });
  });

  it('takes only a new block like the one tried for the unanswered save', () => {
    const tried = { area: 'Shoulders' as const, start: '2026-12-21', knownIds: ['old'] };
    expect(triedBlockStored([block('old', 'Shoulders', '2026-12-21', '2027-01-20')], tried)).toBe(false);
    expect(triedBlockStored([block('new', 'Shoulders', '2026-12-21', '2027-01-20')], tried)).toBe(true);
    expect(triedBlockStored([block('new', 'Glutes', '2026-12-21', '2027-01-20')], tried)).toBe(false);
  });
});

describe('strength goals', () => {
  const goals = [
    { lift: 'Squat', goalType: 'relative', ratio: 2 },
    { lift: 'Deadlift', goalType: 'absolute', target: 500, unit: 'lbs' },
  ] as StrengthGoalResponse[];

  it('puts each goal beside the max it starts from, leaving out lifts with none', () => {
    const maxes = [
      { lift: 'Squat', name: 'Squat', weight: 315 },
      { lift: 'Deadlift', name: 'Deadlift', weight: null },
      { lift: 'Bench Press', name: 'Bench Press', weight: 225 },
    ];
    expect(goalLines(goals, maxes, 'lbs')).toEqual([
      { lift: 'Squat', name: 'Squat', goal: '2× BW', from: 'starting from 315 lbs' },
      { lift: 'Deadlift', name: 'Deadlift', goal: '500 lbs', from: 'no max yet' },
    ]);
    expect(goalLines([], maxes, 'lbs')).toEqual([]);
  });
});
