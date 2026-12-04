-- A complex's own training max in lbs (#1571), which replaces its weakest component's max as the
-- complex's training max when set. Null for every complex before this migration, so each keeps
-- planning from its weakest component. A CHECK passes when its expression is NULL, so null still
-- means "none". Rolling back is dropping the constraint and the column.
ALTER TABLE "barbell_complex"
  ADD COLUMN "trainingMax" DOUBLE PRECISION,
  ADD CONSTRAINT "barbell_complex_training_max_check" CHECK ("trainingMax" > 0);
