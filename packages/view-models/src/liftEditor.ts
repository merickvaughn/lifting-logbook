import {
  buildMuscleTargetResolver,
  canonicalMuscleGroup,
  defaultMuscleTargetsFor,
  isSameLift,
  lookupByLift,
  type ResolvedMuscleTargets,
} from '@lifting-logbook/core';
import type {
  LiftMetadataResponse,
  LiftModificationMaxMode,
  LiftModificationResponse,
  MuscleTargets,
  PatchLiftMetadataRequest,
  UpdateLiftModificationRequest,
} from '@lifting-logbook/types';
import { lifterDemoUrlFor, otherLinkedNames } from './lifterDemoUrl';
import type { CustomLiftName } from './liftNames';
import { parseProgressionDraft, type ProgressionDraft } from './progression';

// The lift editor's rules, moved from apps/web's LiftEditor and its page so the phone's editor
// fills and saves a lift the same way (#3523).

/** What the lift editor starts from, as the web's edit page works it out. */
export interface LiftEditorForm {
  /** The muscle lists aren't taken from here; `muscles` is their one source (#1017). */
  metadata: LiftMetadataResponse;
  /** The lift's effective muscles, resolved from the row the form is filled from (#1017). */
  muscles: ResolvedMuscleTargets;
  /** The built-in defaults for the lift's name, or null when it has none. */
  defaultMuscles: MuscleTargets | null;
  /**
   * The lift's other names with a how-to link stored (#2293). A changed link is cleared from them,
   * so the one saved here shows whichever name a workout uses.
   */
  otherLinks: string[];
}

/** A lift's metadata with nothing set. */
export function emptyLiftMetadata(lift: string): LiftMetadataResponse {
  return {
    lift,
    muscleGroups: [],
    secondaryMuscleGroups: [],
    substitutions: [],
    foundational: false,
    progression: null,
    progressionIncrement: null,
    repsLow: null,
    repsHigh: null,
    demoUrl: null,
  };
}

/**
 * The editor's starting values for `lift`, from every stored metadata row (not the single-lift
 * read, #1017) and the custom lifts, or null when those couldn't be read.
 *
 * The lift's own row is the one stored under its name, or under its URL-encoded name, which the
 * editor saved before #1017 and the API retires on the next save. With no row of its own, the lift
 * follows the one under its other spelling, and a save gives it a row that outranks that one; filling
 * the form from what applies now keeps a save of the link alone from blanking the rest (#2293). The
 * link is the one the workouts show, under whichever of its names it is stored. With no custom
 * lifts read, no other name's link is cleared: a custom lift named like a catalog lift would look
 * like it, and lose its own link.
 */
export function liftEditorForm(
  rows: readonly LiftMetadataResponse[],
  customLifts: readonly CustomLiftName[] | null,
  lift: string,
): LiftEditorForm {
  const encoded = encodeURIComponent(lift);
  const own =
    rows.find((meta) => meta.lift === lift) ?? (encoded === lift ? undefined : rows.find((meta) => meta.lift === encoded));
  const row = own ?? lookupByLift(rows.map((meta) => [meta.lift, meta] as const))(lift);
  const metadata: LiftMetadataResponse = {
    ...(row ?? emptyLiftMetadata(lift)),
    lift,
    demoUrl: lifterDemoUrlFor(rows, customLifts ?? [])(lift) ?? null,
  };
  return {
    metadata,
    // The muscles the lift counts toward now, which are the ones a save writes: its own row's, else
    // what the set counts resolve, which cross fewer names than the rest (`lookupByStoredId`).
    muscles: buildMuscleTargetResolver(own ? [metadata] : rows.filter((meta) => isSameLift(meta.lift, lift)))(lift),
    defaultMuscles: defaultMuscleTargetsFor(lift) ?? null,
    otherLinks: customLifts ? otherLinkedNames(rows, customLifts, lift) : [],
  };
}

/** Equal as sets of muscles, ignoring case and order, as the resolver reads them. */
export function sameMuscles(a: readonly string[], b: readonly string[]): boolean {
  const key = (list: readonly string[]) =>
    [...new Set(list.map((m) => canonicalMuscleGroup(m).toLowerCase()).filter(Boolean))].sort().join('|');
  return key(a) === key(b);
}

const NO_MUSCLES: MuscleTargets = { primary: [], secondary: [] };

/**
 * Whether the chosen muscles are the lift's defaults, and the editor's line saying where they come
 * from. Both lists empty is how a row says "use the defaults", so lists equal to the defaults are
 * saved that way: the lift then follows any later change to them (ADR-036).
 */
export function muscleSource(
  primary: readonly string[],
  secondary: readonly string[],
  defaultMuscles: MuscleTargets | null,
): { usesDefaults: boolean; source: string } {
  const defaults = defaultMuscles ?? NO_MUSCLES;
  const bothEmpty = primary.length === 0 && secondary.length === 0;
  const usesDefaults =
    bothEmpty || (sameMuscles(primary, defaults.primary) && sameMuscles(secondary, defaults.secondary));
  let source: string;
  if (!usesDefaults) source = 'Your own.';
  else if (!defaultMuscles) source = 'None set. This lift’s sets aren’t counted toward any muscle.';
  else if (bothEmpty) source = 'Built-in defaults, which apply when both lists are empty.';
  else source = 'Built-in defaults.';
  return { usesDefaults, source };
}

/**
 * The how-to link to save (#2293): `https://` goes in front of one typed with no scheme, as
 * "www.instagram.com/p/x". One with a scheme goes as typed, for the API to accept or refuse.
 */
export function demoUrlToSave(typed: string): string | null {
  const url = typed.trim();
  if (url === '') return null;
  return /^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`;
}

/** What the lift editor holds when Save Changes is pressed. */
export interface LiftEditorDraft {
  primary: readonly string[];
  secondary: readonly string[];
  substitutions: readonly string[];
  foundational: boolean;
  progression: ProgressionDraft;
  /** The link as typed. */
  demoUrl: string;
}

/**
 * The `PATCH /lifts/{lift}/metadata` body Save Changes sends, and whether the link changed from
 * `initialDemoUrl` (so the lift's other names' links are cleared after it), or the progression's
 * error.
 */
export function liftMetadataPatch(
  draft: LiftEditorDraft,
  defaultMuscles: MuscleTargets | null,
  initialDemoUrl: string | null,
): { body: PatchLiftMetadataRequest; link: string | null; linkChanged: boolean } | { error: string } {
  const parsed = parseProgressionDraft(draft.progression, { incrementWithoutType: true });
  if ('error' in parsed) return { error: parsed.error };
  const { usesDefaults } = muscleSource(draft.primary, draft.secondary, defaultMuscles);
  const link = demoUrlToSave(draft.demoUrl);
  return {
    body: {
      muscleGroups: usesDefaults ? [] : [...draft.primary],
      secondaryMuscleGroups: usesDefaults ? [] : [...draft.secondary],
      substitutions: [...draft.substitutions],
      foundational: draft.foundational,
      progression: parsed.values.type,
      progressionIncrement: parsed.values.increment,
      repsLow: parsed.values.repsLow,
      repsHigh: parsed.values.repsHigh,
      demoUrl: link,
    },
    link,
    linkChanged: link !== initialDemoUrl,
  };
}

/** The choices for which max a modification plans from and moves (#1153). */
export const MODIFICATION_MAX_MODES: readonly { value: LiftModificationMaxMode; label: string }[] = [
  { value: 'none', label: "Plans from the lift's max and moves no max" },
  { value: 'lift', label: "Plans from and moves the lift's max" },
  { value: 'own', label: 'Plans from and moves its own max' },
];

/** What a modification's row holds when its Save is pressed. */
export interface ModificationDraft {
  name: string;
  description: string;
  maxMode: LiftModificationMaxMode;
  takesAmount: boolean;
  /** The default amount as typed. */
  defaultAmount: string;
  /** Its own max as typed. */
  max: string;
}

/**
 * A modification row's save: the changed fields to send, and the own max to put (undefined leaves
 * it as it is: none yet, until a set logged with it starts one), or what to fix first.
 */
export function modificationSave(
  saved: LiftModificationResponse,
  draft: ModificationDraft,
): { changes: UpdateLiftModificationRequest; weight: number | undefined } | { error: string } {
  const trimmed = draft.name.trim();
  if (!trimmed) return { error: 'Enter a name.' };
  const weight = draft.maxMode === 'own' && draft.max.trim() !== '' ? Number(draft.max) : undefined;
  if (weight !== undefined && !(weight > 0)) return { error: 'Enter a max above 0.' };
  // A default is kept only while the modification takes an amount; blank means none.
  const defaultAmount = draft.takesAmount && draft.defaultAmount.trim() !== '' ? Number(draft.defaultAmount) : null;
  if (defaultAmount !== null && !(defaultAmount >= 0)) return { error: 'Enter a default amount of 0 or more.' };
  return {
    changes: {
      ...(trimmed !== saved.name && { name: trimmed }),
      ...(draft.description !== saved.description && { description: draft.description }),
      ...(draft.maxMode !== saved.maxMode && { maxMode: draft.maxMode }),
      ...(draft.takesAmount !== saved.takesAmount && { takesAmount: draft.takesAmount }),
      // Turning the amount off clears the default on the API, so it is sent only while on.
      ...(draft.takesAmount && defaultAmount !== saved.defaultAmount && { defaultAmount }),
    },
    weight,
  };
}
