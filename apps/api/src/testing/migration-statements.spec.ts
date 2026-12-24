import { migrationStatements, splitMigrationSql } from './migration-statements';

describe('splitMigrationSql (#1652)', () => {
  it('splits on ; outside comments and quotes, and replaces the lock timeout', () => {
    const sql = [
      '-- A header comment; with a semicolon.',
      "SET LOCAL lock_timeout = '40s';",
      '',
      'UPDATE "t" -- an inline comment; that a naive split would cut here',
      "SET \"a;b\" = 'x; -- not a comment' /* a block; comment */",
      'WHERE "id" = 1;',
      'ALTER TABLE "t" FORCE ROW LEVEL SECURITY;',
      '-- A trailing comment.',
    ].join('\n');

    expect(splitMigrationSql(sql)).toEqual([
      "SET LOCAL lock_timeout = '20s'",
      'UPDATE "t" \nSET "a;b" = \'x; -- not a comment\'  \nWHERE "id" = 1',
      'ALTER TABLE "t" FORCE ROW LEVEL SECURITY',
    ]);
  });

  it('keeps a dollar-quoted body whole, with its semicolons and comments (#2850)', () => {
    const sql = [
      'CREATE FUNCTION "f"() RETURNS void LANGUAGE plpgsql AS $$',
      'BEGIN',
      "  PERFORM 1; -- a comment; inside the body",
      '  RAISE NOTICE $tag$a; b$tag$;',
      'END;',
      '$$;',
      'DROP TABLE "t";',
    ].join('\n');

    expect(splitMigrationSql(sql)).toEqual([
      [
        'CREATE FUNCTION "f"() RETURNS void LANGUAGE plpgsql AS $$',
        'BEGIN',
        '  PERFORM 1; -- a comment; inside the body',
        '  RAISE NOTICE $tag$a; b$tag$;',
        'END;',
        '$$',
      ].join('\n'),
      'DROP TABLE "t"',
    ]);
  });

  it('reads a shipped migration by name', () => {
    const statements = migrationStatements('20261111000001_backfill_custom_spec_progression');
    expect(statements).toEqual([
      "SET LOCAL lock_timeout = '20s'",
      'UPDATE "custom_program_spec" SET "progression" = \'amrap_gated\' WHERE "progression" IS NULL',
    ]);
  });
});
