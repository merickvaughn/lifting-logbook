import type { AssignStretch, ImportAssignResponse } from '@lifting-logbook/types';
import {
  buildBreakdown,
  canMoveStart,
  choicesFor,
  confirmLift,
  continueTarget,
  effectiveStretches,
  fileAllWithEarlier,
  fileSession,
  initialDraft,
  isSettled,
  joinWithPrevious,
  liftProgression,
  maxChoice,
  moveStart,
  openDecisions,
  outsideLifts,
  overlaps,
  setContinuing,
  setEndLive,
  setEveryProgram,
  setEveryStatus,
  setMaxChoice,
  setProgram,
  setStatus,
  splitAtLargestGap,
  storedPlacement,
  withoutWithdrawnContinue,
} from './assignDraft';

const session = (date: string, lifts = ['Squat'], sets = 3) => ({ date, workoutNum: null, lifts, sets });

function stretch(dates: string[], over: Partial<AssignStretch> = {}): AssignStretch {
  return {
    program: 'rpt',
    matched: true,
    liftsOutsideProgram: [],
    candidateProgram: null,
    fileMacrocycleNum: null,
    fileGroup: null,
    stored: { kind: 'new' },
    startDate: dates[0]!,
    endDate: dates[dates.length - 1]!,
    sessions: dates.map((d) => session(d)),
    completedWorkouts: dates.length,
    expectedWorkouts: 24,
    status: 'completed',
    fileStatus: null,
    reasons: {
      start: { kind: 'first-session' },
      program: { kind: 'lifts', tiedWith: [], bySetOrder: false },
      status: { kind: 'all-workouts-done' },
    },
    ...over,
  };
}

function res(over: Partial<ImportAssignResponse> = {}): ImportAssignResponse {
  return {
    importDate: '2026-11-13',
    sessions: 6,
    stretches: [stretch(['2026-01-01', '2026-01-03', '2026-01-05']), stretch(['2026-02-01', '2026-02-03'])],
    lone: [{ session: session('2026-01-20', ['Bench Press']), daysAfterPrevious: 15, daysBeforeNext: 12 }],
    nonCycle: [],
    unnumbered: [],
    conflicts: [],
    undatedRows: 0,
    exported: false,
    programs: [],
    lifts: [],
    suggestions: null,
    continue: null,
    ...over,
  };
}

const dates = (r: ImportAssignResponse, draft = initialDraft(r)) =>
  effectiveStretches(draft, r).map((s) => s.sessions.map((x) => x.date));

describe('assignDraft (#1256)', () => {
  it('starts from the suggestion, taking an export’s Status column as chosen', () => {
    const r = res({ stretches: [stretch(['2026-01-01'], { status: 'in-progress', fileStatus: 'abandoned' })], lone: [] });
    const draft = initialDraft(r);
    expect(draft.stretches[0]).toMatchObject({ status: 'abandoned', statusChosen: true });
    expect(draft.edited).toBe(false);
  });

  it('moves a start one session either way, never emptying a stretch', () => {
    const r = res({ lone: [] });
    let draft = initialDraft(r);
    draft = moveStart(draft, 's1', 'earlier');
    expect(dates(r, draft)).toEqual([['2026-01-01', '2026-01-03'], ['2026-01-05', '2026-02-01', '2026-02-03']]);
    draft = moveStart(moveStart(draft, 's1', 'later'), 's1', 'later');
    expect(dates(r, draft)).toEqual([['2026-01-01', '2026-01-03', '2026-01-05', '2026-02-01'], ['2026-02-03']]);
    expect(canMoveStart(draft, 's1', 'later')).toBe(false);
    expect(moveStart(draft, 's1', 'later')).toBe(draft);
    expect(canMoveStart(draft, 's0', 'earlier')).toBe(false);
    expect(draft.edited).toBe(true);
    // The rules read each status from sessions that have since moved; a chosen one stays.
    expect(draft.stretches.map((s) => s.status)).toEqual([null, null]);
    const chosen = moveStart(setStatus(initialDraft(r), 's1', 'overran'), 's1', 'earlier');
    expect(chosen.stretches.map((s) => s.status)).toEqual([null, 'overran']);
  });

  it('keeps sessions in date order, one per date, when a start moves between interleaved stretches', () => {
    const r = res({
      stretches: [stretch(['2026-01-01', '2026-01-10', '2026-01-20']), stretch(['2026-01-05', '2026-01-15', '2026-01-25'])],
      lone: [],
    });
    const moved = moveStart(initialDraft(r), 's1', 'later');
    expect(dates(r, moved)).toEqual([['2026-01-01', '2026-01-05', '2026-01-10', '2026-01-20'], ['2026-01-15', '2026-01-25']]);
    expect(overlaps(moved.stretches)).toHaveLength(1);

    const shared = res({ stretches: [stretch(['2026-01-01', '2026-01-05']), stretch(['2026-01-05', '2026-01-09'])], lone: [] });
    const merged = moveStart(initialDraft(shared), 's1', 'later');
    expect(merged.stretches[0]!.sessions).toEqual([session('2026-01-01'), session('2026-01-05', ['Squat'], 6)]);
  });

  it('joins a stretch into the one before, merging a shared date and leaving the status to choose', () => {
    const r = res({
      stretches: [stretch(['2026-01-01', '2026-01-05']), stretch(['2026-01-05', '2026-01-09'])],
      lone: [],
    });
    const joined = joinWithPrevious(initialDraft(r), 's1');
    expect(joined.stretches).toHaveLength(1);
    expect(joined.stretches[0]!.sessions.map((s) => s.date)).toEqual(['2026-01-01', '2026-01-05', '2026-01-09']);
    expect(joined.stretches[0]!.sessions[1]).toMatchObject({ sets: 6 });
    expect(joined.stretches[0]!.status).toBeNull();
    expect(openDecisions(joined, r)).toBe(1);

    const chosen = joinWithPrevious(setStatus(initialDraft(r), 's0', 'overran'), 's1');
    expect(chosen.stretches[0]).toMatchObject({ status: 'overran', statusChosen: true });
  });

  it('splits a stretch at its largest gap, leaving both halves’ status to choose', () => {
    const r = res({ stretches: [stretch(['2026-01-01', '2026-01-03', '2026-01-20', '2026-01-22'])], lone: [] });
    const split = splitAtLargestGap(initialDraft(r), 's0');
    expect(dates(r, split)).toEqual([['2026-01-01', '2026-01-03'], ['2026-01-20', '2026-01-22']]);
    expect(split.stretches.map((s) => s.status)).toEqual([null, null]);
    expect(new Set(split.stretches.map((s) => s.id)).size).toBe(2);
    expect(openDecisions(split, r)).toBe(2);

    const chosen = splitAtLargestGap(setStatus(initialDraft(r), 's0', 'abandoned'), 's0');
    expect(chosen.stretches.map((s) => s.status)).toEqual(['abandoned', 'abandoned']);

    const single = res({ stretches: [stretch(['2026-01-01'])], lone: [] });
    const draft = initialDraft(single);
    expect(splitAtLargestGap(draft, 's0')).toBe(draft);
  });

  it('never gives two stretches one id, however often a stretch is split', () => {
    const r = res({
      stretches: [stretch(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-20', '2026-01-21', '2026-01-22'])],
      lone: [],
    });
    // Split at Jan 3 → Jan 20, hand Jan 20 back, and split at that same gap again.
    let draft = splitAtLargestGap(initialDraft(r), 's0');
    draft = moveStart(draft, draft.stretches[1]!.id, 'later');
    draft = splitAtLargestGap(draft, 's0');
    expect(dates(r, draft)).toEqual([['2026-01-01', '2026-01-02', '2026-01-03'], ['2026-01-20'], ['2026-01-21', '2026-01-22']]);
    expect(new Set(draft.stretches.map((s) => s.id)).size).toBe(3);
  });

  it('asks again where a session goes once the stretch it was filed with changes', () => {
    const r = res();
    const filed = fileSession(initialDraft(r), '2026-01-20', 'later');
    // Joining takes away the stretch after it: it would otherwise be in no stretch at all.
    const joined = joinWithPrevious(filed, 's1');
    expect(joined.filed).toEqual({});
    expect(openDecisions(joined, r)).toBe(2);
    // An edit that leaves its neighbour alone keeps the choice.
    expect(setStatus(filed, 's1', 'abandoned').filed).toEqual({ '2026-01-20': 'later' });
    expect(fileSession(filed, '2026-01-20', 'non-cycle').filed).toEqual({ '2026-01-20': 'non-cycle' });
  });

  it('offers an export’s unnumbered session only places that need no stretch', () => {
    const p = { session: session('2026-01-20'), daysAfterPrevious: null, daysBeforeNext: null, unnumbered: true };
    expect(choicesFor(p, res({ exported: true }))).toEqual(['non-cycle', 'exclude']);
    expect(choicesFor(p, res())).toEqual(['earlier', 'later', 'non-cycle', 'exclude']);
    expect(choicesFor({ ...p, unnumbered: false }, res({ exported: true }))).toHaveLength(4);
  });

  it('files a lone session with either neighbour, or out of every stretch', () => {
    const r = res();
    expect(openDecisions(initialDraft(r), r)).toBe(1);
    const later = fileSession(initialDraft(r), '2026-01-20', 'later');
    expect(dates(r, later)[1]).toEqual(['2026-01-20', '2026-02-01', '2026-02-03']);
    expect(openDecisions(later, r)).toBe(0);

    const out = buildBreakdown(fileSession(initialDraft(r), '2026-01-20', 'exclude'), r);
    expect(out.excludedDates).toEqual(['2026-01-20']);
    expect(out.stretches.flatMap((s) => s.dates)).not.toContain('2026-01-20');
  });

  it('keeps every break by filing each undecided lone session with the stretch before it', () => {
    const r = res({
      lone: [
        { session: session('2025-12-20'), daysAfterPrevious: null, daysBeforeNext: 12 },
        { session: session('2026-01-20'), daysAfterPrevious: 15, daysBeforeNext: 12 },
      ],
    });
    const draft = fileAllWithEarlier(initialDraft(r), r);
    // The first has no stretch before it, so it's still the lifter's call.
    expect(draft.filed).toEqual({ '2026-01-20': 'earlier' });
    expect(dates(r, draft)[0]).toContain('2026-01-20');
  });

  it('counts overlapping stretches as decisions unless the file is an export, which sends its numbers', () => {
    // The group the server put the rows in, which no one Program cell need spell.
    const stretches = [
      stretch(['2026-01-01', '2026-01-10'], { fileMacrocycleNum: 1, fileGroup: 'name:my rpt' }),
      stretch(['2026-01-05', '2026-01-15'], { fileMacrocycleNum: 2, fileGroup: 'name:my rpt' }),
    ];
    const plain = res({ stretches, lone: [] });
    expect(overlaps(initialDraft(plain).stretches)).toHaveLength(1);
    expect(openDecisions(initialDraft(plain), plain)).toBe(1);

    const exported = res({ stretches, lone: [], exported: true });
    expect(openDecisions(initialDraft(exported), exported)).toBe(0);
    expect(buildBreakdown(initialDraft(exported), exported).stretches[0]).toEqual({
      program: 'rpt',
      status: 'completed',
      statusChosen: false,
      file: { group: 'name:my rpt', macrocycleNum: 1 },
    });
  });
});

describe('lifts outside a stretch’s program (#1212)', () => {
  const lifts = [
    { name: 'Squat', metadataLift: 'Squat', programs: ['rpt', '531'], progression: 'linear' as const },
    { name: 'Face Pull', metadataLift: 'Face Pull', programs: [], progression: 'double' as const },
    { name: 'Dips', metadataLift: 'Dips', programs: ['rpt'], progression: 'linear' as const },
  ];
  const withFacePull = (dates: string[]) =>
    stretch(dates, {
      matched: false,
      liftsOutsideProgram: ['Face Pull'],
      sessions: dates.map((d) => session(d, ['Squat', 'Face Pull', 'Dips'])),
    });
  const r = res({ stretches: [withFacePull(['2026-01-01', '2026-01-03']), withFacePull(['2026-02-01'])], lone: [], lifts });

  it('lists each lift the program doesn’t plan, once, and follows a change of program', () => {
    const draft = initialDraft(r);
    expect(outsideLifts(draft.stretches[0]!, r).map((l) => l.name)).toEqual(['Face Pull']);
    const moved = setProgram(draft, 's0', '531');
    expect(outsideLifts(moved.stretches[0]!, r).map((l) => l.name)).toEqual(['Face Pull', 'Dips']);
  });

  it('counts each unconfirmed lift once as a decision, and the stretch settles once it’s confirmed', () => {
    const draft = initialDraft(r);
    expect(openDecisions(draft, r)).toBe(1);
    expect(isSettled(draft.stretches[0]!, new Set(), draft, r)).toBe(false);

    const confirmed = confirmLift(draft, 'Face Pull', 'double');
    expect(openDecisions(confirmed, r)).toBe(0);
    expect(confirmed.stretches.every((s) => isSettled(s, new Set(), confirmed, r))).toBe(true);
    expect(liftProgression(confirmed, lifts[1]!)).toBe('double');
    expect(liftProgression(confirmLift(draft, 'Face Pull', 'manual'), lifts[1]!)).toBe('manual');
  });

  it('still leaves a stretch unmatched only by its Program column for the lifter to look at', () => {
    const unknown = res({ stretches: [stretch(['2026-01-01'], { matched: false })], lone: [] });
    const draft = initialDraft(unknown);
    expect(isSettled(draft.stretches[0]!, new Set(), draft, unknown)).toBe(false);
  });

  it('leaves a stretch whose Program column names no known program open after its lifts are confirmed', () => {
    const column = (known: boolean) =>
      stretch(['2026-01-01'], {
        matched: false,
        liftsOutsideProgram: ['Face Pull'],
        sessions: [session('2026-01-01', ['Squat', 'Face Pull'])],
        reasons: {
          start: { kind: 'first-session' },
          program: { kind: 'column', value: known ? 'RPT' : 'GZCLP', known },
          status: { kind: 'all-workouts-done' },
        },
      });
    for (const known of [true, false]) {
      const labelled = res({ stretches: [column(known)], lone: [], lifts });
      const draft = confirmLift(initialDraft(labelled), 'Face Pull', 'double');
      expect(isSettled(draft.stretches[0]!, new Set(), draft, labelled)).toBe(known);
    }
  });

  it('reads a lift named like an Object property as unconfirmed', () => {
    const odd = { name: 'constructor', metadataLift: 'constructor', programs: [], progression: 'linear' as const };
    const named = res({
      stretches: [stretch(['2026-01-01'], { matched: false, sessions: [session('2026-01-01', ['constructor'])] })],
      lone: [],
      lifts: [odd],
    });
    const draft = initialDraft(named);
    expect(openDecisions(draft, named)).toBe(1);
    expect(liftProgression(draft, odd)).toBe('linear');
  });
});

describe('continuing the last run as current (#1180)', () => {
  const SQUAT = { lift: 'Squat', name: 'Squat', current: 200, computed: 210 };
  const offered = (live: { id: string; macrocycleNum: number; sets: number } | null = null, over: Partial<ImportAssignResponse> = {}) =>
    res({
      lone: [],
      continue: {
        stretch: 1,
        live,
        maxes: [SQUAT, { lift: 'Bench Press', name: 'Bench Press', current: null, computed: null }],
      },
      ...over,
    });

  it('is off until chosen, and sends nothing then', () => {
    const r = offered();
    const draft = initialDraft(r);
    expect(continueTarget(draft, r)?.id).toBe('s1');
    expect(buildBreakdown(draft, r).continue).toBeUndefined();
  });

  it('keeps a stored max by default and needs a value for a lift with none', () => {
    const r = offered();
    const draft = setContinuing(initialDraft(r), true);
    expect(maxChoice(draft, SQUAT)).toEqual({ kind: 'keep' });
    expect(openDecisions(draft, r)).toBe(1);

    const entered = setMaxChoice(draft, 'Bench Press', { kind: 'value', weight: 185 });
    expect(openDecisions(entered, r)).toBe(0);
    expect(buildBreakdown(entered, r).continue).toEqual({ stretch: 1, maxes: [{ lift: 'Bench Press', weight: 185 }] });
    const computed = setMaxChoice(entered, 'Squat', { kind: 'computed' });
    expect(buildBreakdown(computed, r).continue?.maxes).toEqual([
      { lift: 'Squat', weight: 210 },
      { lift: 'Bench Press', weight: 185 },
    ]);
    // A zero or blank value is still a decision left.
    expect(openDecisions(setMaxChoice(draft, 'Bench Press', { kind: 'value', weight: 0 }), r)).toBe(1);
  });

  it('needs agreement to end the live macrocycle, and sends its id once agreed', () => {
    const r = offered({ id: 'm-live', macrocycleNum: 2, sets: 9 });
    const draft = setMaxChoice(setContinuing(initialDraft(r), true), 'Bench Press', { kind: 'value', weight: 185 });
    expect(openDecisions(draft, r)).toBe(1);
    const agreed = setEndLive(draft, true);
    expect(openDecisions(agreed, r)).toBe(0);
    expect(buildBreakdown(agreed, r).continue?.endLive).toBe('m-live');
  });

  it('stores the run in progress whatever status it had, and leaves an unset status no decision', () => {
    const r = offered(null, {
      stretches: [stretch(['2026-01-01', '2026-01-03', '2026-01-05']), stretch(['2026-02-01', '2026-02-03'], { status: null })],
    });
    const off = initialDraft(r);
    expect(openDecisions(off, r)).toBe(1);
    const draft = setMaxChoice(setContinuing(off, true), 'Bench Press', { kind: 'value', weight: 100 });
    expect(openDecisions(draft, r)).toBe(0);
    expect(buildBreakdown(draft, r).stretches[1]).toMatchObject({ status: 'in-progress', statusChosen: false });
    // A status the lifter chose is set aside too.
    const chosen = setStatus(draft, 's1', 'abandoned');
    expect(buildBreakdown(chosen, r).stretches[1]).toMatchObject({ status: 'in-progress', statusChosen: false });
  });

  it('is withdrawn when the run it was offered for changes', () => {
    const r = offered();
    const on = setMaxChoice(setContinuing(initialDraft(r), true), 'Bench Press', { kind: 'value', weight: 100 });
    // Another program, a session filed into it, or a join each make a different run.
    expect(continueTarget(setProgram(on, 's1', '5-3-1'), r)).toBeNull();
    const withLone = res({ continue: r.continue });
    expect(continueTarget(fileSession(initialDraft(withLone), '2026-01-20', 'later'), withLone)).toBeNull();
    expect(continueTarget(fileSession(initialDraft(withLone), '2026-01-20', 'earlier'), withLone)?.id).toBe('s1');
    expect(continueTarget(joinWithPrevious(on, 's1'), r)).toBeNull();
    // Withdrawn, it sends nothing and holds nothing back.
    const changed = setProgram(on, 's1', '5-3-1');
    expect(buildBreakdown(changed, r).continue).toBeUndefined();
    expect(buildBreakdown(changed, r).stretches[1]).toMatchObject({ status: 'completed' });
  });

  it('forgets a withdrawn choice, so changing the run back does not bring it back unasked', () => {
    const r = offered();
    const on = setMaxChoice(setContinuing(initialDraft(r), true), 'Bench Press', { kind: 'value', weight: 100 });
    expect(withoutWithdrawnContinue(on, r)).toBe(on);
    const away = withoutWithdrawnContinue(setProgram(on, 's1', '5-3-1'), r);
    expect(away.continued).toBeNull();
    const back = withoutWithdrawnContinue(setProgram(away, 's1', 'rpt'), r);
    expect(continueTarget(back, r)?.id).toBe('s1');
    expect(back.continued).toBeNull();
    expect(buildBreakdown(back, r).continue).toBeUndefined();
  });
});

describe('setting every stretch at once (#1492)', () => {
  it('files every stretch under one program, keeping filed sessions and statuses', () => {
    const r = res();
    const draft = setStatus(fileSession(initialDraft(r), '2026-01-20', 'earlier'), 's1', 'abandoned');
    const all = setEveryProgram(draft, 'lg');
    expect(all.stretches.map((s) => s.program)).toEqual(['lg', 'lg']);
    expect(all.stretches.map((s) => s.status)).toEqual(['completed', 'abandoned']);
    expect(all.filed).toEqual({ '2026-01-20': 'earlier' });
    expect(all.edited).toBe(true);
    expect(buildBreakdown(all, r).stretches.map((s) => s.program)).toEqual(['lg', 'lg']);
  });

  it('gives every stretch one chosen status, except the one named', () => {
    const r = res({ stretches: [stretch(['2026-01-01'], { status: null }), stretch(['2026-02-01'])] });
    const all = setEveryStatus(initialDraft(r), 'completed', null);
    expect(all.stretches.map((s) => [s.status, s.statusChosen])).toEqual([
      ['completed', true],
      ['completed', true],
    ]);
    const but = setEveryStatus(initialDraft(r), 'abandoned', 's1');
    expect(but.stretches.map((s) => [s.status, s.statusChosen])).toEqual([
      ['abandoned', true],
      ['completed', false],
    ]);
  });
});

describe('where a stretch meets stored macrocycles (#1294)', () => {
  const joins = { kind: 'joins', macrocycleNum: 3, newWorkouts: 2 } as const;
  const placed = (stored: AssignStretch['stored'], status: AssignStretch['status'] = 'completed') =>
    res({
      stretches: [stretch(['2026-01-01', '2026-01-03'], { stored, status }), stretch(['2026-02-01', '2026-02-03'])],
    });

  it('keeps the server’s placement while the stretch is as suggested', () => {
    const r = placed(joins);
    expect(storedPlacement(effectiveStretches(initialDraft(r), r)[0]!)).toEqual(joins);
  });

  it('drops it once the lifter moves the start, changes the program or files a session with it', () => {
    const r = placed(joins);
    const first = (draft: ReturnType<typeof initialDraft>) => effectiveStretches(draft, r)[0]!;
    expect(storedPlacement(first(moveStart(initialDraft(r), 's1', 'earlier')))).toBeNull();
    expect(storedPlacement(first(setProgram(initialDraft(r), 's0', '5-3-1')))).toBeNull();
    expect(storedPlacement(first(fileSession(initialDraft(r), '2026-01-20', 'earlier')))).toBeNull();
    // Filing it with the other stretch leaves this one as suggested.
    expect(storedPlacement(first(fileSession(initialDraft(r), '2026-01-20', 'later')))).toEqual(joins);
  });

  it('asks for no status on an already-imported stretch, which writes nothing', () => {
    const r = placed({ kind: 'already-imported' }, null);
    const draft = fileSession(initialDraft(r), '2026-01-20', 'later');
    expect(openDecisions(draft, r)).toBe(0);
    expect(isSettled(effectiveStretches(draft, r)[0]!, new Set(), draft, r)).toBe(true);

    const fresh = placed({ kind: 'new' }, null);
    const undecided = fileSession(initialDraft(fresh), '2026-01-20', 'later');
    expect(openDecisions(undecided, fresh)).toBe(1);
    expect(isSettled(effectiveStretches(undecided, fresh)[0]!, new Set(), undecided, fresh)).toBe(false);
  });

  it('asks for the status again once the lifter changes an already-imported stretch', () => {
    const r = placed({ kind: 'already-imported' }, null);
    const changed = setProgram(fileSession(initialDraft(r), '2026-01-20', 'later'), 's0', '5-3-1');
    expect(openDecisions(changed, r)).toBe(1);
  });
});
