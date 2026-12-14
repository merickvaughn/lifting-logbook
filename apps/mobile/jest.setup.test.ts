import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { APP_REACT_NATIVE_IMPORTS } from './jest.setup';

/**
 * Every name the app's own source (not its tests) imports from react-native: the workspace's
 * top-level files, `app/` and `components/`. Listed, not walked from the root, which would also
 * walk node_modules.
 */
function appReactNativeImports(): string[] {
  const top = readdirSync(__dirname, { encoding: 'utf8' });
  const nested = ['app', 'components'].flatMap((dir) =>
    readdirSync(join(__dirname, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file)),
  );
  const files = [...top, ...nested].filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== 'jest.setup.ts',
  );
  const names = new Set<string>();
  for (const file of files) {
    const source = readFileSync(join(__dirname, file), 'utf8');
    for (const [, list] of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'react-native'/g)) {
      for (const entry of list.split(',')) {
        const name = entry.trim().split(/\s+as\s+/)[0];
        if (name && !name.startsWith('type ')) names.add(name);
      }
    }
  }
  return [...names].sort();
}

// #2324: a name missing from the list is read inside the first test that renders it, where its
// cold load can exceed the test's time limit on CI.
it('loads every react-native name the app imports before the tests run', () => {
  const found = appReactNativeImports();
  expect(found.length).toBeGreaterThan(0);
  expect(found.filter((name) => !(APP_REACT_NATIVE_IMPORTS as readonly string[]).includes(name))).toEqual([]);
});
