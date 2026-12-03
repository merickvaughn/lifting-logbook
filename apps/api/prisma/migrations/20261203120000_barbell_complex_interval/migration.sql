-- A complex's interval timing (#1556): how long each round's work lasts, the rest between rounds,
-- and the most rounds to do. All three are null for a complex without timing, which is every
-- complex before this migration, so none changes. The check keeps the three set or unset
-- together. Each is tested IS NOT NULL as well as > 0: a CHECK passes when its expression is NULL,
-- so `"restSeconds" > 0` alone would let a row with only "workSeconds" through. Rolling back is
-- dropping the constraint and the columns.
ALTER TABLE "barbell_complex"
  ADD COLUMN "workSeconds" INTEGER,
  ADD COLUMN "restSeconds" INTEGER,
  ADD COLUMN "rounds" INTEGER,
  ADD CONSTRAINT "barbell_complex_interval_check" CHECK (
    ("workSeconds" IS NULL AND "restSeconds" IS NULL AND "rounds" IS NULL)
    OR (
      "workSeconds" IS NOT NULL AND "restSeconds" IS NOT NULL AND "rounds" IS NOT NULL
      AND "workSeconds" > 0 AND "restSeconds" > 0 AND "rounds" > 0
    )
  );
