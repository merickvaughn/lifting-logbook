-- Deleting a custom lift archives it (#1137), so a lift's name outlives the delete. Existing rows
-- are live. The (userId, name) unique index still covers archived rows: an archived lift keeps its name.
ALTER TABLE "custom_lift" ADD COLUMN "archivedAt" TIMESTAMP(3);
