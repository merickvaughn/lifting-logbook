-- What a program's warm-up percentages are of (#2697): 'training_max' for the lift's training max,
-- or null for the day's top working set (the row's load), which is what every warm-up stored before
-- this migration plans from, so no existing program changes. The API keeps it the same on every
-- row of a program.
-- Rolling back is dropping the column: nothing else reads it.
ALTER TABLE "custom_program_spec" ADD COLUMN "warmUpBasis" TEXT;

-- The one value stored besides null, as the API and the spec import write it.
ALTER TABLE "custom_program_spec"
  ADD CONSTRAINT "custom_program_spec_warm_up_basis_check" CHECK ("warmUpBasis" IS NULL OR "warmUpBasis" = 'training_max');
