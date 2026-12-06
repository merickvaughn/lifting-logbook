import type { ImportSuggestion, ImportSuggestionSessionChoice } from '@lifting-logbook/types';

/**
 * The closed value sets of a suggestion response (#1174), written once for the prompt, the JSON
 * Schema and the validator. Each is built from a `Record` over its type, so a value the type gains
 * or loses is a compile error here rather than a set that silently drifts.
 */
const valuesOf = <T extends string>(all: Record<T, true>) => Object.keys(all) as T[];

const SUGGESTION_KIND_VALUES = valuesOf<ImportSuggestion['kind']>({ boundary: true, lone: true, status: true, program: true, note: true });
/**
 * The kinds the model is asked for and the validator keeps (#1346). `status` and `program` stay in
 * the type, which the web reads, but the #1175 comparison found them only adding corrections.
 */
export const SUGGESTION_KINDS = SUGGESTION_KIND_VALUES.filter(
  (kind) => kind !== 'status' && kind !== 'program',
);
export const BOUNDARY_ACTIONS = valuesOf<Extract<ImportSuggestion, { kind: 'boundary' }>['action']>({ add: true, remove: true });
export const SESSION_CHOICES = valuesOf<ImportSuggestionSessionChoice>({ earlier: true, later: true, 'non-cycle': true, exclude: true });
