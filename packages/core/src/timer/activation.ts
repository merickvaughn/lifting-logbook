import { builtInLiftFor } from '../catalog/builtInLift';

/**
 * Reading and writing the program spec's `activation` column.
 *
 * The column holds an *exercise name*: the movement done before a lift's first
 * set, such as `"leg press"`. The JSON schema for the program-spec import calls
 * it "Activation exercise name"
 * (`packages/core/tests/fixtures/rpt_program_spec.schema.json`), and it maps to
 * the Sheets-era `"Activ. Ex."` column (see `LIFT_SPEC_HEADERS` in
 * `archive/packages-core-gas-sheets/src/constants/sheets-config.ts`, archived
 * in #979).
 *
 * Until #973 the built-in programs and the program editor's default row stored
 * a movement *classification* there instead, `'compound'` / `'isolation'`. #973
 * blanked those (ADR-035 Amendment 10): {@link storedActivation} clears them on
 * every write and a migration cleared the stored rows. {@link activationExercise}
 * still reads the placeholders a sheet uses for "none", and, until #2617, the
 * two classifications.
 */

/**
 * Values the `activation` column may carry that mean "no activation".
 *
 * **Membership rule:** a value that appears in the `activation` column of a
 * corpus this repo ships (a built-in preset or a program-spec import fixture,
 * or the e2e mock API) and is not a movement name. `tests/core/timer/activation.test.ts`
 * checks it: it reads both corpora live and asserts every non-name value they
 * carry resolves to "no activation".
 *
 * | Value   | Where it appears                                                    |
 * |---------|---------------------------------------------------------------------|
 * | `''`    | every built-in preset; the column absent on import; the editor's    |
 * |         | default row                                                         |
 * | `'none'`| the e2e mock API's program spec                                     |
 * | `'n/a'` | `tests/fixtures/rpt_program_spec.csv`: the marker a real exported   |
 * |         | sheet uses for "this lift has no activation drill"                  |
 *
 * `'main'`, `'standard'` and `'accessory'` are deliberately absent: they occur
 * only in *API* test fixtures, never in an `activation` column. A lifter whose
 * imported column literally says "main" gets a phase named "main", and turns it
 * off with a per-lift override of `activation: 0`.
 */
const NON_EXERCISE_VALUES: ReadonlySet<string> = new Set(['', 'none', 'n/a']);

/**
 * The classifications the column held before #973. Cleared on write: an older
 * program export carries them, and re-importing one must not name a movement
 * "compound".
 *
 * Still read as "none" for one more release. #973's migration blanks the stored
 * rows before the new API goes live, so the old API revision can store
 * `'compound'` again for a few minutes during that deploy. #2617 re-runs the
 * cleanup and drops them from the read side once no old revision can write.
 */
const LEGACY_CLASSIFICATIONS: ReadonlySet<string> = new Set(['compound', 'isolation']);

/**
 * The activation movement for a lift, or `undefined` when it has none.
 *
 * Compared case-insensitively and trimmed, because the column is free text
 * arriving from a spreadsheet: `'None'` and `' n/a '` are the same placeholder
 * as their canonical forms, and a genuine name keeps its own casing.
 *
 * A name the catalog knows, by its name, id, alias or slot name, reads as the
 * catalog lift's name, so a sheet's abbreviation (`S. Pulldown`, `Lat Raise`)
 * shows as the lift it means (#3066). The match is exact, as in
 * {@link builtInLiftFor}; any other name shows as written.
 */
export function activationExercise(raw: string | undefined | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  const key = trimmed.toLowerCase();
  if (NON_EXERCISE_VALUES.has(key) || LEGACY_CLASSIFICATIONS.has(key)) return undefined;
  return builtInLiftFor(trimmed)?.name ?? trimmed;
}

/**
 * The value to store for an `activation` the lifter or a file gave: `''` for
 * none, otherwise the text as given. The "none" placeholders and the old
 * classifications are stored as `''`, so the column only ever holds a name or
 * nothing (#973). A name isn't trimmed here, so an export round-trips exactly;
 * {@link activationExercise} trims it on read.
 */
export function storedActivation(raw: string): string {
  const key = raw.trim().toLowerCase();
  return LEGACY_CLASSIFICATIONS.has(key) || NON_EXERCISE_VALUES.has(key) ? '' : raw;
}
