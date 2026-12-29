import { Prisma } from '@prisma/client';
import {
  MROUND,
  PRESET_BASE_SPECS,
  currentMaxLookup,
  noScheduleWorkoutDateUTC,
  programWorkoutKeys,
  rowWorkPcts,
  specRowsForWorkoutDay,
  updateMaxes,
} from '@lifting-logbook/core';
import { InMemoryRepositoryFactory } from '../adapters/factory/in-memory-repository-factory';
import { MacrocycleGenerationService, PROGRAM_DEFAULTS } from '../programs/macrocycle-generation.service';
import { PROGRAM, SEED_KEPT_TABLES, SEED_USER_ID, buildSeedPlan, resetSeedUser } from './seed-plan';

// The staging seed user must be a user the app can plan for (#1022): an earlier seed wrote
// program '531' and lift names like 'squat', which nothing resolves.
describe('buildSeedPlan', () => {
  const now = new Date('2026-11-15T15:30:00.000Z');
  const today = new Date('2026-11-15T00:00:00.000Z');
  const plan = buildSeedPlan(now);
  const spec = PRESET_BASE_SPECS[PROGRAM] ?? [];
  const keys = programWorkoutKeys(PROGRAM, spec);
  const specLifts = [...new Set(spec.map((row) => row.lift))];

  it('runs a built-in program the spec and macrocycle defaults both know', () => {
    expect(spec.length).toBeGreaterThan(0);
    expect(plan.userSettings.activeProgram).toBe(PROGRAM);
    expect(plan.dashboard).toMatchObject({ program: PROGRAM, ...PROGRAM_DEFAULTS[PROGRAM] });
  });

  it('gives every lift the program plans a training max under its spec name', () => {
    expect(plan.trainingMaxes.map((max) => max.lift).sort()).toEqual([...specLifts].sort());
    const maxFor = currentMaxLookup(
      plan.trainingMaxes.map((max) => ({ lift: max.lift, dateUpdated: max.dateUpdated, weight: max.weight })),
    );
    for (const lift of specLifts) expect(maxFor(lift)?.weight).toBeGreaterThan(0);
  });

  it('names only spec lifts in history and goals', () => {
    const named = new Set([
      ...plan.liftRecords.map((record) => record.lift),
      ...plan.trainingMaxHistory.map((entry) => entry.lift),
      ...plan.strengthGoals.map((goal) => goal.lift),
    ]);
    expect([...named].sort()).toEqual([...specLifts].sort());
  });

  it('logs each set on the workout and date the program plans it', () => {
    const starts = new Map(plan.macrocycles.map((m) => [m.macrocycleNum, new Date(m.startDate)]));
    for (const record of plan.liftRecords) {
      const key = keys[record.workoutNum - 1];
      const start = starts.get(record.macrocycleNum);
      if (!key || !start) throw new Error(`No workout ${record.workoutNum} in macrocycle ${record.macrocycleNum}`);
      expect(specRowsForWorkoutDay(spec, key.week, key.offset).map((row) => row.lift)).toContain(record.lift);
      expect(record.date).toEqual(noScheduleWorkoutDateUTC(start, key.week, key.offset));
      expect(new Date(record.date).getTime()).toBeLessThan(today.getTime());
    }
  });

  it('logs each set at the weight the app plans it at', () => {
    const starts = new Map(plan.macrocycles.map((m) => [m.macrocycleNum, new Date(m.startDate)]));
    // Each macrocycle's own max: the one history records at its start.
    const maxAt = new Map(
      plan.trainingMaxHistory.map((h) => [`${new Date(h.date).toISOString()}|${h.lift}`, h.weight]),
    );
    for (const record of plan.liftRecords) {
      const key = keys[record.workoutNum - 1];
      const start = starts.get(record.macrocycleNum);
      const row = key && specRowsForWorkoutDay(spec, key.week, key.offset).find((r) => r.lift === record.lift);
      const max = start && maxAt.get(`${start.toISOString()}|${record.lift}`);
      if (!row || !max) throw new Error(`No spec row or max for ${record.lift} in workout ${record.workoutNum}`);
      const pct = rowWorkPcts(row)[record.setNum - 1];
      expect(pct).toBeDefined();
      expect(record.weight).toBe(MROUND(max * (pct ?? 0), row.increment));
    }
  });

  // amrap_gated progression reads the top set (#1210, #1819), so sets logged in another order would make
  // Recalculate propose lowering every max.
  it('lowers no training max when the current macrocycle is recalculated', () => {
    const current = plan.dashboard.macrocycleNum;
    const records = plan.liftRecords
      .filter((r) => r.macrocycleNum === current)
      .map((r) => ({
        program: r.program,
        macrocycleNum: r.macrocycleNum,
        workoutNum: r.workoutNum,
        date: new Date(r.date),
        lift: r.lift,
        occurrence: r.occurrence ?? 0,
        setNum: r.setNum,
        weight: r.weight,
        reps: r.reps,
        notes: r.notes ?? '',
      }));
    const maxes = plan.trainingMaxes.map((m) => ({ lift: m.lift, weight: m.weight, dateUpdated: new Date(m.dateUpdated) }));
    expect(records.length).toBeGreaterThan(0);

    const result = updateMaxes(spec, maxes, records, {
      program: PROGRAM,
      liftOverrides: new Map(),
      modificationModes: new Map(),
      modificationMaxes: [],
    });

    expect(result.flagged).toEqual([]);
    expect(result.skipped).toEqual([]);
    for (const max of result.maxes) {
      expect(max.weight).toBeGreaterThan(maxes.find((m) => m.lift === max.lift)?.weight ?? Infinity);
    }
  });

  it('writes the dashboard row initializing that macrocycle would', async () => {
    const repos = await new InMemoryRepositoryFactory().forUser({
      id: 'seed-plan-spec-user',
      email: 'seed-plan-spec@example.com',
      provider: 'dev',
    });
    const start = new Date(plan.dashboard.macrocycleDate);
    const { dashboard } = await new MacrocycleGenerationService().initializeFirstMacrocycle(repos, PROGRAM, {
      macrocycleDate: start.toISOString(),
    });

    expect(plan.dashboard).toMatchObject({
      program: dashboard.program,
      macrocycleUnit: dashboard.macrocycleUnit,
      macrocycleDate: dashboard.macrocycleDate,
      macrocycleStartWeekday: dashboard.macrocycleStartWeekday,
      programType: dashboard.programType,
      // The service numbered its macrocycle 1; the seed's current one is later.
      sheetName: dashboard.sheetName.replace(`_Cycle_${dashboard.macrocycleNum}_`, `_Cycle_${plan.dashboard.macrocycleNum}_`),
    });
  });

  it('writes no two sets with the same natural key', () => {
    const naturalKeys = plan.liftRecords.map((r) =>
      [r.macrocycleNum, r.workoutNum, new Date(r.date).toISOString(), r.lift, r.occurrence, r.setNum].join('|'),
    );
    expect(new Set(naturalKeys).size).toBe(naturalKeys.length);
  });

  it('leaves the current macrocycle part logged with workouts still to come', () => {
    const current = plan.macrocycles.find((m) => m.status === 'in-progress');
    expect(current?.macrocycleNum).toBe(plan.dashboard.macrocycleNum);
    expect(current?.startDate).toEqual(plan.dashboard.macrocycleDate);
    const logged = new Set(
      plan.liftRecords.filter((r) => r.macrocycleNum === current?.macrocycleNum).map((r) => r.workoutNum),
    );
    expect(logged.size).toBeGreaterThan(0);
    expect(logged.size).toBeLessThan(keys.length);
  });

  it('keeps one macrocycle row per macrocycle, each closed before the next starts', () => {
    const nums = plan.macrocycles.map((m) => m.macrocycleNum);
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    expect(new Set(plan.liftRecords.map((r) => r.macrocycleNum))).toEqual(new Set(nums));
    plan.macrocycles.slice(0, -1).forEach((m, i) => {
      const next = plan.macrocycles[i + 1];
      if (!m.endDate || !next) throw new Error(`Macrocycle ${m.macrocycleNum} has no end date or successor`);
      expect(m.status).toBe('completed');
      expect(new Date(m.endDate).getTime()).toBeLessThan(new Date(next.startDate).getTime());
    });
  });

  it('sets no workout schedule, so workouts are dated from the spec', () => {
    expect(plan.userSettings.workoutSchedule).toBeUndefined();
  });

  it('scopes every row to the seed user', () => {
    const rows = [
      plan.userSettings,
      plan.dashboard,
      ...plan.macrocycles,
      ...plan.trainingMaxes,
      ...plan.trainingMaxHistory,
      ...plan.liftRecords,
      ...plan.strengthGoals,
    ];
    for (const row of rows) expect(row.userId).toBe(SEED_USER_ID);
  });
});

describe('resetSeedUser', () => {
  it("deletes the seed user's rows from every table with a userId but the supplement ones, LiftMetadata included", async () => {
    const deleted = new Map<string, unknown>();
    const tx = new Proxy(
      {},
      {
        get: (_target, delegate: string) => ({
          deleteMany: async (args: unknown) => {
            deleted.set(delegate, args);
          },
        }),
      },
    ) as Prisma.TransactionClient;

    await resetSeedUser(tx);

    const userTables = Prisma.dmmf.datamodel.models
      .filter((model) => model.fields.some((field) => field.name === 'userId'))
      .map((model) => model.name.charAt(0).toLowerCase() + model.name.slice(1));
    expect(userTables).toContain('liftMetadata');
    // Every kept table is a real one, so a rename can't turn the exemption into a no-op.
    for (const kept of SEED_KEPT_TABLES) expect(userTables).toContain(kept);
    const kept: readonly string[] = SEED_KEPT_TABLES;
    expect([...deleted.keys()].sort()).toEqual(userTables.filter((t) => !kept.includes(t)).sort());
    for (const args of deleted.values()) expect(args).toEqual({ where: { userId: SEED_USER_ID } });
  });

  it("deletes only the given user's rows when passed a user id (#3215)", async () => {
    const deleted: unknown[] = [];
    const tx = new Proxy(
      {},
      { get: () => ({ deleteMany: async (args: unknown) => void deleted.push(args) }) },
    ) as Prisma.TransactionClient;

    await resetSeedUser(tx, 'user_pr_test_account');

    expect(deleted.length).toBeGreaterThan(0);
    for (const args of deleted) expect(args).toEqual({ where: { userId: 'user_pr_test_account' } });
  });
});

describe('buildSeedPlan for another user (#3215)', () => {
  it('puts every row under the given user id', () => {
    const plan = buildSeedPlan(new Date('2026-11-15T15:30:00.000Z'), 'user_pr_test_account');
    const rows = [
      plan.userSettings,
      plan.dashboard,
      ...plan.macrocycles,
      ...plan.trainingMaxes,
      ...plan.trainingMaxHistory,
      ...plan.liftRecords,
      ...plan.strengthGoals,
    ];
    for (const row of rows) expect(row.userId).toBe('user_pr_test_account');
  });
});
