/** @jest-environment node */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// A spec that takes `test` from '@playwright/test' still runs, but a failure in it won't name a
// script, stylesheet or mock API request the page lost (#2422, #2473).
test("every spec imports from './fixtures', not '@playwright/test'", () => {
  const specs = readdirSync(__dirname).filter((file) => file.endsWith('.spec.ts'));
  expect(specs).toContain('skip-link.spec.ts');

  const offenders = specs.filter((file) => {
    const source = readFileSync(join(__dirname, file), 'utf8');
    return source.includes("'@playwright/test'") || !source.includes("from './fixtures'");
  });

  expect(offenders).toEqual([]);
});
