import { CustomLift } from '@lifting-logbook/types';
import { LIFT_CATALOG } from './lifts';

/**
 * Pre-built exercise slot maps for the built-in program templates.
 *
 * A slot map translates the `lift` field from LiftingProgramSpec (which may be
 * an abbreviated or program-specific name) to a canonical catalog Lift id.
 * Existing call sites require no changes — pass DEFAULT_SLOT_MAP to resolveLift.
 */

/**
 * The reserved built-in lift names: full names, the RPT spreadsheet's CSV
 * abbreviations, and the catalog ids they map to. It covers every lift the 5/3/1
 * template uses, but not every lift Leangains and RPT use.
 *
 * Those presets also use catalog display names ("Romanian Deadlift", "Cable Row",
 * "Leg Curl") and per-entry aliases ("Weighted Pull-ups", "Calf Raises"), which
 * `builtInLiftFor` resolves. `builtInLift.test.ts` lists them as this map's
 * exceptions. They stay out of it because every key here is reserved: the
 * custom-lift create/rename guard refuses it (`canonicalAliasFor`), and it
 * outranks a same-named custom lift (`lookupLift`, `buildEffectiveSlotMap`). A
 * lifter may already have a custom lift under one of those names, so reserving
 * them would shadow it (ADR-036 Amendment 3, issue #1015).
 */
export const DEFAULT_SLOT_MAP: Readonly<Record<string, string>> = {
  // Full names
  'Squat':           'back-squat',
  'Bench Press':     'bench-press',
  'Deadlift':        'deadlift',
  'Overhead Press':  'overhead-press',
  'Barbell Row':     'barbell-row',
  'Chin-up':         'chin-up',
  'Cable Curls':     'cable-curl',
  'Calf Raise':      'calf-raise',
  'Dips':            'dip',
  'Face Pulls':      'face-pull',
  'Cable Lat Raise': 'lateral-raise',
  'Upright Row':     'upright-row',

  // RPT CSV-abbreviated slot names (where they differ from canonical)
  'Bench P.':    'bench-press',
  'BB Row':      'barbell-row',
  'Dip':         'dip',
  'OH Press':    'overhead-press',
  'OH Press-HV': 'overhead-press',
  'CBL Curls':   'cable-curl',
  'C. Lat Raise': 'lateral-raise',
  'Lat Raise':    'lateral-raise',

  // Canonical IDs map to themselves so that rows pre-resolved by liftOverrides pass
  // strict validation without requiring a separate display-name alias.
  'back-squat':     'back-squat',
  'bench-press':    'bench-press',
  'deadlift':       'deadlift',
  'overhead-press': 'overhead-press',
  'barbell-row':    'barbell-row',
  'chin-up':        'chin-up',
  'cable-curl':     'cable-curl',
  'calf-raise':     'calf-raise',
  'dip':            'dip',
  'face-pull':      'face-pull',
  'lateral-raise':  'lateral-raise',
  'upright-row':    'upright-row',
};

/**
 * Every string DEFAULT_SLOT_MAP resolves — its keys (the human-readable
 * abbreviations/display names it accepts, e.g. "Squat", "Bench P.") AND its
 * values (the canonical ids, e.g. "back-squat"). Used by the REVIEW step's
 * lift-catalog autocomplete datalist and the custom-lift guards below; the full
 * set of names import recognizes is IMPORT_LIFT_ALIASES. Checking only the
 * canonical-id values (an earlier
 * version of this file exported that subset alone as `CANONICAL_LIFT_IDS`,
 * since removed as unused once this superseded it) meant a perfectly valid
 * alias like "Squat" read as unrecognized, offering to create a duplicate
 * lift that DEFAULT_SLOT_MAP's own collision precedence then permanently
 * shadowed (issue #911 review).
 */
// readonly + Object.freeze, not a plain mutable string[]: canonicalAliasFor
// below caches a lowercased index derived from this array under the stated
// invariant that it "never goes stale" — a type that permits mutation (this
// is exported through the package barrel, so any consumer could push/sort it)
// would make that comment a claim the compiler doesn't back, the same
// overclaiming-comment pattern this PR's review has already had to correct
// more than once (#911 review, fourth pass).
export const ALL_SLOT_MAP_ALIASES: readonly string[] = Object.freeze([
  ...new Set([...Object.keys(DEFAULT_SLOT_MAP), ...Object.values(DEFAULT_SLOT_MAP)]),
]);

/**
 * Builds a per-request slot map that recognizes a user's custom lifts alongside
 * the built-in DEFAULT_SLOT_MAP (issue #911). Each custom lift is keyed by both
 * its display name (so an import row whose raw text matches it resolves without
 * requiring a manual remap) and its own id (self-mapping, mirroring
 * DEFAULT_SLOT_MAP's canonical-id self-mapping block above — so a row already
 * pre-resolved to a custom lift's id, e.g. via liftOverrides, passes strict
 * validation without a separate name-based alias).
 *
 * DEFAULT_SLOT_MAP always wins on a name collision: its keys are shared,
 * global vocabulary that every program template and every user's imports rely
 * on, so a custom lift must never be able to shadow a canonical abbreviation
 * (e.g. a custom lift literally named "Squat" must not silently redirect
 * canonical squat imports into that one user's custom lift).
 *
 * Built on a null-prototype object, and validateLiftImport/validateLiftImportSoft
 * check membership with Object.hasOwn rather than the `in` operator — a lift
 * whose custom name is "toString", "constructor", "__proto__", etc. must not
 * silently resolve to an inherited Object.prototype member instead of failing
 * validation like any other unrecognized name (issue #911 review).
 */
export function buildEffectiveSlotMap(
  customLifts: readonly CustomLift[],
): Record<string, string> {
  const custom: Record<string, string> = Object.create(null);
  for (const lift of customLifts) {
    custom[lift.name] = lift.id;
    custom[lift.id] = lift.id;
  }
  return Object.assign(Object.create(null), custom, DEFAULT_SLOT_MAP) as Record<string, string>;
}

/**
 * Every built-in catalog lift, by display name and id, mapped to its display name, plus each alias
 * mapped to itself. Import-only: adding these to DEFAULT_SLOT_MAP would reserve the names
 * against custom lifts and store them as ids (see DEFAULT_SLOT_MAP, issue #1015).
 *
 * The value is the display name, not the id, because that is what the rest of the
 * app matches on: a program's `lift` is the name its picker stored, and training
 * maxes and history are looked up by exact string. A row stored as
 * "incline-bench-press" would never join a program's "Incline Bench Press", and a
 * training-max row naming a catalog lift, which used to pass through as raw text and
 * match, would stop matching (issue #1116).
 */
const CATALOG_IMPORT_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  LIFT_CATALOG.flatMap((lift) => [
    [lift.name, lift.name],
    [lift.id, lift.name],
    // A preset's own name stays as written: its plan and training maxes match on that string (#947).
    ...(lift.aliases ?? []).map((alias) => [alias, alias]),
  ]),
);

/**
 * What each lift id a lift alias may store resolves to at import (#1574): a catalog lift's id,
 * a catalog per-entry alias (a preset's own spelling, which import keeps as written, #947) or a
 * custom lift's id. Each value is what import stores for that key with no custom lifts, so a row
 * named by an alias is stored as a row named by its lift. Keyed by ids alone: a custom lift named
 * like a catalog id can't take over an alias that means the catalog lift (#1590 review).
 */
const CATALOG_ALIAS_TARGETS: Readonly<Record<string, string>> = Object.fromEntries(
  LIFT_CATALOG.flatMap((lift): [string, string][] => [
    [lift.id, lift.name],
    ...(lift.aliases ?? []).map((alias): [string, string] => [alias, alias]),
  ]).map(([key, value]) => [
    key,
    (Object.prototype.hasOwnProperty.call(DEFAULT_SLOT_MAP, key) ? DEFAULT_SLOT_MAP[key] : undefined) ?? value,
  ]),
);

/** CATALOG_ALIAS_TARGETS plus each custom lift's id, mapped to itself. */
export function liftAliasTargets(customLifts: readonly CustomLift[]): Record<string, string> {
  const targets: Record<string, string> = Object.assign(Object.create(null), CATALOG_ALIAS_TARGETS);
  for (const lift of customLifts) targets[lift.id] = lift.id;
  return targets;
}

/**
 * The slot map import validates against: buildEffectiveSlotMap's output plus every
 * built-in catalog lift (issue #1116).
 *
 * Precedence, highest first: DEFAULT_SLOT_MAP, then custom lifts, then the lifter's
 * aliases (#1574), then the catalog. A custom lift beats the catalog for the same reason
 * it does in lookupLift: a catalog name outside DEFAULT_SLOT_MAP is not reserved, so a
 * user may already have a custom lift with that name, and their rows must keep resolving
 * to it. An alias sits between them for the same reason: saving one refuses a name that
 * already resolves, but a later catalog entry may take its name.
 *
 * An alias resolves through liftAliasTargets, so a row named by an alias is stored as a row
 * named by its lift would be. An alias whose lift is gone (a deleted custom lift) resolves
 * nothing.
 *
 * A value here is what import stores, which is not always a catalog id, so unlike
 * DEFAULT_SLOT_MAP this map must not be passed to resolveLift.
 */
export function buildImportSlotMap(
  customLifts: readonly CustomLift[],
  aliases: readonly { name: string; liftId: string }[] = [],
): Record<string, string> {
  const effective = buildEffectiveSlotMap(customLifts);
  const targets = liftAliasTargets(customLifts);
  const aliased: Record<string, string> = Object.create(null);
  for (const { name, liftId } of aliases) {
    // `targets` has no prototype, so a name like `toString` reads as undefined, not a function.
    const lift = targets[liftId];
    if (lift !== undefined) aliased[name] = lift;
  }
  return Object.assign(Object.create(null), CATALOG_IMPORT_NAMES, aliased, effective) as Record<string, string>;
}

/**
 * Every built-in string import resolves: the catalog's display names, ids and aliases, plus
 * ALL_SLOT_MAP_ALIASES. Backs the Review step's "is this lift already recognized"
 * check and the import classifier's lift-column signal. Custom-lift guards keep
 * using the narrower canonicalAliasFor and isCanonicalAlias.
 */
export const IMPORT_LIFT_ALIASES: readonly string[] = Object.freeze(
  Object.keys(buildImportSlotMap([])),
);

// Eagerly built, not lazily cached behind a mutable `let` — ALL_SLOT_MAP_ALIASES
// (32 entries) is itself already eagerly computed from the eagerly-computed
// DEFAULT_SLOT_MAP above, so laziness here bought nothing measurable while
// costing a mutable module-level binding and an invariant ("never goes
// stale") that only needed asserting because the binding was mutable in the
// first place — a plain const makes staleness structurally impossible
// instead of asserted in a comment (#911 review, fifth pass).
const aliasesLowerToCanonical: ReadonlyMap<string, string> = new Map(
  ALL_SLOT_MAP_ALIASES.map((alias) => [alias.toLowerCase(), alias]),
);

/**
 * Case-insensitive collision check against DEFAULT_SLOT_MAP's aliases: does
 * `name` match one once case is ignored? Returns that alias's own canonical
 * casing when it does, undefined otherwise.
 *
 * Backs the "a custom lift must never register under a name that shadows a
 * built-in" rule — a case-variant registers successfully (custom-lift name
 * uniqueness is scoped to the user and is itself exact-case) but
 * buildEffectiveSlotMap always lets DEFAULT_SLOT_MAP win on an *exact*-case
 * collision, so a case-variant custom lift is a distinct, valid entry, not a
 * duplicate — except when the case-*insensitive* match happens to be exact
 * too, which is what actually makes it unreachable by its own name at import
 * time (issue #911 review). Exported so every caller that needs this specific
 * check — currently the custom-lift create/update collision guard in
 * apps/api/src/lifts/custom-lift.controller.ts — reads from one source
 * instead of hand-writing its own case-insensitive scan (third review pass:
 * the guard was duplicated verbatim between create() and update()).
 */
export function canonicalAliasFor(name: string): string | undefined {
  return aliasesLowerToCanonical.get(name.toLowerCase());
}

// Eagerly built const, same rationale as aliasesLowerToCanonical above.
const aliasSet: ReadonlySet<string> = new Set(ALL_SLOT_MAP_ALIASES);

/**
 * O(1) EXACT-case membership check against DEFAULT_SLOT_MAP's aliases —
 * deliberately narrower than canonicalAliasFor (case-insensitive) or a set
 * that also includes a user's custom lift names/ids (as ImportWizard.tsx's
 * own exactKnownLiftKeys does): a custom lift's *own* name must never test
 * true here even when exactKnownLiftKeys would include it, or a caller using
 * this to mean "is this an alias, as opposed to a custom lift" would
 * incorrectly treat every custom lift as a shadowing alias of itself. Callers
 * needing "is this ANY known lift" should use their own broader set/map
 * instead — this answers a narrower, different question (issue #911 review,
 * fourth pass — replaces a per-call-site ALL_SLOT_MAP_ALIASES.includes(...)
 * linear scan in ImportWizard.tsx's remap datalist filter).
 */
export function isCanonicalAlias(name: string): boolean {
  return aliasSet.has(name);
}
