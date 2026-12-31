import {
  END_SESSION_LABEL,
  RESTART_SET_LABEL,
  TIMER_PHASE_KINDS,
  WORKOUT_DONE_SPEECH,
  liftLabel,
  phaseLabel,
  phaseSpeech,
  spokenDuration,
  phaseSubLabel,
  primaryActionLabel,
  queueRowDetail,
  restNamesNextLift,
  restartSetLabel,
  signedTime,
  workoutProgressLabel,
} from '@src/core';
import type { TimerPhase, TimerPhaseKind } from '@src/core';

/**
 * The per-kind copy records are exhaustive *by type* — a kind added to
 * `TIMER_PHASE_KINDS` without an entry is a compile error. These tests are the
 * runtime companion: they iterate the same array so every kind is exercised,
 * and they pin the copy each kind actually produces.
 */
function phase(
  kind: TimerPhaseKind,
  next: Omit<NonNullable<TimerPhase['next']>, 'setIndex' | 'liftIndex'> | null = null,
): TimerPhase {
  const set =
    kind === 'activation' ?
      { type: 'activation' as const, setLabel: 'Hip Airplane', spec: '' }
    : { type: 'work' as const, setLabel: 'Set 2', spec: '5 × 225 lbs' };
  return {
    kind,
    label: kind,
    dur: 60,
    lift: 'Squat',
    set,
    setIndex: 1,
    liftIndex: 0,
    setOrdinal: 1,
    next: next && { ...next, setIndex: 2, liftIndex: 1 },
  };
}

const EVERY_KIND = TIMER_PHASE_KINDS.map((kind) => [kind] as const);

// spec: rule-329
describe('restartSetLabel (#3065)', () => {
  it('names the set it restarts, on its prep, the set and its rest', () => {
    for (const kind of ['prep', 'set', 'rest'] as const) expect(restartSetLabel(phase(kind))).toBe('Restart Set 2');
  });

  it('names no set before one begins, or with no phase', () => {
    expect(restartSetLabel(phase('activation'))).toBe(RESTART_SET_LABEL);
    expect(restartSetLabel(phase('liftChange'))).toBe(RESTART_SET_LABEL);
    expect(restartSetLabel(null)).toBe(RESTART_SET_LABEL);
  });
});

describe('phaseSubLabel', () => {
  it.each(EVERY_KIND)('produces non-empty copy for a %s phase', (kind) => {
    expect(phaseSubLabel(phase(kind))).not.toBe('');
  });

  it('names the set and its prescription for a set phase', () => {
    expect(phaseSubLabel(phase('set'))).toBe('Set 2 · 5 × 225 lbs');
  });

  // A prep lasts seconds, so it says it leads into the set rather than leaving that to be worked out (#2313).
  it('says a prep gets the lifter ready for the set it leads into', () => {
    // Non-breaking spaces keep the reps and weight on one line of the dial.
    expect(phaseSubLabel(phase('prep'))).toBe('Get ready: Set 2 · 5\xa0×\xa0225\xa0lbs');
  });

  it('names only the movement for an activation (no dangling separator)', () => {
    expect(phaseSubLabel(phase('activation'))).toBe('Hip Airplane');
  });

  it('says what a rest precedes, with its reps and weight, or that the last set is done (#1882)', () => {
    expect(phaseSubLabel(phase('rest', { lift: 'Bench', setLabel: 'Set 1', spec: '5 × 185' }))).toBe(
      'Up next: Bench · Set 1 · 5 × 185',
    );
    expect(phaseSubLabel(phase('rest'))).toBe('Last set done');
  });

  it('names what a rest precedes by its display name, not the stored lift (#1811)', () => {
    const next = { lift: 'custom-lift-7f3a', name: 'Landmine Press', setLabel: 'Set 1', spec: '5 × 95' };
    expect(phaseSubLabel(phase('rest', next))).toBe('Up next: Landmine Press · Set 1 · 5 × 95');
  });
});

describe('workoutProgressLabel (#1882)', () => {
  const ordinal = { current: 7, total: 12 };

  it('names the count as the workout’s, apart from a lift’s own set numbers', () => {
    expect(workoutProgressLabel(phase('set'), ordinal)).toBe('Workout set 7 of 12');
    expect(workoutProgressLabel(null, ordinal)).toBe('Workout set 7 of 12');
  });

  // Neither an activation nor a prep is a set of the workout, so neither is called one (#2313).
  it.each([['activation'], ['prep']] as const)('places a %s before the set it leads into', (kind) => {
    expect(workoutProgressLabel(phase(kind), ordinal)).toBe('Before workout set 7 of 12');
  });

  // Not a count: "Workout set 7 of 12 done" and "After workout set 7 of 12" both read as seven sets
  // done (#2731), so a lift's rest names the set it follows. Not "done": Previous can land on a rest
  // whose set wasn't run.
  it('names the set a rest follows', () => {
    expect(workoutProgressLabel(phase('rest'), ordinal)).toBe('After Squat Set 2');
  });

  it('places a round’s rest, and a rest-pause stage rest, in the workout', () => {
    const round = { ...phase('rest'), groupTitle: 'Superset A', round: 1, rounds: 3 };
    expect(workoutProgressLabel(round, ordinal)).toBe('After workout set 7 of 12');
    expect(workoutProgressLabel({ ...phase('rest'), stageRest: true }, ordinal)).toBe('After workout set 7 of 12');
  });
});

describe('restNamesNextLift (#1882)', () => {
  const next = { lift: 'Bench', setLabel: 'Set 1', spec: '5 × 185' };

  it('is true only for a rest that leads to another set', () => {
    expect(restNamesNextLift(phase('rest', next))).toBe(true);
    expect(restNamesNextLift(phase('rest'))).toBe(false);
    expect(restNamesNextLift(phase('set', next))).toBe(false);
  });

  it('is false for a round’s rest, which names its group', () => {
    expect(restNamesNextLift({ ...phase('rest', next), groupTitle: 'Superset A', round: 1, rounds: 3 })).toBe(false);
  });
});

describe('liftLabel', () => {
  it('shows the display name, else the stored lift (#1811)', () => {
    expect(liftLabel({ lift: 'barbell-row', name: 'Barbell Row' })).toBe('Barbell Row');
    expect(liftLabel({ lift: 'Squat' })).toBe('Squat');
  });
});

describe('queue row copy', () => {
  it('shows the prescription after a set, the movement after an activation, nothing otherwise', () => {
    expect(queueRowDetail(phase('set'))).toBe(' · 5 × 225 lbs');
    expect(queueRowDetail(phase('activation'))).toBe(' · Hip Airplane');
    expect(queueRowDetail(phase('prep'))).toBe('');
    expect(queueRowDetail(phase('rest'))).toBe('');
  });
});

describe('shared session copy', () => {
  it('signs an overrun and leaves a countdown bare', () => {
    expect(signedTime(243, true)).toBe('+4:03');
    expect(signedTime(243, false)).toBe('4:03');
  });

  it('prefixes the phase label while paused', () => {
    expect(phaseLabel(phase('rest'), true)).toBe('Paused · rest');
    expect(phaseLabel(phase('rest'), false)).toBe('rest');
  });

  it('labels the primary control by run state and phase', () => {
    expect(primaryActionLabel(false, null, false)).toBe('Start');
    // Names what it ends, so it can't be read as a set row's Skip (#2730).
    expect(primaryActionLabel(true, phase('set'), false)).toBe('End set');
    expect(primaryActionLabel(true, phase('prep'), false)).toBe('Skip prep');
    expect(primaryActionLabel(true, phase('activation'), false)).toBe('Skip activation');
    expect(primaryActionLabel(true, phase('rest'), false)).toBe('Skip rest');
    expect(primaryActionLabel(true, phase('rest'), true)).toBe('Start next set');
  });

  it('names ending a session the same way on both surfaces', () => {
    expect(END_SESSION_LABEL).toBe('End timer');
  });
});

describe('phaseSpeech (#2712)', () => {
  it.each(EVERY_KIND)('says something for a %s phase in either form', (kind) => {
    expect(phaseSpeech(phase(kind), 'name')).not.toBe('');
    expect(phaseSpeech(phase(kind), 'full')).not.toBe('');
  });

  it('says only the phase by name', () => {
    expect(phaseSpeech({ ...phase('rest'), label: 'Rest' }, 'name')).toBe('Rest');
    expect(phaseSpeech(phase('set'), 'name')).toBe('Set 2');
    expect(phaseSpeech(phase('prep'), 'name')).toBe('Get ready');
    expect(phaseSpeech(phase('activation'), 'name')).toBe('Hip Airplane');
  });

  it('says a set’s lift and its weight and reps, as a lifter says them', () => {
    expect(phaseSpeech(phase('set'), 'full')).toBe('Squat, Set 2, 225 lbs for 5');
    expect(phaseSpeech(phase('prep'), 'full')).toBe('Get ready: Squat, Set 2');
  });

  // The queue writes weight first ("120 lbs × 5", packages/view-models/src/timerPlan.ts), which a voice read
  // as "120 pounds times 5" on the Android emulator.
  it('says the queue’s weight-first prescription without “times”', () => {
    const set = (spec: string) => phaseSpeech({ ...phase('set'), set: { ...phase('set').set, spec } }, 'full');
    expect(set('120 lbs × 5')).toBe('Squat, Set 2, 120 lbs for 5');
    expect(set('120\xa0lbs\xa0×\xa05')).toBe('Squat, Set 2, 120 lbs for 5');
    expect(set('BW × AMRAP')).toBe('Squat, Set 2, BW for AMRAP');
    expect(set('5 × 225 lbs')).toBe('Squat, Set 2, 225 lbs for 5');
    expect(set('5')).toBe('Squat, Set 2, 5');
  });

  // spec: requirement-335
  it('says a rest’s length and the set it leads to, with its weight (#3396)', () => {
    const rest = { ...phase('rest', { lift: 'Bench Press', setLabel: 'Set 1', spec: '5 × 200 lbs' }), label: 'Rest', dur: 120 };
    expect(phaseSpeech(rest, 'full')).toBe('Rest, 2 minutes. Up next: Bench Press, Set 1, 200 lbs for 5');
    expect(phaseSpeech({ ...rest, next: null }, 'full')).toBe('Rest, 2 minutes');
    const unweighed = { ...phase('rest', { lift: 'Bench Press', setLabel: 'Set 1', spec: '' }), label: 'Rest', dur: 120 };
    expect(phaseSpeech(unweighed, 'full')).toBe('Rest, 2 minutes. Up next: Bench Press, Set 1');
  });

  it('says a round’s rest as plain Rest, with no length when none is left', () => {
    const round = {
      ...phase('rest'),
      label: 'Every 60 seconds: next round starts by itself',
      groupTitle: 'Circuit A',
      round: 1,
      rounds: 3,
      dur: 20,
    };
    expect(phaseSpeech(round, 'name')).toBe('Rest');
    // The round's next lift isn't named: the rest belongs to the whole round, as on screen.
    expect(phaseSpeech(round, 'full')).toBe('Rest, 20 seconds');
    expect(phaseSpeech({ ...round, dur: 0 }, 'full')).toBe('Rest');
  });

  it('says a lift by its display name', () => {
    expect(phaseSpeech({ ...phase('set'), lift: 'lift_123', name: 'Zercher Squat' }, 'full')).toBe(
      'Zercher Squat, Set 2, 225 lbs for 5',
    );
  });

  it('says a workout done', () => {
    expect(WORKOUT_DONE_SPEECH).toBe('Workout done');
  });
});

describe('spokenDuration', () => {
  it.each([
    [45, '45 seconds'],
    [1, '1 second'],
    [60, '1 minute'],
    [90, '1 minute 30 seconds'],
    [240, '4 minutes'],
    [0, '0 seconds'],
  ])('says %i s as %s', (seconds, words) => {
    expect(spokenDuration(seconds)).toBe(words);
  });
});
