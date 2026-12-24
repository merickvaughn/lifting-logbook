import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The lock timeout a DB e2e test runs a migration under, whatever the file sets for the migrate
 * job (5s or 40s so far). When a migration sets one, run its statements in a transaction whose
 * timeout is above this, as `DB_E2E_HOOK_TIMEOUT_MS` (30s) is, so a long wait fails as a lock
 * timeout naming the lock rather than as the transaction's own timeout (#1652).
 */
const TEST_LOCK_TIMEOUT = "SET LOCAL lock_timeout = '20s'";

/** The opening of a dollar-quoted body, `$$` or `$tag$`. */
const DOLLAR_QUOTE = /^\$[A-Za-z_]*\$/;

/**
 * Splits migration SQL into the statements Prisma's `$executeRawUnsafe` runs one at a time, and
 * puts {@link TEST_LOCK_TIMEOUT} in place of any `SET LOCAL lock_timeout`. Comments go, and a `;`
 * splits only outside a comment, a quoted string, a quoted identifier or a dollar-quoted body
 * (`$$ ... $$` or `$tag$ ... $tag$`, as in a function definition, #2850). A body is kept as written,
 * comments included, since Postgres reads it as a string.
 */
export function splitMigrationSql(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      // A line comment runs to the end of the line, which stays to keep the tokens apart.
      while (i + 1 < sql.length && sql[i + 1] !== '\n') i++;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 1;
      current += ' ';
    } else if (ch === "'" || ch === '"') {
      // A doubled quote inside is an escaped quote, which this reads as the end and the start
      // of two adjacent quoted runs: the text is kept either way.
      const end = sql.indexOf(ch, i + 1);
      const stop = end === -1 ? sql.length : end + 1;
      current += sql.slice(i, stop);
      i = stop - 1;
    } else if (ch === '$' && DOLLAR_QUOTE.test(sql.slice(i))) {
      const tag = sql.slice(i, sql.indexOf('$', i + 1) + 1);
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end === -1 ? sql.length : end + tag.length;
      current += sql.slice(i, stop);
      i = stop - 1;
    } else if (ch === ';') {
      statements.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  statements.push(current);
  return statements
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (/^SET LOCAL lock_timeout\b/i.test(s) ? TEST_LOCK_TIMEOUT : s));
}

/** The statements of `apps/api/prisma/migrations/<name>/migration.sql`, as {@link splitMigrationSql} gives them. */
export function migrationStatements(name: string, file: 'migration.sql' | 'down.sql' = 'migration.sql'): string[] {
  return splitMigrationSql(readFileSync(join(__dirname, '../../prisma/migrations', name, file), 'utf8'));
}

/**
 * Recreates `body_weight`, which 20261209190000_drop_body_weight (#1867) dropped, by running that
 * migration's down.sql. Tests of the migrations that ran while the table existed call it first,
 * inside a transaction that rolls back.
 */
export async function restoreBodyWeightTable(tx: {
  $executeRawUnsafe: (query: string) => Promise<unknown>;
}): Promise<void> {
  for (const statement of migrationStatements('20261209190000_drop_body_weight', 'down.sql')) {
    await tx.$executeRawUnsafe(statement);
  }
}
