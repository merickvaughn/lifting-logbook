// spec: requirement-348
import type { LiftingProgramSpecResponse, NextMacrocycleMax, NextMacrocycleResponse } from '@lifting-logbook/types';
import {
  NEXT_MACROCYCLE_ROWS,
  chosenMax,
  endingText,
  fixMaxesText,
  invalidMaxes,
  lengthInvalidText,
  lengthReviewText,
  maxReviewLine,
  maxSourceText,
  maxesToSend,
  nextLengthChoice,
  nextLengthHint,
  nextLengthIntro,
  nextMacrocycleRequest,
  nextStartBlocked,
  overlapText,
  overlappingWorkouts,
  previewErrorText,
  startLabel,
  storedWithoutSending,
  switchTexts,
  whichIsStale,
} from './nextMacrocycle';
import { programChoices } from './userPrograms';

const day = (iso: string) => `day ${iso}`;
const names: Record<string, string> = { '5-3-1': '5/3/1', rpt: 'RPT' };
const nameOf = (id: string) => names[id] ?? id;

const SQUAT: NextMacrocycleMax = {
  lift: 'squat',
  name: 'Squat',
  stored: 300,
  suggested: { weight: 315, source: { kind: 'recalculated', program: '5-3-1', macrocycleNum: 2 } },
  unit: 'lbs',
};
const BENCH: NextMacrocycleMax = {
  lift: 'bench-press',
  name: 'Bench Press',
  stored: 200,
  suggested: { weight: 200, source: { kind: 'stored', program: '5-3-1', date: '2026-09-01' } },
  unit: 'lbs',
};
const DEADLIFT: NextMacrocycleMax = {
  lift: 'deadlift',
  name: 'Deadlift',
  stored: 380,
  // Newer in another program than this one's own.
  suggested: { weight: 400, source: { kind: 'stored', program: 'rpt', date: '2026-10-01' } },
  unit: 'lbs',
};
const ROW: NextMacrocycleMax = { lift: 'row', name: 'Row', stored: null, suggested: null, unit: 'lbs' };
const PREVIEW: NextMacrocycleResponse = {
  program: '5-3-1',
  ending: { program: '5-3-1', macrocycleNum: 2 },
  alsoEnding: null,
  maxes: [SQUAT, BENCH, DEADLIFT, ROW],
};

describe('rows', () => {
  it('lists Review’s rows in the web’s order', () => {
    expect(NEXT_MACROCYCLE_ROWS).toEqual(['program', 'length', 'maxes', 'dates', 'phase', 'focus', 'goals']);
  });
});

describe('maxes', () => {
  it('starts each lift from what was typed, else its suggestion', () => {
    expect(chosenMax(SQUAT, {})).toBe(315);
    expect(chosenMax(SQUAT, { squat: '320' })).toBe(320);
    expect(chosenMax(SQUAT, { squat: '  ' })).toBe(315);
    expect(chosenMax(SQUAT, { squat: 'abc' })).toBeNull();
    expect(chosenMax(SQUAT, { squat: '-5' })).toBeNull();
    expect(chosenMax(ROW, {})).toBeNull();
  });

  it('finds the typed entries that aren’t a positive number', () => {
    expect(invalidMaxes(PREVIEW.maxes, { squat: 'abc', 'bench-press': '210', row: '' })).toEqual([SQUAT]);
    expect(fixMaxesText([SQUAT, ROW])).toBe('Fix the training max for Squat, Row before you start.');
  });

  it('knows what the start stores unsent: the recalculation or the program’s own, nothing on a switch', () => {
    expect(storedWithoutSending(SQUAT, false)).toBe(315);
    expect(storedWithoutSending(DEADLIFT, false)).toBe(380);
    expect(storedWithoutSending(SQUAT, true)).toBeNull();
  });

  it('sends only the maxes the start wouldn’t store anyway', () => {
    expect(maxesToSend(PREVIEW, {}, false)).toEqual([{ lift: 'deadlift', weight: 400, unit: 'lbs' }]);
    expect(maxesToSend(PREVIEW, { squat: '320', row: '95' }, false)).toEqual([
      { lift: 'squat', weight: 320, unit: 'lbs' },
      { lift: 'deadlift', weight: 400, unit: 'lbs' },
      { lift: 'row', weight: 95, unit: 'lbs' },
    ]);
    expect(maxesToSend({ ...PREVIEW, maxes: [SQUAT, BENCH] }, {}, false)).toBeUndefined();
  });

  it('sends every chosen max on a switch', () => {
    expect(maxesToSend(PREVIEW, {}, true)).toEqual([
      { lift: 'squat', weight: 315, unit: 'lbs' },
      { lift: 'bench-press', weight: 200, unit: 'lbs' },
      { lift: 'deadlift', weight: 400, unit: 'lbs' },
    ]);
  });

  it('still sends the typed maxes when the preview failed to load', () => {
    expect(maxesToSend(null, { squat: '320', bench: 'x', row: ' ' }, false)).toEqual([{ lift: 'squat', weight: 320, unit: 'lbs' }]);
    expect(maxesToSend(null, {}, false)).toBeUndefined();
  });

  it('says where each max comes from', () => {
    expect(maxSourceText(SQUAT, '5-3-1', nameOf, day)).toBe('Recalculated from your sets in Macrocycle 2');
    expect(maxSourceText(SQUAT, 'rpt', nameOf, day)).toBe('Recalculated from your sets in 5/3/1 Macrocycle 2');
    expect(maxSourceText(BENCH, '5-3-1', nameOf, day)).toBe('Your max here, set day 2026-09-01');
    expect(maxSourceText(DEADLIFT, '5-3-1', nameOf, day)).toBe('From RPT, set day 2026-10-01');
    expect(maxSourceText(ROW, '5-3-1', nameOf, day)).toBe('No training max yet: enter one');
  });

  it('gives Review each lift’s weight, what it was and why it moved', () => {
    expect(maxReviewLine(SQUAT, {}, 'Recalculated from your sets in Macrocycle 2')).toEqual({
      invalid: null,
      weight: 315,
      previous: 300,
      why: 'recalculated from your sets in Macrocycle 2',
    });
    expect(maxReviewLine(SQUAT, { squat: '330' }, 'x')).toMatchObject({ weight: 330, previous: 300, why: 'your change' });
    expect(maxReviewLine(BENCH, {}, 'x')).toMatchObject({ weight: 200, previous: null });
    expect(maxReviewLine(SQUAT, { squat: ' abc ' }, 'x')).toMatchObject({ invalid: 'abc' });
  });
});

describe('length', () => {
  const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
  const row = (week: number): LiftingProgramSpecResponse => ({
    week,
    lift: 'Squat',
    order: 1,
    offset: 0,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '0.4,0.5',
    wtDecrementPct: 0,
    activation: '',
  });
  const SPEC = [row(1), row(2)];

  it('runs the program’s own length until the lifter types another for it', () => {
    const own = nextLengthChoice(PROGRAM, SPEC, null);
    expect(own).toMatchObject({ ownWeeks: 2, stepWeeks: 2, typed: null, weeks: 2, invalid: false, changed: false });
    expect(nextLengthChoice(PROGRAM, SPEC, { program: PROGRAM, value: '3' })).toMatchObject({ weeks: 6, changed: true });
    // Typed for another program: this one starts at its own length.
    expect(nextLengthChoice(PROGRAM, SPEC, { program: 'rpt', value: '3' })).toMatchObject({ weeks: 2, changed: false });
    expect(nextLengthChoice(PROGRAM, SPEC, { program: PROGRAM, value: '0' })).toMatchObject({ weeks: 2, invalid: true, changed: false });
  });

  it('knows nothing before the spec loads', () => {
    expect(nextLengthChoice(PROGRAM, null, null)).toMatchObject({ ownWeeks: null, stepWeeks: null, weeks: null, changed: false });
  });

  it('says the length on its step and on Review', () => {
    expect(nextLengthIntro('Mine', 6, 2)).toBe(
      'Mine runs 3 mesocycles (6 weeks). Change it for this macrocycle only; your next one starts at Mine’s own length again.',
    );
    expect(nextLengthHint(6, '2026-07-13', false, 'Mine', day)).toBe('6 weeks, last workout day 2026-07-13 (Mine’s own length)');
    expect(nextLengthHint(1, null, true, 'Mine', day)).toBe('1 week');
    expect(nextLengthHint(null, null, true, 'Mine', day)).toBeNull();
    expect(
      lengthReviewText({ weeks: 8, stepWeeks: 2, ownWeeks: 6, changed: true, lastDay: '2026-08-10', programName: 'Mine' }, day),
    ).toEqual({ main: '4 mesocycles (8 weeks), last workout day 2026-08-10', note: '; Mine’s own is 3 mesocycles (6 weeks)' });
    expect(lengthReviewText({ weeks: 6, stepWeeks: 2, ownWeeks: 6, changed: false, lastDay: null, programName: 'Mine' }, day)).toEqual({
      main: '3 mesocycles (6 weeks)',
      note: ' (Mine’s own)',
    });
    expect(lengthInvalidText(' 40 ', 'mesocycles', 'Mine', 'Why.')).toBe('40 mesocycles isn’t a length Mine can run. Why.');
  });
});

describe('the request', () => {
  const base = {
    fromProgram: '5-3-1',
    program: '5-3-1',
    startDate: '2026-12-14',
    endingMacrocycleNum: 2,
    alsoEnding: null,
    trainingMaxes: undefined,
    lengthWeeks: 12,
    changedLength: false,
  };

  it('ends the macrocycle in progress and sends nothing it needn’t', () => {
    expect(nextMacrocycleRequest(base)).toEqual({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 2,
    });
  });

  it('with none in progress, expects none', () => {
    expect(nextMacrocycleRequest({ ...base, endingMacrocycleNum: null })).toEqual({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: '2026-12-14',
    });
  });

  it('sends the maxes, a changed length and, on a switch, the chosen program’s own macrocycle', () => {
    expect(
      nextMacrocycleRequest({
        ...base,
        program: 'rpt',
        alsoEnding: { program: 'rpt', macrocycleNum: 4 },
        trainingMaxes: [{ lift: 'squat', weight: 320, unit: 'lbs' }],
        changedLength: true,
      }),
    ).toEqual({
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 2,
      expectedTargetMacrocycleNum: 4,
      trainingMaxes: [{ lift: 'squat', weight: 320, unit: 'lbs' }],
      lengthWeeks: 12,
    });
    // Not a switch: the chosen program's own macrocycle is the one ending, so it isn't sent twice.
    expect(nextMacrocycleRequest({ ...base, alsoEnding: { program: '5-3-1', macrocycleNum: 4 } })).not.toHaveProperty(
      'expectedTargetMacrocycleNum',
    );
  });

  it('refuses Start while a field needs fixing, and a switch until the maxes load', () => {
    const ok = { starting: false, startDate: '2026-12-14', invalidLifts: [], lengthInvalid: false, switching: false, previewLoaded: false };
    expect(nextStartBlocked(ok)).toBe(false);
    expect(nextStartBlocked({ ...ok, starting: true })).toBe(true);
    expect(nextStartBlocked({ ...ok, startDate: '' })).toBe(true);
    expect(nextStartBlocked({ ...ok, invalidLifts: [SQUAT] })).toBe(true);
    expect(nextStartBlocked({ ...ok, lengthInvalid: true })).toBe(true);
    expect(nextStartBlocked({ ...ok, switching: true })).toBe(true);
    expect(nextStartBlocked({ ...ok, switching: true, previewLoaded: true })).toBe(false);
  });
});

describe('texts', () => {
  it('counts and names the workouts logged on or after the start date', () => {
    const logged = ['2026-12-10', '2026-12-14T09:00:00Z', '2026-12-16'];
    expect(overlappingWorkouts(logged, '2026-12-14', 2)).toBe(2);
    expect(overlappingWorkouts(logged, '2026-12-14', null)).toBe(0);
    expect(overlappingWorkouts(logged, '', 2)).toBe(0);
    expect(overlapText(0, 2)).toBe('');
    expect(overlapText(1, 2)).toBe(
      '1 workout of Macrocycle 2 is on or after this date. It stays in Macrocycle 2 unless you move it: after you start, open a workout with nothing logged and choose “Use a workout you already logged”.',
    );
    expect(overlapText(3, 2)).toMatch(/^3 workouts of Macrocycle 2 are on or after this date\. They stay .* move them:/);
  });

  it('warns what ending does', () => {
    expect(endingText(2, { completed: 10, total: 12 })).toBe(
      'This ends Macrocycle 2, with 10 of 12 workouts logged, and recalculates your training maxes from the sets you logged in it. A max that would go down stays as it is. You can’t undo this in the app.',
    );
    expect(endingText(2, undefined)).toMatch(/^This ends Macrocycle 2 and recalculates/);
  });

  it('labels Start', () => {
    const s = { starting: false, endingMacrocycleNum: 2, switching: false, programName: '5/3/1' };
    expect(startLabel(s)).toBe('End Macrocycle 2 and start the next');
    expect(startLabel({ ...s, switching: true, programName: 'RPT' })).toBe('Start RPT macrocycle');
    expect(startLabel({ ...s, endingMacrocycleNum: null })).toBe('Start 5/3/1 macrocycle');
    expect(startLabel({ ...s, starting: true })).toBe('Starting…');
  });

  it('confirms a switch', () => {
    const texts = switchTexts({
      programName: 'RPT',
      fromName: '5/3/1',
      startDay: '2026-12-14',
      ending: { program: '5-3-1', macrocycleNum: 2 },
      alsoEnding: { program: 'rpt', macrocycleNum: 4 },
      progress: { completed: 10, total: 12 },
      formatDay: day,
    });
    expect(texts).toEqual({
      heading: 'Switch to RPT?',
      intro: 'RPT becomes your active program, and its macrocycle starts on day 2026-12-14 from the training maxes you reviewed.',
      ending:
        'This ends Macrocycle 2 of 5/3/1, with 10 of 12 workouts logged, and recalculates its training maxes. 5/3/1 then has no macrocycle in progress, and you can start one there later. You can’t undo this in the app.',
      alsoEnding: 'RPT still has Macrocycle 4 in progress from when you last trained it. That ends too, and the new one follows it.',
      confirm: 'Switch and start RPT',
    });
    expect(
      switchTexts({ programName: 'RPT', fromName: '5/3/1', startDay: 'x', ending: null, alsoEnding: null, progress: undefined, formatDay: day }),
    ).toMatchObject({ ending: '5/3/1 has no macrocycle in progress, so nothing ends.', alsoEnding: null });
  });

  it('says what a failed preview means for Start', () => {
    expect(previewErrorText(true)).toBe('Your training maxes couldn’t be loaded. Load them to start this program.');
    expect(previewErrorText(false)).toBe('Your training maxes couldn’t be loaded. Starting still uses them.');
  });
});

describe('whichIsStale', () => {
  it('blames the chosen program while the ending one is as it was, else the ending one', async () => {
    const onError = jest.fn();
    expect(await whichIsStale(() => Promise.resolve(PREVIEW), 2, onError)).toBe('target');
    expect(await whichIsStale(() => Promise.resolve({ ...PREVIEW, ending: null }), 2, onError)).toBe('from');
    expect(await whichIsStale(() => Promise.resolve({ ...PREVIEW, ending: null }), null, onError)).toBe('target');
    expect(onError).not.toHaveBeenCalled();
  });

  it('can’t tell when the read fails', async () => {
    const onError = jest.fn();
    const err = new Error('offline');
    expect(await whichIsStale(() => Promise.reject(err), 2, onError)).toBe('unknown');
    expect(onError).toHaveBeenCalledWith(err);
  });
});

describe('programChoices', () => {
  it('offers the active program first, then the available catalog programs', () => {
    const choices = programChoices([], '531');
    expect(choices[0]?.id).toBe('531');
    expect(new Set(choices.map((c) => c.id)).size).toBe(choices.length);
  });
});
