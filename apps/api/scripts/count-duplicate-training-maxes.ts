/**
 * Counts the accounts and programs that hold two or more training maxes for one catalog lift,
 * such as `Squat` beside `Back Squat`, which the training-max import wrote before #3303's fix.
 * #3513 uses the count to choose between a one-off repair and a notice on the Training Maxes page.
 *
 * It opens no database connection. It reads a CSV of `account,program,lift` rows, in which
 * accounts and programs are numbers rather than ids, and prints counts only: no account, program
 * or custom lift name.
 *
 * Producing the input reads production, so running it is the owner's decision (#3526). The
 * command follows docs/runbooks/prd-metrics.md: connect as the migrator as docs/deploy.md
 * says, run when nobody is using the app and no import is running, and check the advisory-lock
 * count first, as that runbook does. The migrator sees no rows while FORCE ROW LEVEL SECURITY is
 * on, so the command turns it off for `training_max` inside a transaction that ends in
 * `ROLLBACK`, which puts it back. `-q` keeps psql's command tags out of the file.
 *
 *   psql -X -q "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
 *     -c "BEGIN" \
 *     -c "SET LOCAL lock_timeout = '1s'" \
 *     -c "ALTER TABLE training_max NO FORCE ROW LEVEL SECURITY" \
 *     -c "COPY (SELECT dense_rank() OVER (ORDER BY \"userId\") AS account, dense_rank() OVER (ORDER BY \"userId\", program) AS program, lift FROM training_max) TO STDOUT WITH (FORMAT csv, HEADER)" \
 *     -c "ROLLBACK" > training-max-lifts.csv
 *
 * The query inside COPY is `TRAINING_MAX_LIFTS_QUERY` below; the DB test runs it on Postgres.
 *
 * Then, from apps/api, after building packages/core:
 *
 *   npx ts-node --transpile-only scripts/count-duplicate-training-maxes.ts training-max-lifts.csv
 *
 * Delete the CSV afterwards: it holds custom lift names. Grouping uses `liftIdFor`, which takes no
 * custom lifts, so a custom lift named after a catalog spelling counts as that catalog lift.
 */

import * as fs from 'fs';
import { parse } from 'csv-parse/sync';
import { builtInLiftFor, liftIdFor } from '@lifting-logbook/core';

/** The query the header's psql command copies out, word for word (the unit test checks). */
export const TRAINING_MAX_LIFTS_QUERY =
  'SELECT dense_rank() OVER (ORDER BY "userId") AS account, dense_rank() OVER (ORDER BY "userId", program) AS program, lift FROM training_max';

export interface TrainingMaxLiftRow {
  account: string;
  program: string;
  lift: string;
}

export interface DuplicateTrainingMaxCount {
  rows: number;
  accounts: number;
  programs: number;
  /** Duplicate groups per catalog lift id: one group is one program holding two or more spellings. */
  groupsByLift: Record<string, number>;
}

/** Groups each program's maxes by catalog lift, and counts the groups with two or more. */
export function countDuplicateTrainingMaxes(rows: readonly TrainingMaxLiftRow[]): DuplicateTrainingMaxCount {
  const groups = new Map<string, { account: string; program: string; liftId: string; size: number }>();
  for (const { account, program, lift } of rows) {
    if (!builtInLiftFor(lift)) continue;
    const liftId = liftIdFor(lift);
    const key = JSON.stringify([account, program, liftId]);
    const group = groups.get(key) ?? { account, program, liftId, size: 0 };
    group.size += 1;
    groups.set(key, group);
  }
  const accounts = new Set<string>();
  const programs = new Set<string>();
  const groupsByLift: Record<string, number> = {};
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    accounts.add(group.account);
    programs.add(JSON.stringify([group.account, group.program]));
    groupsByLift[group.liftId] = (groupsByLift[group.liftId] ?? 0) + 1;
  }
  return { rows: rows.length, accounts: accounts.size, programs: programs.size, groupsByLift };
}

/** Reads the psql output; refuses a file with no rows or without the three columns. */
export function parseTrainingMaxLifts(csv: string): TrainingMaxLiftRow[] {
  const records: Record<string, string | undefined>[] = parse(csv, { columns: true, skip_empty_lines: true });
  const first = records[0];
  if (!first) throw new Error('The file has no rows: check that FORCE ROW LEVEL SECURITY was off.');
  for (const column of ['account', 'program', 'lift']) {
    if (!(column in first)) throw new Error(`The file has no "${column}" column.`);
  }
  return records.map(({ account = '', program = '', lift = '' }) => ({ account, program, lift }));
}

export function formatCount(count: DuplicateTrainingMaxCount): string {
  const lifts = Object.entries(count.groupsByLift).sort(([a], [b]) => a.localeCompare(b));
  return [
    `Training maxes read: ${count.rows}`,
    `Accounts with two maxes for one lift: ${count.accounts}`,
    `Programs with two maxes for one lift: ${count.programs}`,
    ...lifts.map(([liftId, n]) => `  ${liftId}: ${n}`),
  ].join('\n');
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: ts-node scripts/count-duplicate-training-maxes.ts <training-max-lifts.csv>');
    process.exit(2);
  }
  console.log(formatCount(countDuplicateTrainingMaxes(parseTrainingMaxLifts(fs.readFileSync(file, 'utf8')))));
}
