// apps/api's test task must receive LIFTING_SKIP_DB_E2E through turbo's strict env mode,
// or the documented Docker-down recovery (`LIFTING_SKIP_DB_E2E=1 npx turbo run test`)
// fails with the same Docker error it is meant to skip. See #1167.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { stripJsonComments } from './check-turbo-dev-build-dep.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const turbo = JSON.parse(stripJsonComments(readFileSync(resolve(root, 'turbo.json'), 'utf8')));

test("apps/api's test task declares LIFTING_SKIP_DB_E2E in env", () => {
  const task = turbo.tasks['@lifting-logbook/api#test'] ?? turbo.tasks.test;
  assert.ok(task, 'turbo.json has no test task for @lifting-logbook/api');
  assert.ok(
    (task.env ?? []).includes('LIFTING_SKIP_DB_E2E'),
    `test task env is ${JSON.stringify(task.env)}; add "LIFTING_SKIP_DB_E2E"`,
  );
});
