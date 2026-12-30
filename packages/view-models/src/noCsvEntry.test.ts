import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The mobile app loads view-models on Hermes, which has no global `Buffer`. `@lifting-logbook/core/csv`
 * loads csv-parse, which calls `Buffer.from` as it loads, so a module that imports it crashes the
 * screen that uses it on a phone (#1618, #3233). Jest runs on Node, which has `Buffer`, so a
 * screen's own tests can't catch it; this reads the sources instead. Tests may import it.
 */
const CSV_ENTRY = /from\s+['"]@lifting-logbook\/core\/csv['"]|require\(\s*['"]@lifting-logbook\/core\/csv['"]\s*\)/;

function csvEntryImporters(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f) && !/\.test(-support)?\.tsx?$/.test(f))
    .filter((f) => CSV_ENTRY.test(readFileSync(path.join(dir, f), 'utf8')));
}

describe('view-models without core/csv (#3233)', () => {
  it('has no module that imports core/csv', () => {
    expect(csvEntryImporters(__dirname)).toEqual([]);
  });

  it('finds an import of core/csv when one is there', () => {
    // The known-bad case: this file's own pattern, read as a module, matches.
    expect(CSV_ENTRY.test("import { parseCsvText } from '@lifting-logbook/core/csv';")).toBe(true);
    expect(CSV_ENTRY.test("const csv = require('@lifting-logbook/core/csv');")).toBe(true);
    expect(CSV_ENTRY.test("import { formatWeight } from '@lifting-logbook/core';")).toBe(false);
  });
});
