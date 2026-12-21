-- Blank the non-names stored in a custom program's activation column (#973; ADR-035 Amendment 10).
--
-- The column names a movement done before a lift's first set. Before #973 the program editor's new
-- slot and every cloned built-in program stored a classification there, 'compound' or 'isolation',
-- and some rows hold the "none" placeholders 'none' or 'n/a'. Since #973 every write stores those as
-- '' (core storedActivation, in the API's storedRow and the program-spec import parser); this makes
-- the stored rows match. A movement name is left alone, whatever its spacing or case.
--
-- Row-level security. The migrate job connects as the table owner, which is neither a superuser
-- nor BYPASSRLS, and both tables have FORCE ROW LEVEL SECURITY, which binds the owner too: with
-- `app.current_user_id` unset the policy matches no row, and an UPDATE would change nothing and still
-- succeed (#1236, 20261127000000_backfill_custom_spec_progression_without_forced_rls). So FORCE is
-- turned off on both tables the policy reads, the UPDATE runs, and FORCE is turned back on. Prisma
-- Migrate sends the file as one query string, which PostgreSQL runs as one transaction, so a failure
-- leaves FORCE on and changes nothing.
--
-- Locks. Turning FORCE off takes an ACCESS EXCLUSIVE lock on each table until the migration commits,
-- so reads of custom programs wait for this one UPDATE.
--
-- Deploy ordering (ADR-027): the old API revision reads '' as no activation already, and stores what
-- it is sent; a web page loaded before the deploy may still send 'compound' for a new slot, which
-- the old revision stores and the new one clears on the next save. Rollback: none needed; the
-- cleared text named no movement, and nothing reads it as a classification since #961.

SET LOCAL lock_timeout = '5s';

ALTER TABLE "custom_program" NO FORCE ROW LEVEL SECURITY;

ALTER TABLE "custom_program_spec" NO FORCE ROW LEVEL SECURITY;

UPDATE "custom_program_spec"
SET "activation" = ''
WHERE "activation" <> ''
  AND lower(btrim("activation", E' \t\r\n')) IN ('', 'compound', 'isolation', 'none', 'n/a');

ALTER TABLE "custom_program_spec" FORCE ROW LEVEL SECURITY;

ALTER TABLE "custom_program" FORCE ROW LEVEL SECURITY;
