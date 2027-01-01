import {
  PROGRAMS,
  browseEmptyMessage,
  browsePrograms,
  experienceLabel,
  formatSchedule,
  switchProgramBody,
  switchProgramError,
  workoutsPerWeekLabel,
  type Program,
} from './programBrowse';

const program = (id: string, experience: Program['experience'], goals: Program['goals'], available = true): Program => ({
  id,
  name: id.toUpperCase(),
  experience,
  meta: '',
  description: '',
  weeks: 4,
  daysPerWeek: 3,
  progression: '',
  deloads: '',
  periodization: '',
  purposes: [],
  goals,
  lifts: [],
  schedule: [],
  available,
});

const catalog = [
  program('b1', 'beginner', ['strength']),
  program('a1', 'advanced', ['strength', 'muscle-gain']),
  program('i1', 'intermediate', ['fat-loss'], false),
  program('b2', 'beginner', ['muscle-gain'], false),
];
const ids = (ps: readonly Program[]) => ps.map((p) => p.id);

describe('browsePrograms', () => {
  it('hides coming-soon programs and groups by level, in level order, when every level is shown', () => {
    const result = browsePrograms({ experience: 'all', goal: 'all', showUnavailable: false }, catalog);
    expect(ids(result.programs)).toEqual(['b1', 'a1']);
    expect(result.tiers?.map((t) => [t.level, ids(t.programs)])).toEqual([
      ['beginner', ['b1']],
      ['advanced', ['a1']],
    ]);
  });

  it('shows coming-soon programs once asked', () => {
    const result = browsePrograms({ experience: 'all', goal: 'all', showUnavailable: true }, catalog);
    expect(result.tiers?.map((t) => [t.level, ids(t.programs)])).toEqual([
      ['beginner', ['b1', 'b2']],
      ['intermediate', ['i1']],
      ['advanced', ['a1']],
    ]);
  });

  it('does not group when one level is chosen', () => {
    const result = browsePrograms({ experience: 'beginner', goal: 'all', showUnavailable: true }, catalog);
    expect(result.tiers).toBeNull();
    expect(ids(result.programs)).toEqual(['b1', 'b2']);
  });

  it('filters by goal', () => {
    expect(ids(browsePrograms({ experience: 'all', goal: 'muscle-gain', showUnavailable: true }, catalog).programs)).toEqual([
      'a1',
      'b2',
    ]);
  });

  it('points at "Show coming soon" when only coming-soon programs match', () => {
    const result = browsePrograms({ experience: 'all', goal: 'fat-loss', showUnavailable: false }, catalog);
    expect(result.programs).toEqual([]);
    expect(result.tiers).toEqual([]);
    expect(result.emptyMessage).toBe(browseEmptyMessage(1));
    expect(result.emptyMessage).toContain('preview 1 in development');
  });

  it('says plainly when nothing matches at all', () => {
    const result = browsePrograms({ experience: 'intermediate', goal: 'strength', showUnavailable: false }, catalog);
    expect(result.emptyMessage).toBe('No programs match this filter.');
  });

  it('reads the catalog by default', () => {
    expect(browsePrograms({ experience: 'all', goal: 'all', showUnavailable: true }).programs).toHaveLength(PROGRAMS.length);
  });
});

describe('wording', () => {
  it('capitalises a level', () => {
    expect(experienceLabel('intermediate')).toBe('Intermediate');
  });

  it('names what a switch keeps, for a lifter with and without a program', () => {
    expect(switchProgramBody('RPT', 'lg')).toContain('training maxes for your current program are preserved');
    expect(switchProgramBody('RPT', null)).toContain('training maxes for your dashboard are preserved');
  });

  // spec: requirement-357
  it('says a workout under way stays unfinished in the current program (#3476)', () => {
    expect(switchProgramBody('RPT', 'lg')).toContain('A workout you’ve started and not finished stays unfinished there: switch back to finish it.');
    expect(switchProgramBody('RPT', null)).not.toContain('workout');
  });

  it("says the API's error, or a general one", () => {
    expect(switchProgramError(new Error('Program not found'))).toBe('Program not found');
    expect(switchProgramError('boom')).toBe('Failed to switch program.');
    expect(switchProgramError(new Error(''))).toBe('Failed to switch program.');
  });

  it('counts workouts a week, in the singular for one', () => {
    expect(workoutsPerWeekLabel({ type: 'fixed', days: [0, 2, 4] })).toBe('3 workouts/week');
    expect(workoutsPerWeekLabel({ type: 'fixed', days: [5] })).toBe('1 workout/week');
  });

  it('writes a fixed and a rotating schedule in a line', () => {
    expect(formatSchedule({ type: 'fixed', days: [0, 2, 4] })).toBe('Mon / Wed / Fri');
    expect(formatSchedule({ type: 'rotating', weeks: [[0, 3], [1]] })).toBe('Week 1: Mon/Thu · Week 2: Tue');
    expect(formatSchedule({ type: 'fixed' })).toBe('Custom schedule');
  });
});
