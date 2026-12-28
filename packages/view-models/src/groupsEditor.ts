import {
  GROUP_KIND_LABELS,
  LIFT_CATALOG,
  groupKindOf,
  lookupLift,
  maxComplexRounds,
  savedGroupLiftsProblem,
} from '@lifting-logbook/core';
import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import type {
  BarbellComplexResponse,
  ComplexComponent,
  ComplexComponentResponse,
  ComplexInterval,
  SavedGroupResponse,
} from '@lifting-logbook/types';
import { toCustomLiftName, type CustomLiftName } from './liftNames';
import { describeInterval } from './workoutPlan';

/**
 * Settings → Groups (#1742): the rules of its two editors, the lifter's barbell complexes (#1495)
 * and their saved supersets and circuits, shared by the web page and the mobile screen (#3127) so
 * both build the same requests and say the same things. Each editor keeps its form's state as a
 * draft of strings, as typed, and turns it into a request or what to fix and where.
 */

export { describeInterval };

// ---------------------------------------------------------------------------------------------
// The lifts a complex or group can name
// ---------------------------------------------------------------------------------------------

/** A custom lift as the editors name it: by id and name, `archived` when deleted (#1293). */
export type GroupCustomLift = CustomLiftName;

/** A custom lift from the API as the editors take it; deleted ones too, to name a stored member. */
export const toGroupCustomLift = toCustomLiftName;

/** A lift a form offers: stored as `value` (a catalog lift's name or a custom lift's id), shown as `label`. */
export type GroupLiftOption = { value: string; label: string };

/** The catalog's lifts by name, then the lifter's custom lifts by id; a deleted one is never offered (#1293). */
export function groupLiftOptions(customLifts: readonly GroupCustomLift[]): GroupLiftOption[] {
  return [
    ...LIFT_CATALOG.map((l) => ({ value: l.name as string, label: l.name as string })),
    ...customLifts.filter((l) => !l.archived).map((l) => ({ value: l.id, label: l.name })),
  ];
}

/**
 * How to show a stored lift the form doesn't offer, such as a custom lift deleted since: marked
 * "(deleted)", or "(no longer a lift)" when it names no lift at all. `storedName` is what the API
 * showed for it.
 */
export function storedLiftLabel(value: string, storedName: string, customLifts: readonly GroupCustomLift[]): string {
  const { builtIn, custom } = lookupLift(value, customLifts);
  if (builtIn === undefined && custom === undefined) return `${storedName} (no longer a lift)`;
  if (custom?.archived) return `${custom.name} (deleted)`;
  return custom?.name ?? storedName;
}

// ---------------------------------------------------------------------------------------------
// What a failed save says
// ---------------------------------------------------------------------------------------------

/**
 * What a failed save of a complex or group says. A 404 on an edit means it was deleted elsewhere,
 * such as another tab or device: a retry can't succeed, so `gone` tells the caller to drop it from
 * the list. A 400 is the API's own refusal, in its words. `err` is read by its `status` and
 * `message` so this package needn't depend on the API client.
 */
export function groupSaveError(
  err: unknown,
  what: 'complex' | 'group',
  editing: boolean,
): { message: string; gone: boolean } {
  const status = err instanceof Error ? (err as Error & { status?: unknown }).status : undefined;
  if (editing && status === 404) return { message: `That ${what} was deleted elsewhere, so it wasn’t saved.`, gone: true };
  if (status === 400 && err instanceof Error) return { message: err.message, gone: false };
  return { message: `Couldn’t save the ${what}. Try again.`, gone: false };
}

// ---------------------------------------------------------------------------------------------
// Complexes
// ---------------------------------------------------------------------------------------------

/** The complex being written: a new one, or an existing one by id. */
export interface ComplexDraft {
  id: string | null;
  name: string;
  /** `lift` as stored: a catalog lift's name or a custom lift's id. `name` is what the API showed. */
  components: { lift: string; name: string; reps: string }[];
  /** Whether it is timed as intervals (#1556), and the timing as typed. */
  timed: boolean;
  timing: Record<keyof ComplexInterval, string>;
  /** Whether the saved complex has timing: a save that leaves an untimed one untimed sends none. */
  wasTimed: boolean;
  /** Its own training max in lbs as typed (#1571); empty for none. */
  trainingMax: string;
  /** Whether the saved complex has its own max: a save that leaves none sends none. */
  hadMax: boolean;
}

/** What a complex without timing offers when timing is turned on. */
export const DEFAULT_COMPLEX_TIMING: ComplexDraft['timing'] = { workSeconds: '60', restSeconds: '30', rounds: '5' };

/** A complex lift as a new row offers it: unchosen, at five reps. */
export const NEW_COMPLEX_COMPONENT: ComplexDraft['components'][number] = { lift: '', name: '', reps: '5' };

export const EMPTY_COMPLEX_DRAFT: ComplexDraft = {
  id: null,
  name: '',
  components: [NEW_COMPLEX_COMPONENT, NEW_COMPLEX_COMPONENT],
  timed: false,
  timing: DEFAULT_COMPLEX_TIMING,
  wasTimed: false,
  trainingMax: '',
  hadMax: false,
};

/** The draft of a saved complex. */
export function complexDraftOf(c: BarbellComplexResponse): ComplexDraft {
  return {
    id: c.id,
    name: c.name,
    components: c.components.map((x) => ({ lift: x.lift, name: x.name, reps: String(x.reps) })),
    // `!= null`: an API from before #1556 sends no `interval`.
    timed: c.interval != null,
    timing:
      c.interval != null ?
        {
          workSeconds: String(c.interval.workSeconds),
          restSeconds: String(c.interval.restSeconds),
          rounds: String(c.interval.rounds),
        }
      : DEFAULT_COMPLEX_TIMING,
    wasTimed: c.interval != null,
    // `!= null`: an API from before #1571 sends no `trainingMax`.
    trainingMax: c.trainingMax != null ? String(c.trainingMax) : '',
    hadMax: c.trainingMax != null,
  };
}

/**
 * A new complex's draft from a built-in one (#2088): its lifts and reps, under the first of
 * "<name> (copy)", "<name> (copy 2)", … that none of the lifter's complexes has, ignoring case as
 * the API does when it refuses a taken name.
 */
export function copyComplexDraftOf(builtIn: BarbellComplexResponse, own: readonly BarbellComplexResponse[]): ComplexDraft {
  const taken = new Set(own.map((c) => c.name.toLowerCase()));
  let name = `${builtIn.name} (copy)`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${builtIn.name} (copy ${n})`;
  return { ...EMPTY_COMPLEX_DRAFT, name, components: complexDraftOf(builtIn).components };
}

/** The field a refusal is about, so it can be marked invalid and point at the message. */
export type ComplexField = 'name' | `lift-${number}` | `reps-${number}` | keyof ComplexInterval | 'trainingMax';

/**
 * Each timing field's label and upper bound for a complex of `lifts` lifts. Each round takes a set
 * number per lift, so more lifts leave room for fewer rounds (`maxComplexRounds`).
 */
export const COMPLEX_TIMING_FIELDS: readonly {
  field: keyof ComplexInterval;
  label: string;
  max: (lifts: number) => number;
}[] = [
  { field: 'workSeconds', label: 'Work (seconds)', max: () => COMPLEX_LIMITS.MAX_INTERVAL_SECONDS },
  { field: 'restSeconds', label: 'Rest (seconds)', max: () => COMPLEX_LIMITS.MAX_INTERVAL_SECONDS },
  {
    field: 'rounds',
    label: 'Rounds, at most',
    max: (lifts) => Math.min(COMPLEX_LIMITS.MAX_ROUNDS, maxComplexRounds(lifts)),
  },
];

/** A complex's lifts in order, e.g. `Deadlift × 5 → Front Squat × 3`. */
export function describeComplexComponents(components: readonly ComplexComponentResponse[]): string {
  return components.map((c) => `${c.name} × ${c.reps}`).join(' → ');
}

/** A complex as a save sends it. */
export type ComplexRequest = {
  name: string;
  components: ComplexComponent[];
  interval?: ComplexInterval | null;
  trainingMax?: number | null;
};

/** The draft as a request, or what to fix and where. */
export function complexRequestOf(draft: ComplexDraft): ComplexRequest | { message: string; field: ComplexField } {
  const name = draft.name.trim();
  if (name === '') return { message: 'Give the complex a name.', field: 'name' };
  const components: ComplexComponent[] = [];
  for (const [i, c] of draft.components.entries()) {
    if (c.lift === '') return { message: `Choose lift ${i + 1}.`, field: `lift-${i}` };
    const reps = Number(c.reps);
    if (!Number.isInteger(reps) || reps < 1 || reps > COMPLEX_LIMITS.MAX_REPS) {
      return {
        message: `Reps for lift ${i + 1} must be a whole number from 1 to ${COMPLEX_LIMITS.MAX_REPS}.`,
        field: `reps-${i}`,
      };
    }
    components.push({ lift: c.lift, reps });
  }
  // Only clearing a max sends `null`, so a complex without one saves as it did before #1571.
  const typedMax = draft.trainingMax.trim();
  const maxValue = Number(typedMax);
  if (typedMax !== '' && (!Number.isFinite(maxValue) || maxValue <= 0 || maxValue > COMPLEX_LIMITS.MAX_TRAINING_MAX)) {
    return {
      message: `Training max must be a number above 0, up to ${COMPLEX_LIMITS.MAX_TRAINING_MAX}.`,
      field: 'trainingMax',
    };
  }
  const withMax: ComplexRequest =
    typedMax !== '' ? { name, components, trainingMax: maxValue }
    : draft.hadMax ? { name, components, trainingMax: null }
    : { name, components };
  // Only clearing timing sends `null`, so an untimed complex saves as it did before #1556.
  if (!draft.timed) return draft.wasTimed ? { ...withMax, interval: null } : withMax;
  const interval: ComplexInterval = { workSeconds: 0, restSeconds: 0, rounds: 0 };
  for (const { field, label, max: maxFor } of COMPLEX_TIMING_FIELDS) {
    const max = maxFor(components.length);
    const value = Number(draft.timing[field]);
    if (draft.timing[field].trim() === '' || !Number.isInteger(value) || value < 1 || value > max) {
      return { message: `${label} must be a whole number from 1 to ${max}.`, field };
    }
    interval[field] = value;
  }
  return { ...withMax, interval };
}

// ---------------------------------------------------------------------------------------------
// Saved supersets and circuits
// ---------------------------------------------------------------------------------------------

/** The group being written: a new one, or an existing one by id. */
export interface SavedGroupDraft {
  id: string | null;
  name: string;
  /** `lift` as stored: a catalog lift's name or a custom lift's id. `name` is what the API showed. */
  lifts: { lift: string; name: string }[];
}

/** A group lift as a new row offers it: unchosen. */
export const NEW_GROUP_LIFT: SavedGroupDraft['lifts'][number] = { lift: '', name: '' };

export const EMPTY_SAVED_GROUP_DRAFT: SavedGroupDraft = { id: null, name: '', lifts: [NEW_GROUP_LIFT, NEW_GROUP_LIFT] };

/** The draft of a saved group. */
export const savedGroupDraftOf = (g: SavedGroupResponse): SavedGroupDraft => ({
  id: g.id,
  name: g.name,
  lifts: g.lifts.map((l) => ({ ...l })),
});

/** "Superset" for two lifts, "Circuit" for three or more. */
export const savedGroupKindLabel = (lifts: number): string => GROUP_KIND_LABELS[groupKindOf(lifts)];

/** The field a refusal is about, so it can be marked invalid and point at the message. */
export type SavedGroupField = 'name' | `lift-${number}`;

/** The draft as a request, or what to fix and where. The lift check is the API's and the import's. */
export function savedGroupRequestOf(
  d: SavedGroupDraft,
  customLifts: readonly GroupCustomLift[],
): { name: string; lifts: string[] } | { message: string; field?: SavedGroupField } {
  const name = d.name.trim();
  if (name === '') return { message: 'Give the group a name.', field: 'name' };
  const unchosen = d.lifts.findIndex((l) => l.lift === '');
  if (unchosen !== -1) return { message: `Choose lift ${unchosen + 1}.`, field: `lift-${unchosen}` };
  const lifts = d.lifts.map((l) => l.lift);
  // A custom lift by its name, a catalog lift as chosen, and a stale stored lift as the API showed it.
  const label = (lift: string) => {
    const { builtIn, custom } = lookupLift(lift, customLifts);
    return custom?.name ?? (builtIn ? lift : d.lifts.find((l) => l.lift === lift)?.name || lift);
  };
  const problem = savedGroupLiftsProblem(lifts, label);
  if (problem === undefined) return { name, lifts };
  const repeat = lifts.findIndex((lift, i) => lifts.indexOf(lift) !== i);
  return repeat === -1 ? { message: problem } : { message: problem, field: `lift-${repeat}` };
}
