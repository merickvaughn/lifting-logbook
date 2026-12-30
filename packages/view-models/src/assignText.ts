import type {
  AssignStartReason,
  AssignStatusReason,
  AssignStoredPlacement,
  ImportAssignResponse,
  ImportOverwriteCounts,
  ImportSuggestion,
  MacrocycleStatus,
} from '@lifting-logbook/types';
import { fmtDay, type AssignDraft, type SessionChoice } from './assignDraft';
import { PROGRAMS } from './programs';
import { STATUS_LABEL } from './history';

// The Assign step's wording (#1256), shared by the web and mobile wizards (#3290) so both say the
// same thing about the same grouping.

/** A program's display name: a custom program's own, or the built-in catalog's. */
export function programNamer(res: ImportAssignResponse): (id: string) => string {
  const custom = new Map(res.programs.map((p) => [p.id, p.name]));
  return (id) => custom.get(id) ?? PROGRAMS.find((p) => p.id === id)?.name ?? id;
}

/** Why a macrocycle starts where the server put its start. */
export function startWhy(reason: AssignStartReason, name: (id: string) => string): string {
  switch (reason.kind) {
    case 'first-session':
      return 'The first workout in the file';
    case 'gap':
      return `New macrocycle: a ${reason.days}-day break`;
    case 'previous-run-finished':
      return 'New macrocycle: the run before it was finished';
    case 'program-column-changed':
      return `New macrocycle: the file’s Program column changes to ${name(reason.to)}`;
    case 'lift-outside-program':
      return `New macrocycle: ${reason.lifts.join(', ')} isn’t in the program before it`;
    case 'set-order-changed':
      return 'New macrocycle: the order of sets changes';
    case 'previous-fits-no-program':
      return 'New macrocycle: the workouts before it fit no program';
    case 'workout-number-fell-back':
      return `New macrocycle: the workout number drops from ${reason.from} to ${reason.to}`;
    case 'file-macrocycle':
      return `Your file’s macrocycle ${reason.macrocycleNum}`;
  }
}

/** Why the server gave a macrocycle its status. */
export function statusWhy(reason: AssignStatusReason): string {
  switch (reason.kind) {
    case 'all-workouts-done':
      return 'Every workout of the program was done.';
    case 'next-is-restart':
      return 'The program starts again after it.';
    case 'next-is-different-program':
      return 'A different program follows it.';
    case 'next-is-unmatched':
      return 'Workouts that fit no program follow it.';
    case 'last-session-stale':
      return `The last workout was ${reason.daysBeforeImport} days before this import.`;
    case 'past-expected-length':
      return `${reason.weeksSinceStart} weeks since it started, past the program’s length.`;
    case 'inside-expected-length':
      return `${reason.weeksSinceStart} weeks since it started, inside the program’s length.`;
    case 'open-ended':
      return 'A custom program has no set length, so choose a status.';
    case 'unmatched':
      return 'These workouts fit no program you have, so choose a status.';
  }
}

/** A macrocycle's status, or that it needs one. */
export const statusText = (status: MacrocycleStatus | null) => (status ? STATUS_LABEL[status] : 'Status needed');

/**
 * How a stretch, as the server suggested it, meets stored macrocycles (#1294, decision 14). Null
 * when it forms a macrocycle of its own.
 */
export function storedNote(stored: AssignStoredPlacement, name: (id: string) => string): string | null {
  switch (stored.kind) {
    case 'new':
      return null;
    case 'already-imported':
      return 'Already imported: every row is already stored, so this writes nothing.';
    case 'joins': {
      const n = stored.newWorkouts;
      return `${n} new workout${n === 1 ? '' : 's'} join${n === 1 ? 's' : ''} macrocycle ${stored.macrocycleNum}.`;
    }
    case 'overlaps':
      return `Overlaps stored macrocycles it can’t join: ${stored.macrocycles
        .map((m) => `${name(m.program)} macrocycle ${m.macrocycleNum}`)
        .join(', ')}. It forms its own.`;
  }
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a replace removes and shortens, in a sentence. */
export function overwriteSummary(c: ImportOverwriteCounts): string {
  if (c.sets === 0 && c.macrocycles === 0 && c.shortened === 0) return 'Nothing stored is in this scope.';
  const current = c.current > 0 ? `, ${c.current === 1 ? 'one of them your current macrocycle' : `${c.current} of them current`}` : '';
  const removes = `Removes ${plural(c.sets, 'set')} and ${plural(c.macrocycles, 'macrocycle')}${current}.`;
  return c.shortened > 0 ? `${removes} Shortens ${plural(c.shortened, 'macrocycle')} at the range’s edges.` : removes;
}

/**
 * How long a range's days must stay put before it's counted, so typing a year into a date field
 * reads the history once rather than once per valid date along the way.
 */
export const RANGE_COUNT_DELAY_MS = 400;

/** The scopes a replace can cover, with what each takes in. */
export const OVERWRITE_SCOPES: ReadonlyArray<{ kind: 'all' | 'imported' | 'range'; label: string; detail: string }> = [
  {
    kind: 'all',
    label: 'All history',
    detail: 'Every macrocycle and set in every program, current macrocycles and non-cycle workouts included.',
  },
  {
    kind: 'imported',
    label: 'All imported history',
    detail: 'Keeps the macrocycles you started in the app and the workouts you recorded by hand.',
  },
  {
    kind: 'range',
    label: 'A date range',
    detail: 'The sets between two days. A macrocycle that runs past either day is shortened, not removed.',
  },
];

/** Where a lone or unnumbered workout can go. Each control's name holds its visible label, so a voice command naming the label finds it. */
export const SESSION_CHOICES: Record<SessionChoice, { label: string; name: (day: string) => string }> = {
  earlier: { label: 'With the earlier macrocycle', name: (d) => `File the ${d} workout with the earlier macrocycle` },
  later: { label: 'With the later macrocycle', name: (d) => `File the ${d} workout with the later macrocycle` },
  'non-cycle': { label: 'As a non-cycle workout', name: (d) => `Store the ${d} workout as a non-cycle workout` },
  exclude: { label: 'Leave out', name: (d) => `Leave out the ${d} workout` },
};

/** What setting every macrocycle's program did, counting only the ones it changed (#1492). */
export function everyProgramNote(programs: readonly string[], program: string, name: (id: string) => string): string {
  const total = programs.length;
  const changed = programs.filter((p) => p !== program).length;
  return changed === 0
    ? `All ${total} macrocycles are already under ${name(program)}.`
    : changed === total
      ? `Filed all ${total} macrocycles under ${name(program)}.`
      : `Filed ${changed} of ${total} macrocycles under ${name(program)}; the others already were.`;
}

/** What setting every macrocycle's status did; `statuses` leaves out a continued run's (#1492). */
export function everyStatusNote(statuses: ReadonlyArray<MacrocycleStatus | null>, status: MacrocycleStatus): string {
  const total = statuses.length;
  const changed = statuses.filter((s) => s !== status).length;
  const label = STATUS_LABEL[status];
  return changed === 0
    ? `${plural(total, 'macrocycle')} already ${total === 1 ? 'has' : 'have'} the status ${label}.`
    : changed === total
      ? `Gave ${plural(total, 'macrocycle')} the status ${label}.`
      : `Gave ${changed} of ${total} macrocycles the status ${label}; the others already had it.`;
}

/** How many decisions still hold the lifter at Assign. */
export const decisionsLeftText = (left: number) =>
  left === 0 ? 'Nothing left to decide. Continue to Preview.' : `${left} decision${left === 1 ? '' : 's'} left before Preview.`;

const SUGGESTION_CHOICE_TEXT = {
  earlier: 'with the earlier macrocycle',
  later: 'with the later macrocycle',
  'non-cycle': 'as a non-cycle workout',
  exclude: 'by leaving it out',
} as const;

/** What an AI suggestion would do, in words, which also names its Accept and Dismiss buttons (#1174). */
export function describeSuggestion(s: ImportSuggestion, programName: (id: string) => string, draft: AssignDraft): string {
  const stretchAt = (date: string) => {
    const found = draft.stretches.find((x) => x.sessions[0]?.date === date);
    return `${found ? programName(found.program) : 'The macrocycle'} from ${fmtDay(date)}`;
  };
  switch (s.kind) {
    case 'boundary':
      return s.action === 'add' ? `Start a new macrocycle on ${fmtDay(s.date)}` : `Join ${stretchAt(s.date)} with the macrocycle before it`;
    case 'lone':
      return `File the ${fmtDay(s.date)} workout ${SUGGESTION_CHOICE_TEXT[s.choice]}`;
    case 'note':
      return s.from && s.to ? `Note on ${fmtDay(s.from)} to ${fmtDay(s.to)}` : s.from ? `Note on ${fmtDay(s.from)}` : 'Note';
  }
}

/** Why the server dropped some suggestions, for one suggestion or several. */
export const SUGGESTION_DROP_TEXT = {
  malformed: (one: boolean) => (one ? 'it wasn’t readable' : 'they weren’t readable'),
  'unknown-lift': (one: boolean) => (one ? 'it named a lift that isn’t in this file' : 'they named lifts that aren’t in this file'),
  'out-of-range': (one: boolean) => (one ? 'it didn’t fit the workouts in this file' : 'they didn’t fit the workouts in this file'),
} as const;
