import { focusLiftText } from './focusWorkout';
import { focusBlock, planGroup, planItem, poolEntry } from './focusPlanFixture.test-support';
import {
  belongsTo,
  duplicateLiftQuestion,
  loggedWorkoutChoice,
  loggedWorkouts,
  moveLoggedWorkoutConfirm,
  needsProgramNames,
  rescheduledText,
} from './workoutDetailActions';

// spec: requirement-364

const day = (iso: string) => `day ${iso}`;
const row = (program: string, macrocycleNum: number, workoutNum: number, sets = 3) => ({
  macrocycleId: `${program}-${macrocycleNum}`,
  program,
  macrocycleNum,
  workoutNum,
  date: '2026-12-14',
  sets,
});

describe('the workout detail actions’ texts (#3438)', () => {
  it('names where a logged workout belongs now', () => {
    const names = new Map([['other', 'Summer Block']]);
    expect(belongsTo(row('non-cycle', 1, 4), '5-3-1', names)).toBe('a non-cycle workout, in no macrocycle');
    expect(belongsTo(row('5-3-1', 2, 7), '5-3-1', names)).toBe('workout 7 of macrocycle 2');
    expect(belongsTo(row('other', 1, 3), '5-3-1', names)).toBe('workout 3 of Summer Block macrocycle 1');
  });

  it('reads program names only for another program’s workout', () => {
    expect(needsProgramNames([row('non-cycle', 1, 4), row('5-3-1', 1, 2)], '5-3-1')).toBe(false);
    expect(needsProgramNames([row('other', 1, 4)], '5-3-1')).toBe(true);
  });

  it('offers each workout by its day, sets and home, and confirms the move', () => {
    const [one, three] = loggedWorkouts([row('non-cycle', 1, 4, 1), row('5-3-1', 2, 7)], '5-3-1', new Map());
    if (!one || !three) throw new Error('expected two workouts');
    expect(loggedWorkoutChoice(one, day)).toBe('day 2026-12-14 · 1 set · a non-cycle workout, in no macrocycle');
    expect(moveLoggedWorkoutConfirm(three, 5, day)).toBe(
      'Move 3 sets logged on day 2026-12-14 into workout 5? That workout is workout 7 of macrocycle 2 now; after the move it is part of this macrocycle and gone from there.',
    );
  });

  it('says a reschedule and asks about a lift listed twice', () => {
    expect(rescheduledText('2027-02-03')).toBe('Workout moved to 2027-02-03.');
    expect(duplicateLiftQuestion('Squat')).toBe(
      'Squat is listed more than once, and the program doesn’t plan it that way. Combine them into one, or leave them as they are?',
    );
  });
});

describe('a focus lift’s row (#3438)', () => {
  const name = (lift: string) => lift;

  it('says its sets, label and hint, and nothing more when it runs as planned', () => {
    const item = planItem('Lateral Raise');
    const text = focusLiftText(planGroup({ items: [item] }), item, 'lbs', name, true);
    expect(text.summary).toBe('3 × 10–12');
    expect(text.groupLabel).toBe('Focus sets · Double progression');
    expect(text.perSet).toBe('10–12 reps @ 25 lbs');
    expect(text.note).toBeNull();
  });

  it('says a lift the day’s order leaves out runs on today’s list', () => {
    const item = planItem('Lateral Raise');
    expect(focusLiftText(planGroup({ items: [item] }), item, 'lbs', name, false).note).toBe('Already on today’s list, so it runs there.');
  });

  it('joins a reduced lift’s note with one picked from outside the pool', () => {
    const item = planItem('Row', 2, { reducedFrom: 3 });
    const group = planGroup({
      block: focusBlock({ area: 'Back', pool: [poolEntry('Face Pull')] }),
      items: [item],
      overlap: { lifts: ['Deadlift'], mode: 'reduce' },
    });
    const note = focusLiftText(group, item, 'lbs', name, true).note;
    expect(note).toMatch(/^Reduced 3 → 2 sets: Deadlift trains back today\. /);
    expect(note).toContain('Row');
  });
});
