import { Prisma } from '@prisma/client';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { PrismaExecutor, canStartTransaction, runInteractive } from './prisma-tx.util';

/**
 * Seeds the group-name lock's hash, so it is a different lock from the user's other advisory
 * locks (see MACROCYCLE_LOCK_NAMESPACE). Arbitrary, but fixed.
 */
export const GROUP_NAME_LOCK_NAMESPACE = 1813;

const tracer = trace.getTracer('prisma-group-name-lock');

/** The two tables whose names a lifter's saved groups and complexes share (#1742). */
export type GroupNameTable = 'saved_group' | 'barbell_complex';

/**
 * Runs a create or rename of a saved group or a complex under the lifter's group-name lock (#1813),
 * on the request's transaction or in one of its own. A name must not be another group's or
 * complex's, ignoring case. Each table's `(userId, lower(name))` index holds that within the
 * table, but not across the two, so a group `Bear` and a complex `bear` saved together could both
 * pass a read-then-write check. Under the lock the second waits for the first, then finds its name.
 */
export async function withGroupNameLock<T>(
  client: PrismaExecutor,
  userId: string,
  operation: string,
  fn: (tx: PrismaExecutor) => Promise<T>,
): Promise<T> {
  // Raw SQL isn't auto-traced (ADR-024), hence the manual span.
  return tracer.startActiveSpan(`group_name.${operation}`, async (span) => {
    try {
      span.setAttribute('lock.in_transaction', !canStartTransaction(client));
      return await runInteractive(client, async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, ${GROUP_NAME_LOCK_NAMESPACE}))::text`;
        return fn(tx);
      });
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      span.end();
    }
  });
}

/** Whether `table` holds `name` for the lifter, ignoring case, on a row other than `exceptId`. */
export async function isGroupNameHeld(
  tx: PrismaExecutor,
  table: GroupNameTable,
  userId: string,
  name: string,
  exceptId = '',
): Promise<boolean> {
  const from = table === 'saved_group' ? Prisma.sql`"saved_group"` : Prisma.sql`"barbell_complex"`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM ${from}
    WHERE "userId" = ${userId} AND lower("name") = lower(${name}) AND "id" <> ${exceptId}
    LIMIT 1`;
  return rows.length > 0;
}
