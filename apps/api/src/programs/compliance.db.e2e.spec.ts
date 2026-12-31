// Real-Postgres E2E for program compliance (#3436): a skip's reason code, the compliance goal and
// GET /compliance through the Prisma adapters, as lifting_app under row-level security.
// compliance.e2e.spec.ts covers the counting itself against the in-memory adapters.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { ComplianceResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const PROGRAM = '5-3-1';
const PREFIX = 'compliance-db-';
const ALICE = `${PREFIX}alice`;
const BOB = `${PREFIX}bob`;

const isoDay = (offsetDays: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays)).toISOString().slice(0, 10);
};

describeOrSkip('program compliance (full app, lifting_app role)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  const injectAs = (user: string, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, macrocycleId?: string) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${user}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: macrocycleId }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await deleteUserRows(owner, PREFIX);
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await deleteUserRows(owner, PREFIX);
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  // spec: requirement-320, requirement-321, rule-331, rule-332
  it('stores the reason code and goal, and counts the legitimate skip, for that lifter only', async () => {
    for (const user of [ALICE, BOB]) {
      expect((await injectAs(user, 'POST', `/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: isoDay(-10) })).statusCode).toBe(201);
      expect((await injectAs(user, 'PATCH', '/users/me/settings', { activeProgram: PROGRAM })).statusCode).toBe(200);
    }
    const first = (await injectAs(ALICE, 'GET', `/programs/${PROGRAM}/workouts/1`)).json<WorkoutResponse>();
    const skipped = await injectAs(
      ALICE,
      'POST',
      `/programs/${PROGRAM}/macrocycles/1/workouts/1/skip`,
      { reasonCode: 'injury', reason: 'Tweaked a knee' },
      first.macrocycleId,
    );
    expect(skipped.statusCode).toBe(204);
    expect((await injectAs(ALICE, 'PATCH', '/users/me/settings', { complianceGoal: 80 })).json().complianceGoal).toBe(80);

    expect((await injectAs(ALICE, 'GET', `/programs/${PROGRAM}/workouts/1`)).json<WorkoutResponse>()).toMatchObject({
      skipped: true,
      skipReason: 'Tweaked a knee',
      skipReasonCode: 'injury',
    });

    const alice = (await injectAs(ALICE, 'GET', `/compliance?today=${isoDay(0)}`)).json<ComplianceResponse>();
    expect(alice.due).toBeGreaterThan(0);
    expect(alice).toMatchObject({ done: 0, legitimateMisses: 1, percent: 0, goal: 80 });
    expect(alice.reasons).toEqual([{ reason: 'injury', count: 1, macrocycles: 1, recurring: false }]);

    const bob = (await injectAs(BOB, 'GET', `/compliance?today=${isoDay(0)}`)).json<ComplianceResponse>();
    expect(bob).toMatchObject({ due: alice.due, legitimateMisses: 0, goal: 90, reasons: [] });
  }, DB_E2E_HOOK_TIMEOUT_MS);
});
