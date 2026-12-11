/**
 * Writes Expo Router's typed-route declarations (`.expo/types/router.d.ts`) and `expo-env.d.ts`
 * without starting the dev server, so `npm run typecheck` fails on a link to a route that doesn't
 * exist (#2047). `expo start` writes the same files; both are gitignored.
 *
 * It calls the generator `expo start` itself uses, resolved the way @expo/cli resolves it. That
 * module path is Expo's internal, not a public API: if an Expo SDK upgrade moves it, this script
 * stops with MODULE_NOT_FOUND and `typecheck` fails, rather than passing without route types. Find
 * the new path in @expo/cli's `build/src/start/server/type-generation/routes.js`.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resolveFrom = (from, request) => createRequire(path.join(from, 'noop.js')).resolve(request);

const expoDir = path.dirname(resolveFrom(projectRoot, 'expo/package.json'));
const cliDir = path.dirname(resolveFrom(expoDir, '@expo/cli/package.json'));
const generatorPath = resolveFrom(cliDir, '@expo/router-server/build/typed-routes');

// The generator reads the routes directory from this variable, as `expo start` sets it.
process.env.EXPO_ROUTER_APP_ROOT = path.join(projectRoot, 'app');
const generator = createRequire(import.meta.url)(generatorPath);

const typesDirectory = path.join(projectRoot, '.expo', 'types');
fs.mkdirSync(typesDirectory, { recursive: true });
generator.regenerateDeclarations(typesDirectory, {});

fs.writeFileSync(
  path.join(projectRoot, 'expo-env.d.ts'),
  '/// <reference types="expo/types" />\n\n' +
    '// NOTE: This file should not be edited and should be in your git ignore\n',
);
