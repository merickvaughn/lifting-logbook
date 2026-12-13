-- A supplement item records who makes it and why the lifter takes it (#2214), for the export (#2213).
-- Additive only: every existing item reads as an empty manufacturer and purpose.
--
-- Restore: nothing reads these columns but the two fields, so undoing the migration is
--   ALTER TABLE "supplement_item" DROP COLUMN "manufacturer", DROP COLUMN "purpose";
-- which loses only what was typed into them. Row-level security needs no change: it keys on "userId".
ALTER TABLE "supplement_item"
  ADD COLUMN "manufacturer" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "purpose" TEXT NOT NULL DEFAULT '';
