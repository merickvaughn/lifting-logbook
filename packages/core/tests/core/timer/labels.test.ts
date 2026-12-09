import {
  END_SESSION_LABEL,
  TIMER_PHASE_KINDS,
  QUEUE_KIND_LABEL,
  liftLabel,
  phaseLabel,
  phaseSubLabel,
  primaryActionLabel,
  queueRowDetail,
  restNamesNextLift,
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
function phase(kind: TimerPhaseKind, next: TimerPhase['next'] = null): TimerPhase {
  const set =
    kind === 'activation' ?
      { type: 'activation' as const, setLabel: 'Hip Airplane', spec: '' }
    : { type: 'work' as const, setLabel: 'Set 2', spec: '5 × 225 lbs' };
  return { kind, label: kind, dur: 60, lift: 'Squat', set, setIndex: 1, liftIndex: 0, setOrdinal: 1, next };
}

const EVERY_KIND = TIMER_PHASE_KINDS.map((kind) => [kind] as const);

describe('phaseSubLabel', () => {
  it.each(EVERY_KIND)('produces non-empty copy for a %s phase', (kind) => {
    expect(phaseSubLabel(phase(kind))).not.toBe('');
  });

  it('names the set and its prescription for prep and set phases', () => {
    expect(phaseSubLabel(phase('prep'))).toBe('Set 2 · 5 × 225 lbs');
    expect(phaseSubLabel(phase('set'))).toBe('Set 2 · 5 × 225 lbs');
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
    expect(workoutProgressLabel(phase('prep'), ordinal)).toBe('Workout set 7 of 12');
    expect(workoutProgressLabel(phase('set'), ordinal)).toBe('Workout set 7 of 12');
    expect(workoutProgressLabel(null, ordinal)).toBe('Workout set 7 of 12');
  });

  it('says during a rest that the set it follows is done', () => {
    expect(workoutProgressLabel(phase('rest'), ordinal)).toBe('7 of 12 workout sets done');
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
  it.each(EVERY_KIND)('has a badge for a %s phase', (kind) => {
    expect(QUEUE_KIND_LABEL[kind]).not.toBe('');
  });

  it('gives every kind a badge of its own', () => {
    const badges = TIMER_PHASE_KINDS.map((kind) => QUEUE_KIND_LABEL[kind]);
    expect(new Set(badges).size).toBe(TIMER_PHASE_KINDS.length);
  });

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
    expect(primaryActionLabel(true, phase('set'), false)).toBe('Skip');
    expect(primaryActionLabel(true, phase('rest'), false)).toBe('Skip rest');
    expect(primaryActionLabel(true, phase('rest'), true)).toBe('Start next set');
  });

  it('names ending a session the same way on both surfaces', () => {
    expect(END_SESSION_LABEL).toBe('End timer');
  });
});
