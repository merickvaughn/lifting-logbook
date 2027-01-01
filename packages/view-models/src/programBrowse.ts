import { getScheduleWorkoutsPerWeek } from '@lifting-logbook/core';
import type { UserWorkoutSchedule } from '@lifting-logbook/types';

import { PROGRAMS, type Experience, type Goal, type Program, type Purpose } from './programs';

export { PROGRAMS, type Experience, type Goal, type Program, type Purpose };

/**
 * Browsing the built-in programs, as the web's Programs → Browse Programs and the phone's
 * Programs screen show them (#3151): the filters, the grouping by level, the empty list's words
 * and the switch's words. The screens only draw what this returns.
 */

export const EXPERIENCE_LEVELS: readonly Experience[] = ['beginner', 'intermediate', 'advanced'];

/** "beginner" → "Beginner". */
export function experienceLabel(level: Experience): string {
  return level.charAt(0).toUpperCase() + level.slice(1);
}

export const GOAL_OPTIONS: readonly { label: string; value: 'all' | Goal }[] = [
  { label: 'All Goals', value: 'all' },
  { label: '💪 Strength', value: 'strength' },
  { label: '📈 Muscle Gain', value: 'muscle-gain' },
  { label: '⚖️ Body Composition', value: 'body-composition' },
  { label: '🔥 Fat Loss', value: 'fat-loss' },
];

export type BrowseFilters = {
  experience: Experience | 'all';
  goal: Goal | 'all';
  /** Show the "coming soon" programs too. They stay unselectable. */
  showUnavailable: boolean;
};

export type BrowseResult = {
  /** The programs that match, in catalog order. */
  programs: Program[];
  /**
   * The matches under their level, levels with none left out, when every level is shown; null
   * when one level is chosen, and the list isn't grouped.
   */
  tiers: { level: Experience; programs: Program[] }[] | null;
  /** Said when nothing matches; see {@link browseEmptyMessage}. */
  emptyMessage: string;
};

/** The built-in programs that match the filters, grouped by level when all levels are shown. */
export function browsePrograms(filters: BrowseFilters, programs: readonly Program[] = PROGRAMS): BrowseResult {
  const matchesLevelAndGoal = (p: Program) =>
    (filters.experience === 'all' || p.experience === filters.experience) &&
    (filters.goal === 'all' || p.goals.includes(filters.goal));
  const matches = programs.filter((p) => (filters.showUnavailable || p.available) && matchesLevelAndGoal(p));
  // Programs hidden only by the "coming soon" filter: they'd match if shown. A lifter whose filter
  // matches only those is pointed at the toggle rather than left with a blank list.
  const hidden = filters.showUnavailable ? 0 : programs.filter((p) => !p.available && matchesLevelAndGoal(p)).length;
  const tiers =
    filters.experience === 'all'
      ? EXPERIENCE_LEVELS.map((level) => ({ level, programs: matches.filter((p) => p.experience === level) })).filter(
          (t) => t.programs.length > 0,
        )
      : null;
  return { programs: matches, tiers, emptyMessage: browseEmptyMessage(hidden) };
}

/** Why the list is empty: the "coming soon" filter hid `hidden` matches, or nothing matches. */
export function browseEmptyMessage(hidden: number): string {
  return hidden > 0
    ? `No available programs match this filter. Turn on “Show coming soon” to preview ${hidden} in development.`
    : 'No programs match this filter.';
}

/**
 * What switching to a program asks, under "Switch to {name}?". A switch ends no workout: one
 * started and not finished stays so under the current program, and is the one carried on with
 * after switching back (#3476).
 */
export function switchProgramBody(programName: string, currentProgramId: string | null): string {
  const current = currentProgramId ? 'your current program' : 'your dashboard';
  const started = currentProgramId
    ? ' A workout you’ve started and not finished stays unfinished there: switch back to finish it.'
    : '';
  return `${programName} will become your active program. Your existing lift history and training maxes for ${current} are preserved and remain accessible.${started}`;
}

/** A switch that failed: the API's message, or a general one. */
export function switchProgramError(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Failed to switch program.';
}

/** "3 workouts/week", from a schedule. */
export function workoutsPerWeekLabel(schedule: UserWorkoutSchedule): string {
  const n = getScheduleWorkoutsPerWeek(schedule);
  return `${n} workout${n !== 1 ? 's' : ''}/week`;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A workout schedule in a line: "Mon / Wed / Fri", or each week of a rotating one. */
export function formatSchedule(schedule: UserWorkoutSchedule): string {
  if (schedule.type === 'fixed' && schedule.days) {
    return schedule.days.map((d) => DAY_NAMES[d]).join(' / ');
  }
  if (schedule.type === 'rotating' && schedule.weeks) {
    return schedule.weeks.map((week, i) => `Week ${i + 1}: ${week.map((d) => DAY_NAMES[d]).join('/')}`).join(' · ');
  }
  return 'Custom schedule';
}

/**
 * Each purpose badge's fill. White badge text must reach 4.5:1 on each
 * (scripts/check-theme-contrast.test.mjs).
 */
export const PURPOSE_COLORS: Readonly<Record<Purpose, string>> = {
  Strength: '#d63031',
  Hypertrophy: '#2471a3',
  Bodybuilding: '#8e44ad',
  Powerlifting: '#c0392b',
  Sports: '#1e8449',
  Beginner: '#1e8449',
  Intermediate: '#b45309',
};
