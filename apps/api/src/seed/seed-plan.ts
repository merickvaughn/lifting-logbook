import type { Prisma, PrismaClient } from '@prisma/client';
import {
  MROUND,
  PRESET_BASE_SPECS,
  rowWorkPcts,
  setRepsTarget,
  topSetNum,
  WEEKDAY_MAP,
  Weekday,
  addDaysUTC,
  formatDateYYYYMMDD,
  noScheduleWorkoutDateUTC,
  programWorkoutKeys,
  specRowsForWorkoutDay,
  toUTCMidnight,
} from '@lifting-logbook/core';

/**
 * The rows `seed.ts` writes for the staging seed user, built without a database so
 * `seed-plan.spec.ts` can check them against what the app resolves (#1022).
 *
 * Everything that names a program, a lift or a workout comes from the preset spec,
 * so the seed can't drift from the names the app plans with: an earlier version seeded
 * program `'531'` (a catalog id with no spec) and lift names like `'squat'`, so the
 * seed user's dashboard planned nothing and none of its maxes matched a lift.
 */

/**
 * The user `seed.ts` writes. A pull-request staging run also writes the plan for a real staging
 * test account, by passing its Clerk user id; see `seed-pr-database.job.ts` (#3215).
 */
export const SEED_USER_ID = 'seed_user_clerkid_staging_001';

/** A key of `PRESET_BASE_SPECS`, so the spec and `PROGRAM_DEFAULTS` both resolve it. */
export const PROGRAM = '5-3-1';

/** Whole macrocycles logged before the current one. */
const COMPLETED_MACROCYCLES = 2;
/** Program weeks of the current macrocycle that are already past, and logged. */
const CURRENT_WEEKS_LOGGED = 4;

/** Each preset lift's first training max (lbs) and its bodyweight-ratio strength goal. */
const LIFT_START: Record<string, { startMax: number; goalRatio: number }> = {
  Squat: { startMax: 225, goalRatio: 1.5 },
  'Bench Press': { startMax: 185, goalRatio: 1.25 },
  Deadlift: { startMax: 275, goalRatio: 2.0 },
  'Overhead Press': { startMax: 115, goalRatio: 0.75 },
};

export interface SeedPlan {
  userSettings: Prisma.UserSettingsCreateManyInput;
  macrocycles: Prisma.MacrocycleCreateManyInput[];
  dashboard: Prisma.MacrocycleDashboardCreateManyInput;
  trainingMaxes: Prisma.TrainingMaxCreateManyInput[];
  trainingMaxHistory: Prisma.TrainingMaxHistoryCreateManyInput[];
  liftRecords: Prisma.LiftRecordCreateManyInput[];
  strengthGoals: Prisma.StrengthGoalCreateManyInput[];
}

/**
 * The seed user's data as of `now`: `COMPLETED_MACROCYCLES` finished macrocycles, then a
 * current one started `CURRENT_WEEKS_LOGGED` weeks ago with every workout before today
 * logged. No workout schedule is set, so workouts are dated spec-relatively, as the
 * dashboard dates them. No `LiftMetadata` is written, so each lift's built-in muscle groups
 * apply (ADR-036).
 *
 * Each set is logged at the weight the app plans it at (`computePlannedSets`: the training
 * max times `rowWorkPcts`, rounded to the row's increment), and an AMRAP row's extra
 * reps go on the top set (`topSetNum`), the set `amrap_gated` progression reads. So recalculating maxes from the
 * seeded sets moves no max down.
 */
export function buildSeedPlan(now: Date, userId: string = SEED_USER_ID): SeedPlan {
  const spec = PRESET_BASE_SPECS[PROGRAM];
  if (!spec) throw new Error(`No preset spec for "${PROGRAM}"`);

  // One entry per preset lift, in spec order, taking its increment from its first spec row.
  const lifts: { name: string; increment: number; startMax: number; goalRatio: number }[] = [];
  for (const row of spec) {
    if (lifts.some((lift) => lift.name === row.lift)) continue;
    const start = LIFT_START[row.lift];
    if (!start) throw new Error(`LIFT_START has no entry for the preset lift "${row.lift}"`);
    lifts.push({ name: row.lift, increment: row.increment, ...start });
  }
  // The training max a macrocycle (0-based) runs on: it rises by the lift's increment each one.
  const maxFor = (lift: (typeof lifts)[number], index: number) => lift.startMax + lift.increment * index;

  const keys = programWorkoutKeys(PROGRAM, spec);
  const macrocycleDays = Math.max(...keys.map((k) => k.week)) * 7;
  const today = toUTCMidnight(now);
  const currentStart = addDaysUTC(today, -CURRENT_WEEKS_LOGGED * 7);
  const currentNum = COMPLETED_MACROCYCLES + 1;
  const startWeekday = Object.values(Weekday).find(
    (day) => WEEKDAY_MAP[day.toLowerCase()] === currentStart.getUTCDay(),
  );
  if (!startWeekday) throw new Error(`No Weekday for UTC day index ${currentStart.getUTCDay()}`);

  const plan: SeedPlan = {
    userSettings: { userId, activeProgram: PROGRAM },
    macrocycles: [],
    dashboard: {
      userId,
      program: PROGRAM,
      macrocycleUnit: 'week',
      macrocycleNum: currentNum,
      macrocycleDate: currentStart,
      // As initializing a macrocycle names it (macrocycle-generation.service.ts).
      sheetName: `${PROGRAM}_Cycle_${currentNum}_${formatDateYYYYMMDD(currentStart)}`,
      macrocycleStartWeekday: startWeekday,
      programType: PROGRAM,
    },
    trainingMaxes: lifts.map((lift) => ({
      userId,
      program: PROGRAM,
      lift: lift.name,
      weight: maxFor(lift, COMPLETED_MACROCYCLES),
      dateUpdated: currentStart,
    })),
    trainingMaxHistory: [],
    liftRecords: [],
    strengthGoals: lifts.map((lift) => ({
      userId,
      program: PROGRAM,
      lift: lift.name,
      goalType: 'relative',
      unit: 'lbs',
      ratio: lift.goalRatio,
    })),
  };

  for (let index = 0; index <= COMPLETED_MACROCYCLES; index++) {
    const macrocycleNum = index + 1;
    const current = index === COMPLETED_MACROCYCLES;
    const start = addDaysUTC(currentStart, -(COMPLETED_MACROCYCLES - index) * macrocycleDays);

    // The max each macrocycle starts on, as tested at its start.
    for (const lift of lifts) {
      plan.trainingMaxHistory.push({
        userId,
        program: PROGRAM,
        lift: lift.name,
        weight: maxFor(lift, index),
        reps: 1,
        date: start,
        isPR: true,
        source: 'test',
        goalMet: false,
      });
    }

    let lastSession: Date | null = null;
    for (const [i, key] of keys.entries()) {
      const date = noScheduleWorkoutDateUTC(start, key.week, key.offset);
      if (date >= today) continue;
      lastSession = date;
      const occurrences = new Map<string, number>();
      for (const row of specRowsForWorkoutDay(spec, key.week, key.offset)) {
        const lift = lifts.find((l) => l.name === row.lift);
        if (!lift) throw new Error(`No seed data for ${row.lift}`);
        const occurrence = occurrences.get(row.lift) ?? 0;
        occurrences.set(row.lift, occurrence + 1);
        const workPcts: number[] = rowWorkPcts(row);
        for (const [s, pct] of workPcts.entries()) {
          const setNum = s + 1;
          const amrap = row.amrap === true && setNum === topSetNum(row);
          plan.liftRecords.push({
            userId,
            program: PROGRAM,
            macrocycleNum,
            workoutNum: i + 1,
            date,
            lift: row.lift,
            occurrence,
            setNum,
            weight: MROUND(maxFor(lift, index) * pct, row.increment),
            // A few reps past the prescription on the AMRAP set, varying by workout.
            reps: amrap ? setRepsTarget(row, setNum) + 1 + ((macrocycleNum + i) % 4) : setRepsTarget(row, setNum),
            notes: amrap ? 'AMRAP set' : '',
          });
        }
      }
    }

    plan.macrocycles.push({
      userId,
      program: PROGRAM,
      macrocycleNum,
      startDate: start,
      // As advancing closes a macrocycle: ended on its last session.
      endDate: current ? null : lastSession,
      status: current ? 'in-progress' : 'completed',
      origin: 'live',
    });
  }

  return plan;
}

/**
 * Writes `plan` for the seed user in one transaction, after deleting every row the user
 * already has, so a run either replaces the seed user's data or leaves it as it was (#1022).
 */
export async function writeSeedPlan(prisma: PrismaClient, plan: SeedPlan): Promise<void> {
  const userId = plan.userSettings.userId;
  await prisma.$transaction(
    async (tx) => {
      // Row-level security admits only this user's rows, for a role it applies to (issue #511).
      // A role that bypasses it, like the migrator's, ignores the setting.
      await tx.$queryRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      // The reset keeps the supplement stack and its log; the caffeine cutoff, which their log
      // records, lives on user_settings, so it's carried over to the recreated row.
      const kept = await tx.userSettings.findUnique({ where: { userId }, select: { supplementCaffeineCutoff: true } });
      await resetSeedUser(tx, userId);
      await tx.userSettings.create({ data: { ...plan.userSettings, ...kept } });
      await tx.macrocycle.createMany({ data: plan.macrocycles });
      await tx.macrocycleDashboard.create({ data: plan.dashboard });
      await tx.trainingMax.createMany({ data: plan.trainingMaxes });
      await tx.trainingMaxHistory.createMany({ data: plan.trainingMaxHistory });
      await tx.liftRecord.createMany({ data: plan.liftRecords });
      await tx.strengthGoal.createMany({ data: plan.strengthGoals });
    },
    { timeout: 60_000 },
  );
}

/** Tables the seed reset leaves alone, the supplement tables and the Google link; see `resetSeedUser`. */
export const SEED_KEPT_TABLES = [
  'googleSheetLink',
  'supplementChange',
  'supplementDayType',
  'supplementDose',
  'supplementItem',
  'supplementMixPart',
] as const;

/**
 * Deletes every row the seed user has, so each run writes the plan from scratch (#1022).
 * The user is synthetic and no Clerk token reaches it, so nothing else writes these rows.
 * `seed-plan.spec.ts` fails if a model with a `userId` field is missing here. That covers every
 * user-scoped table as long as each one names its owner `userId`, as all do today; the one child
 * table without it (`custom_program_spec`) cascades from `custom_program`.
 *
 * The supplement tables are the exception, in `SEED_KEPT_TABLES`, and the reset keeps them
 * whichever role runs it. The seed writes none of them. The app role can't delete from
 * `supplement_change`, which is append-only for it (ADR-046), and deleting the stack but not its
 * log would leave a history that replays to a different stack. The owner role, which the
 * documented staging command uses, could delete all five, but a reset that behaved differently by
 * role would be one more thing to get wrong, so all five stay as they are for both.
 * `writeSeedPlan` carries the caffeine cutoff, which the log also records, across the
 * `user_settings` row this deletes.
 *
 * `google_sheet_link` is kept too (#1432): deleting it without revoking its token would leave a
 * live Google grant the app could no longer reach. Unlink, which revokes, is the way to remove it
 * (ADR-047 decisions 10 and 14). A pending `google_oauth_request` holds no grant, so it goes.
 */
export async function resetSeedUser(tx: Prisma.TransactionClient, userId: string = SEED_USER_ID): Promise<void> {
  const where = { userId };
  await tx.liftRecord.deleteMany({ where });
  await tx.trainingMax.deleteMany({ where });
  await tx.missingMaxDismissal.deleteMany({ where });
  await tx.importSuggestionUsage.deleteMany({ where });
  await tx.supplementSuggestionUsage.deleteMany({ where });
  await tx.idempotencyKey.deleteMany({ where });
  await tx.macrocycleDashboard.deleteMany({ where });
  await tx.trainingMaxHistory.deleteMany({ where });
  await tx.bodyMeasurement.deleteMany({ where });
  await tx.strengthGoal.deleteMany({ where });
  await tx.workoutDateOverride.deleteMany({ where });
  await tx.workoutSkipOverride.deleteMany({ where });
  await tx.workoutLiftOverride.deleteMany({ where });
  await tx.workoutEndMark.deleteMany({ where });
  await tx.liftMetadata.deleteMany({ where });
  await tx.liftAlias.deleteMany({ where });
  await tx.customLift.deleteMany({ where });
  await tx.barbellComplex.deleteMany({ where });
  await tx.savedGroup.deleteMany({ where });
  await tx.proposedAddition.deleteMany({ where });
  await tx.programDayGroup.deleteMany({ where });
  await tx.phaseStretch.deleteMany({ where });
  await tx.liftModificationMax.deleteMany({ where });
  await tx.liftModification.deleteMany({ where });
  await tx.userSettings.deleteMany({ where });
  await tx.focusBlock.deleteMany({ where });
  await tx.focusDayState.deleteMany({ where });
  await tx.macrocycleScheduledWorkout.deleteMany({ where });
  await tx.macrocycle.deleteMany({ where });
  await tx.customProgram.deleteMany({ where });
  await tx.importBatch.deleteMany({ where });
  await tx.dataSnapshot.deleteMany({ where });
  await tx.googleOauthRequest.deleteMany({ where });
}
