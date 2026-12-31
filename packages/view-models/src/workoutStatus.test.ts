import {
  effectiveDateOf,
  hasLoggedSets,
  isTimeable,
  notTodayLine,
  pickUpNext,
  sessionDateOf,
  statusOf,
  workoutStatus,
  type WorkoutStatus,
} from './workoutStatus';

const TODAY = '2026-12-26';

describe('workoutStatus', () => {
  it('reads a logged workout as completed once ended, else partly logged', () => {
    expect(workoutStatus('2026-12-20', true, false, TODAY, true)).toBe('completed');
    expect(workoutStatus('2026-12-20', true, false, TODAY, false)).toBe('partial');
  });

  it('reads a logged workout as completed from an API without the end mark', () => {
    expect(workoutStatus('2026-12-20', true, false, TODAY)).toBe('completed');
  });

  it('puts logged sets before skipped', () => {
    expect(workoutStatus('2026-12-20', true, true, TODAY, true)).toBe('completed');
    expect(workoutStatus('2026-12-20', false, true, TODAY)).toBe('skipped');
  });

  it('reads an unlogged workout as missed before today, else upcoming', () => {
    expect(workoutStatus('2026-12-25', false, false, TODAY)).toBe('missed');
    expect(workoutStatus(TODAY, false, false, TODAY)).toBe('upcoming');
    expect(workoutStatus('2026-12-27', false, false, TODAY)).toBe('upcoming');
  });
});

describe('isTimeable and hasLoggedSets', () => {
  it('times anything not completed or skipped, and shows sets for completed or partly logged', () => {
    const all: WorkoutStatus[] = ['completed', 'partial', 'upcoming', 'missed', 'skipped'];
    expect(all.filter(isTimeable)).toEqual(['partial', 'upcoming', 'missed']);
    expect(all.filter(hasLoggedSets)).toEqual(['completed', 'partial']);
  });
});

describe('effectiveDateOf and sessionDateOf', () => {
  const planned = { planned: true };
  const logged = { planned: false };

  it('takes the override over the scheduled date', () => {
    expect(effectiveDateOf({ date: '2026-12-20', overrideDate: '2026-12-22' })).toBe('2026-12-22');
    expect(effectiveDateOf({ date: '2026-12-20', overrideDate: null })).toBe('2026-12-20');
  });

  it('takes the logged day once a set is logged (#2456)', () => {
    expect(sessionDateOf({ date: '2026-12-21', overrideDate: '2026-12-22', lifts: [logged, planned] })).toBe('2026-12-21');
    expect(sessionDateOf({ date: '2026-12-21', overrideDate: '2026-12-22', lifts: [planned] })).toBe('2026-12-22');
  });
});

describe('statusOf', () => {
  it('judges an unlogged workout by its override date', () => {
    const workout = { date: '2026-12-20', overrideDate: '2026-12-27', skipped: false, lifts: [{ planned: true }] };
    expect(statusOf(workout, TODAY)).toBe('upcoming');
  });

  it('reads a workout with a logged lift as partly logged until it ends', () => {
    const workout = { date: '2026-12-20', skipped: false, ended: false, lifts: [{ planned: false }] };
    expect(statusOf(workout, TODAY)).toBe('partial');
  });
});

describe('pickUpNext', () => {
  const at = (workoutNum: number, status: WorkoutStatus) => ({ workoutNum, status });

  it('picks the first upcoming workout, past any missed one', () => {
    expect(pickUpNext([at(1, 'completed'), at(2, 'missed'), at(3, 'upcoming'), at(4, 'upcoming')])?.workoutNum).toBe(3);
  });

  it('picks the first missed workout when none is upcoming (#2926)', () => {
    expect(pickUpNext([at(1, 'missed'), at(2, 'skipped'), at(3, 'missed')])?.workoutNum).toBe(1);
  });

  it('picks none when every workout is done or skipped', () => {
    expect(pickUpNext([at(1, 'completed'), at(2, 'skipped')])).toBeUndefined();
  });
});

// spec: requirement-344
describe('notTodayLine (#3169)', () => {
  it('says nothing for today’s workout', () => {
    expect(notTodayLine('upcoming', TODAY, TODAY)).toBeNull();
    expect(notTodayLine('partial', TODAY, TODAY)).toBeNull();
  });

  it('says a later workout is the next one and when it is planned', () => {
    expect(notTodayLine('upcoming', '2026-12-28', TODAY)).toBe('Nothing is due today. This is your next workout, planned for Mon, Dec 28.');
  });

  it('says when a missed workout was due', () => {
    expect(notTodayLine('missed', '2026-12-24', TODAY)).toBe('This workout was due on Thu, Dec 24 and isn’t logged yet. Log it now to catch up.');
  });

  it('says when a workout under way was started', () => {
    expect(notTodayLine('partial', '2026-12-25', TODAY)).toBe('You started this workout on Fri, Dec 25. Finish it below to move on to the next one.');
  });
});
