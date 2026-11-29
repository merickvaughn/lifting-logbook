-- A program row that doesn't move the lift's max (#1527, part of #1141): true for a volume slot
-- whose sets would otherwise propose a lower max. Null means the row moves the max as before, which
-- is every row stored before this migration, so no existing program progresses differently.
-- Rolling back is dropping the column: nothing else reads it.
ALTER TABLE "custom_program_spec" ADD COLUMN "holdsMax" BOOLEAN;
