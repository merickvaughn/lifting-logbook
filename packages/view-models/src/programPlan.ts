import type {
  BarbellComplexResponse,
  MacrocycleDashboardResponse,
  LiftingProgramSpecResponse,
} from '@lifting-logbook/types';
import {
  PROGRAM_LENGTHS,
  baseSpecMesocycleWeeks,
  programLengthWeeks,
  readWarmUp,
  warmUpSets as countWarmUpSets,
  type ProgramLengthMeta,
} from '@lifting-logbook/core';
import { catalogProgramFor } from './programs';
import { isCustomProgramId } from './userPrograms';
import { liftDisplayName, workoutDateResolver, type WorkoutDay } from './workoutPlan';

// Phase rendering type. buildPhaseTemplate only emits 'training': a phase is a whole
// mesocycle, so Boring But Big's deload week (#1825) sits inside its mesocycle's phase.
// 'deload'/'test' (and their plan.module.css styles) are retained for phases that are a
// weekType-tagged week of their own. See issue #680.
export type PhaseType = 'training' | 'deload' | 'test';
export type PhaseStatus = 'completed' | 'in-progress' | 'upcoming';

/** Display labels for week types — never the raw enum value. */
export const WEEK_TYPE_LABELS: Record<PhaseType, string> = {
  training: 'Training',
  deload: 'Deload',
  test: 'Test week',
};

export const PHASE_STATUS_LABELS: Record<PhaseStatus, string> = {
  completed: 'Completed',
  'in-progress': 'In progress',
  upcoming: 'Upcoming',
};

export interface ProgramPhase {
  name: string;
  startWeek: number;
  endWeek: number;
  type: PhaseType;
  status: PhaseStatus;
}

export interface ProgramSummary {
  durationWeeks: number;
  frequency: number;
  /** Each lift the program plans, once: as stored, and as shown. */
  exercises: { lift: string; name: string }[];
  warmUpSets: number;
  workingSets: number;
}

/**
 * Resolves the canonical plan metadata for a program (issue #680). Registered
 * built-ins come from the core PROGRAM_LENGTHS registry; unregistered / custom
 * programs are one flat "repeating" span, as long as the length the lifter set
 * (#1552) or, with none, one block of their own defined length (pre-#680 behavior).
 */
export function resolveProgramPlanMeta(
  program: string,
  specs: LiftingProgramSpecResponse[],
): ProgramLengthMeta {
  const registered = PROGRAM_LENGTHS[program];
  // A built-in keeps its block and phase style, but runs any length chosen for this macrocycle
  // (#2675), which the page puts on `specs`.
  if (registered) return { ...registered, lengthWeeks: programLengthWeeks(program, specs) };
  return {
    lengthWeeks: programLengthWeeks(program, specs),
    mesocycleWeeks: baseSpecMesocycleWeeks(specs),
    phaseStyle: 'repeating',
  };
}

export type PhaseTemplate = {
  name: string;
  startWeek: number;
  endWeek: number;
  type: PhaseType;
};

/**
 * Builds the phase template from a program's canonical metadata — never from a
 * fabricated week count (issue #680). Every phase is a training phase:
 *
 *  - 'repeating' (Leangains, RPT, the 10×10): a single flat "Training" span.
 *    Progression comes from actual lift records via updateMaxes, not a scheduled
 *    weekly deload or a test week — so we never invent a "Test" phase.
 *  - 'mesocycle' (5/3/1, Boring But Big): one "Mesocycle N" training phase per
 *    repeating block, a deload week included.
 */
export function buildPhaseTemplate(meta: ProgramLengthMeta): PhaseTemplate[] {
  const { lengthWeeks, mesocycleWeeks, phaseStyle } = meta;
  if (lengthWeeks <= 0) return [];

  if (phaseStyle === 'mesocycle' && mesocycleWeeks > 1) {
    const phases: PhaseTemplate[] = [];
    let mesocycle = 1;
    for (let startWeek = 1; startWeek <= lengthWeeks; startWeek += mesocycleWeeks) {
      const endWeek = Math.min(startWeek + mesocycleWeeks - 1, lengthWeeks);
      phases.push({ name: `Mesocycle ${mesocycle}`, startWeek, endWeek, type: 'training' });
      mesocycle += 1;
    }
    return phases;
  }

  return [{ name: 'Training', startWeek: 1, endWeek: lengthWeeks, type: 'training' }];
}

/** The parts of the Macrocycle Dashboard response a phase's status reads. */
export type PhaseDashboard = Pick<
  MacrocycleDashboardResponse,
  'weeks' | 'dateOverrides' | 'loggedDates' | 'completedWorkoutNums' | 'skippedWorkoutNums'
>;

/**
 * Each phase of the Macrocycle Plan with its status, read from the macrocycle's
 * workouts (`days`, from `buildWorkoutDays`) the way the Macrocycle Dashboard
 * grid reads them:
 * - a phase is completed once every workout in it is logged or skipped;
 * - else it is in progress once a workout in it is logged or skipped, or dated
 *   today or earlier, each dated by {@link workoutDateResolver}. A skipped workout
 *   keeps its planned date, so a phase skipped ahead of its dates has to count it
 *   to read as started;
 * - else it is upcoming.
 *
 * `dashboard.weeks` is empty without a schedule, which is the default for a new
 * user, so status cannot come from its week summaries (issue #1036). This reads
 * the same in both modes: with a schedule, a week summary is completed exactly
 * when its workouts are logged or skipped, and lists them on the dates the
 * resolver gives.
 */
export function deriveProgramPhases(
  days: readonly Pick<WorkoutDay, 'workoutNum' | 'week' | 'date'>[],
  dashboard: PhaseDashboard,
  today: string,
  meta: ProgramLengthMeta,
): ProgramPhase[] {
  const dateOf = workoutDateResolver(dashboard);
  const completed = new Set(dashboard.completedWorkoutNums);
  const skipped = new Set(dashboard.skippedWorkoutNums);
  const done = (d: Pick<WorkoutDay, 'workoutNum'>) =>
    completed.has(d.workoutNum) || skipped.has(d.workoutNum);
  return buildPhaseTemplate(meta).map((p) => {
    const phaseDays = days.filter((d) => d.week >= p.startWeek && d.week <= p.endWeek);
    const status: PhaseStatus =
      phaseDays.length > 0 && phaseDays.every(done)
        ? 'completed'
        : phaseDays.some((d) => done(d) || dateOf(d) <= today)
          ? 'in-progress'
          : 'upcoming';
    return { ...p, status };
  });
}

/**
 * The Macrocycle Plan's estimated completion date: the latest date among the macrocycle's
 * workouts (`days`, from `buildWorkoutDays`), each dated as the Macrocycle Dashboard
 * dates it ({@link workoutDateResolver}).
 *
 * This is one definition for both modes (issue #1023):
 * - a schedule sets the pace, so 5-3-1's 24 days on Mon/Wed/Fri end in calendar
 *   week 8, not 12;
 * - a rescheduled workout moves the estimate whether or not there is a schedule.
 *
 * A program with no workouts completes on its start date.
 */
export function estimateCompletionDate(
  days: readonly Pick<WorkoutDay, 'workoutNum' | 'date'>[],
  dashboard: Pick<MacrocycleDashboardResponse, 'macrocycleStartDate' | 'weeks' | 'dateOverrides' | 'loggedDates'>,
): string {
  const dateOf = workoutDateResolver(dashboard);
  return days.reduce((last, day) => {
    const date = dateOf(day);
    return date > last ? date : last;
  }, dashboard.macrocycleStartDate);
}

/** `complexes` names the rows that plan a complex (#1495), by {@link liftDisplayName}. */
export function deriveProgramSummary(
  specs: LiftingProgramSpecResponse[],
  program: string,
  complexes: readonly Pick<BarbellComplexResponse, 'id' | 'name'>[] = [],
): ProgramSummary {
  // Duration is the canonical program length (single source of truth, issue #680),
  // not Math.max(...specs.week) — the stored spec is only a repeating block, so
  // Leangains would otherwise report "1 total week" against its advertised 12.
  const durationWeeks = programLengthWeeks(program, specs);

  const week1Specs = specs.filter((s) => s.week === 1);
  const frequency = new Set(week1Specs.map((s) => s.offset)).size;

  const exercises = [...new Set(specs.map((s) => s.lift))].map((lift) => ({
    lift,
    name: liftDisplayName(lift, complexes),
  }));

  const firstSpec = week1Specs[0];
  // A named ramp, sets with reps or stored fractions (#2697), counted as they plan.
  const warmUpSets = countWarmUpSets(readWarmUp(firstSpec?.warmUpPct)).length;
  const workingSets = firstSpec?.sets ?? 0;

  return { durationWeeks, frequency, exercises, warmUpSets, workingSets };
}

/**
 * The program's name for the program view's heading, never a raw id (#976): the catalog's name for
 * a built-in, the lifter's name for a custom program. `customPrograms` is null when they couldn't
 * be read, and the heading then says "Custom program"; an id that is neither is shown as it is.
 */
export function programDisplayName(
  program: string,
  customPrograms: readonly { id: string; name: string }[] | null,
): string {
  const builtIn = catalogProgramFor(program);
  if (builtIn) return builtIn.name;
  if (!isCustomProgramId(program)) return program;
  return customPrograms?.find((p) => p.id === program)?.name ?? 'Custom program';
}

/**
 * What the program view's editor link opens (#976): a custom program to edit, or a copy of a
 * built-in one by its catalog id, since a built-in can't be changed in place. Null for an id that
 * is neither, which opens the programs list instead.
 */
export type ProgramEditorTarget =
  | { mode: 'edit'; id: string; label: 'Edit Program' }
  | { mode: 'clone'; template: string; label: 'Customize Program' };

export function programEditorTarget(program: string): ProgramEditorTarget | null {
  if (isCustomProgramId(program)) return { mode: 'edit', id: program, label: 'Edit Program' };
  const template = catalogProgramFor(program);
  return template ? { mode: 'clone', template: template.id, label: 'Customize Program' } : null;
}
