-- A saved group's or a complex's name is unique per account ignoring case (#1813). The API
-- checked that by reading then writing, so two concurrent saves of `Arms` and `arms` could both
-- pass the case-sensitive `(userId, name)` index. These indexes hold it in the database.
-- Prisma's schema can't express an index on `lower(name)`, so it lives only here; schema.prisma
-- says so beside each model.
--
-- A table that already holds names differing only in case can't take the index. Rather than drop
-- or rename a lifter's group or complex, the migration stops, and nothing is applied. Its message
-- gives only counts, since deploy logs must not carry user ids or lifters' names; these queries,
-- run as the owner, list them. Check production first:
--   SELECT "userId", lower("name"), count(*) FROM "saved_group" GROUP BY 1, 2 HAVING count(*) > 1;
--   SELECT "userId", lower("name"), count(*) FROM "barbell_complex" GROUP BY 1, 2 HAVING count(*) > 1;
DO $$
DECLARE
  dupes text;
BEGIN
  SELECT string_agg(format('%s names in %s', n, t), ', ')
    INTO dupes
    FROM (
      SELECT t, count(*) AS n
        FROM (
          SELECT 'saved_group' AS t FROM "saved_group" GROUP BY "userId", lower("name") HAVING count(*) > 1
          UNION ALL
          SELECT 'barbell_complex' FROM "barbell_complex" GROUP BY "userId", lower("name") HAVING count(*) > 1
        ) d
      GROUP BY t
    ) c;
  IF dupes IS NOT NULL THEN
    RAISE EXCEPTION 'Names differing only in case must be renamed before this migration (#1813): %', dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX "saved_group_userId_lower_name_key" ON "saved_group" ("userId", lower("name"));
CREATE UNIQUE INDEX "barbell_complex_userId_lower_name_key" ON "barbell_complex" ("userId", lower("name"));
