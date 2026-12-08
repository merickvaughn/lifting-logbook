import type { PrismaClient } from '@prisma/client';

/**
 * Deletes the rows of every user whose id starts with `prefix`, from each table with a
 * `userId` column. Every relation in schema.prisma cascades on delete, so one pass in any
 * order empties them. Each Jest worker has a database of its own (#1510), so no other spec's
 * rows are in it while this runs. Run it as the owner: the restricted role's row-level
 * security would hide other users' rows.
 */
export async function deleteUserRows(prisma: PrismaClient, prefix: string): Promise<void> {
  const tables = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema() AND c.column_name = 'userId' AND t.table_type = 'BASE TABLE'`;
  for (const { table_name: table } of tables) {
    // The table name comes from the catalog, not from input. starts_with, not LIKE, so a
    // `_` in the prefix is not a wildcard.
    await prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE starts_with("userId", $1)`, prefix);
  }
}
