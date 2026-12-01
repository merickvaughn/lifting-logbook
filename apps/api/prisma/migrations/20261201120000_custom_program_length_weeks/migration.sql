-- How many weeks a custom program's macrocycle runs (#1552): its spec block tiled across them, as
-- the built-in programs' blocks are. Null means one block, the length every custom program had
-- before this migration, so no existing program changes. Rolling back is dropping the column.
ALTER TABLE "custom_program" ADD COLUMN "lengthWeeks" INTEGER;
