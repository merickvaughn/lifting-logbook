import {
  COMPLEX_LIMITS,
  ComplexComponent,
  ComplexInterval,
  ImportError,
  IMPORT_ERROR_FIELD_LIFT,
} from '@lifting-logbook/types';
import { maxComplexRounds } from '../../services/maxes/complexMax';
import { ComplexImportRow } from '../parser/parseComplexes';

/**
 * A complex as a `complexes.csv` file defines it: its name, its components in order, and its
 * interval timing (#1556) and own training max (#1571), `null` for none.
 */
export interface ImportedComplex {
  name: string;
  components: ComplexComponent[];
  interval: ComplexInterval | null;
  trainingMax: number | null;
}

const isWholeIn = (n: number, max: number): boolean => Number.isInteger(n) && n >= 1 && n <= max;

/** A row's timing as one comparable value: the three cells, blank as empty. */
const timingOf = (r: ComplexImportRow): string => [r.workSeconds, r.restSeconds, r.rounds].map((n) => n ?? '').join('|');

/**
 * A complex's identity in an import: its name as written, trimmed. Case counts, because an account
 * can hold complexes named `Bear` and `bear`, and an export writes each one's rows in its own
 * spelling. It is the preview delta's `key`, and so what `excludeKeys` names.
 */
export function complexImportKey(name: string): string {
  return name.trim();
}

/**
 * Validates `complexes.csv` rows (#1514), collecting every error. Row numbers are 1-based and
 * exclude the header. A row needs a name within `COMPLEX_LIMITS.MAX_NAME_LENGTH`, a whole
 * `Component` of 1 or more, a lift, and whole reps from 1 to `COMPLEX_LIMITS.MAX_REPS`. Rows are
 * grouped by name, ignoring case, and a complex needs `MIN_COMPONENTS` to `MAX_COMPONENTS`
 * components, each position once. Every row of a complex that fails is an error, so no half of
 * one is kept.
 *
 * The optional timing and max (#1558) are the complex's, so its rows must agree on them. Work and
 * rest are whole seconds up to `MAX_INTERVAL_SECONDS`, rounds whole up to what the complex's
 * component count can log (`maxComplexRounds`), all three or none; the max is above 0 and at most
 * `MAX_TRAINING_MAX`, as the complex editor holds them.
 *
 * Whether each lift exists, and whether the account already uses the name, depend on the account,
 * so the API's preview reports those instead.
 */
export function validateComplexImport(rows: ComplexImportRow[]): {
  valid: ComplexImportRow[];
  errors: ImportError[];
} {
  const errors: ImportError[] = [];
  const rowOk = rows.map((r, i) => {
    const row = i + 1;
    const before = errors.length;
    if (!r.complex) {
      errors.push({ row, field: 'complex', code: 'COMPLEX_NAME_INVALID', message: 'Complex is empty' });
    } else if (r.complex.length > COMPLEX_LIMITS.MAX_NAME_LENGTH) {
      errors.push({
        row,
        field: 'complex',
        code: 'COMPLEX_NAME_INVALID',
        message: `Complex is longer than ${COMPLEX_LIMITS.MAX_NAME_LENGTH} characters`,
      });
    }
    if (!Number.isInteger(r.component) || r.component < 1) {
      errors.push({ row, field: 'component', code: 'COMPONENT_INVALID', message: 'Component must be a whole number from 1' });
    }
    if (!r.lift) errors.push({ row, field: IMPORT_ERROR_FIELD_LIFT, code: 'LIFT_EMPTY', message: 'lift is empty' });
    if (!Number.isInteger(r.reps) || r.reps < 1 || r.reps > COMPLEX_LIMITS.MAX_REPS) {
      errors.push({
        row,
        field: 'reps',
        code: 'REPS_INVALID',
        message: `Reps must be a whole number from 1 to ${COMPLEX_LIMITS.MAX_REPS}`,
      });
    }
    const timing = [
      ['workSeconds', 'Work Seconds', r.workSeconds, COMPLEX_LIMITS.MAX_INTERVAL_SECONDS],
      ['restSeconds', 'Rest Seconds', r.restSeconds, COMPLEX_LIMITS.MAX_INTERVAL_SECONDS],
      ['rounds', 'Rounds', r.rounds, COMPLEX_LIMITS.MAX_ROUNDS],
    ] as const;
    for (const [field, header, value, max] of timing) {
      if (value !== null && !isWholeIn(value, max)) {
        errors.push({ row, field, code: 'COMPLEX_INTERVAL_INVALID', message: `${header} must be a whole number from 1 to ${max}` });
      }
    }
    const given = timing.filter(([, , value]) => value !== null).length;
    if (given > 0 && given < timing.length) {
      errors.push({
        row,
        field: 'workSeconds',
        code: 'COMPLEX_INTERVAL_INVALID',
        message: 'Work Seconds, Rest Seconds and Rounds go together: fill in all three, or none for a complex without interval timing',
      });
    }
    const ownMax = r.trainingMax;
    if (ownMax !== null && !(Number.isFinite(ownMax) && ownMax > 0 && ownMax <= COMPLEX_LIMITS.MAX_TRAINING_MAX)) {
      errors.push({
        row,
        field: 'trainingMax',
        code: 'WEIGHT_INVALID',
        message: `Training Max must be a number above 0, up to ${COMPLEX_LIMITS.MAX_TRAINING_MAX}`,
      });
    }
    return errors.length === before;
  });

  // Each complex's name as first spelled, its first row, and its rows with their 1-based numbers.
  const groups = new Map<
    string,
    { name: string; first: number; rows: { row: number; component: number; ok: boolean; r: ComplexImportRow }[] }
  >();
  rows.forEach((r, i) => {
    if (!r.complex) return;
    const key = complexImportKey(r.complex);
    const group = groups.get(key) ?? { name: r.complex, first: i + 1, rows: [] };
    group.rows.push({ row: i + 1, component: r.component, ok: rowOk[i] === true, r });
    groups.set(key, group);
  });
  const badGroup = new Set<string>();
  for (const [key, { name, first, rows: members }] of groups) {
    if (members.length < COMPLEX_LIMITS.MIN_COMPONENTS || members.length > COMPLEX_LIMITS.MAX_COMPONENTS) {
      badGroup.add(key);
      errors.push({
        row: first,
        field: 'complex',
        code: 'COMPLEX_NAME_INVALID',
        message: `Complex "${name}" has ${members.length} components; a complex has ${COMPLEX_LIMITS.MIN_COMPONENTS} to ${COMPLEX_LIMITS.MAX_COMPONENTS}`,
      });
    }
    const seen = new Set<number>();
    for (const { row, component } of members) {
      if (seen.has(component)) {
        badGroup.add(key);
        errors.push({
          row,
          field: 'component',
          code: 'COMPONENT_INVALID',
          message: `Complex "${name}" has component ${component} twice`,
        });
      }
      seen.add(component);
    }
    if (members.some((m) => !m.ok)) badGroup.add(key);
    // The timing and max are the complex's, so its valid rows must agree with its first (#1558).
    const [head, ...others] = members;
    if (head === undefined || !head.ok) continue;
    for (const { row, ok, r } of others) {
      if (ok && timingOf(r) !== timingOf(head.r)) {
        badGroup.add(key);
        errors.push({
          row,
          field: 'workSeconds',
          code: 'COMPLEX_INTERVAL_INVALID',
          message: `Complex "${name}" has different Work Seconds, Rest Seconds or Rounds on its rows; give each of its rows the same`,
        });
      }
      if (ok && r.trainingMax !== head.r.trainingMax) {
        badGroup.add(key);
        errors.push({
          row,
          field: 'trainingMax',
          code: 'WEIGHT_INVALID',
          message: `Complex "${name}" has a different Training Max on its rows; give each of its rows the same`,
        });
      }
    }
    // Each round takes a set number per lift, so more lifts leave room for fewer rounds.
    const most = maxComplexRounds(members.length);
    if (head.r.rounds !== null && head.r.rounds > most) {
      badGroup.add(key);
      errors.push({
        row: first,
        field: 'rounds',
        code: 'COMPLEX_INTERVAL_INVALID',
        message: `Complex "${name}" has ${members.length} components, so it can be timed for at most ${most} rounds`,
      });
    }
  }

  const valid = rows.filter((r, i) => rowOk[i] && !badGroup.has(complexImportKey(r.complex)));
  return { valid, errors: errors.sort((a, b) => a.row - b.row) };
}

/**
 * Valid rows as complexes, in the order the file first names each, with components in `Component`
 * order. A complex takes the first row's spelling of its name.
 */
export function groupComplexImportRows(rows: readonly ComplexImportRow[]): ImportedComplex[] {
  const groups = new Map<string, { name: string; rows: ComplexImportRow[] }>();
  for (const r of rows) {
    const key = complexImportKey(r.complex);
    const group = groups.get(key) ?? { name: r.complex, rows: [] };
    group.rows.push(r);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ name, rows: members }) => {
    // Validation has made every row of a complex agree on these, so its first row says.
    const [head] = members;
    return {
      name,
      components: [...members].sort((a, b) => a.component - b.component).map(({ lift, reps }) => ({ lift, reps })),
      interval:
        head && head.workSeconds !== null && head.restSeconds !== null && head.rounds !== null
          ? { workSeconds: head.workSeconds, restSeconds: head.restSeconds, rounds: head.rounds }
          : null,
      trainingMax: head ? head.trainingMax : null,
    };
  });
}
