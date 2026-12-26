import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildLiftRecordsPreImage, liftRecordNaturalKey, MAX_SET_NUM, MAX_SET_OCCURRENCE } from '@lifting-logbook/core';
import type { UserWorkoutSchedule } from '@lifting-logbook/types';
import { emptyFocusDayState, MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import {
  findResponseMismatch,
  liftRecordResponseSchema,
  liftRecordsResponseSchema,
  trainingMaxesResponseSchema,
  trainingMaxHistoryEntryResponseSchema,
  trainingMaxHistoryResponseSchema,
  workoutResponseSchema,
  type ResponseSchema,
} from '@lifting-logbook/types/response-schemas';
import type { InjectOptions } from 'fastify';
import { SEED_PROGRAM } from '../adapters/in-memory/fixtures';
import type { RepositoryBundle } from '../ports/factory';
import { currentMacrocycleId, injectPage } from './macrocycle-id';

/** The prefix every route below starts with, so a change to the paths is one edit here. */
const API = '';
/** The error-body code for a write naming a macrocycle the program no longer has. */
const MACROCYCLE_MOVED = 'macrocycle-moved';

/**
 * Asserts a response matches the schema api-client checks it against (#1695), so a server change
 * that would fail in the client fails here first.
 */
function expectMatchesSchema(schema: ResponseSchema, body: unknown): void {
  expect(findResponseMismatch(schema, body)).toBeUndefined();
}

/**
 * One backend the programs contract runs against (#1668). `programs.e2e.spec.ts` supplies the
 * in-memory repositories and `programs.db.e2e.spec.ts` supplies Postgres through Prisma, so each
 * case below is written once and holds for both.
 */
export interface ProgramsBackend {
  /** Names the backend in the suite's title. */
  name: string;
  /**
   * Builds the app, with {@link seededUser}'s data in place: the seed program's macrocycle 1,
   * its training maxes and its macrocycle-1 lift records (`adapters/in-memory/fixtures`).
   */
  createApp(): Promise<NestFastifyApplication>;
  /** Closes the app and removes what the suite stored. */
  close(app: NestFastifyApplication | undefined): Promise<void>;
  /** The lifter the fixtures are seeded for. */
  seededUser: string;
  /** A user of the suite's own that starts with no data; the same `name` gives the same user. */
  user(name: string): string;
  /**
   * The user's repositories, used outside a request: to arrange state no route writes, and to
   * read back what a route stored. On Postgres they run as the table owner, not through RLS.
   * A read-back checks the repository's view of the stored rows, not the raw columns: a bug
   * shared by a repository's read and write mapping passes it.
   */
  repositories(app: NestFastifyApplication, userId: string): Promise<RepositoryBundle>;
  /** Timeout for creating and closing the app, when Jest's default is too short (#567). */
  hookTimeoutMs?: number;
}

/**
 * The programs HTTP contract. Tests in a `describe` marked order-sensitive read the state the
 * test before them left, so keep their order.
 */
export function describeProgramsContract(backend: ProgramsBackend): void {
  describe(`Programs HTTP (e2e, ${backend.name})`, () => {
    let app: NestFastifyApplication;

    beforeAll(async () => {
      app = await backend.createApp();
    }, backend.hookTimeoutMs);

    afterAll(async () => {
      await backend.close(app);
    }, backend.hookTimeoutMs);

    /** The repositories of `userId`, outside a request. */
    const repositoriesOf = (userId: string) => backend.repositories(app, userId);

    const AUTH = { authorization: `Bearer ${backend.seededUser}` };
    /** The id header of a page open on the seed program's current macrocycle. */
    const currentPage = async (authorization: string) => ({
      [MACROCYCLE_ID_HEADER]: await currentMacrocycleId(app, SEED_PROGRAM, authorization),
    });

    const get = (url: string) =>
      injectPage(app, { method: 'GET', url, headers: AUTH });

    const post = (url: string) =>
      injectPage(app, { method: 'POST', url, headers: AUTH });

    const postJson = (url: string, body: unknown) =>
      injectPage(app, {
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify(body),
      });

    const patchJson = (url: string, body: unknown) =>
      injectPage(app, {
        method: 'PATCH',
        url,
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify(body),
      });

    const putJson = (url: string, body: unknown) =>
      injectPage(app, {
        method: 'PUT',
        url,
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify(body),
      });

    const deleteReq = (url: string) =>
      injectPage(app, { method: 'DELETE', url, headers: AUTH });

    /** Requests as `userId`, for a test with a user of its own. */
    const sendAs = (userId: string) => (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) =>
      injectPage(app, {
        method,
        url,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${userId}` },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });

    it('GET /health returns ok without auth', async () => {
      const res = await app
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
    });

    it('GET /programs/:program/macrocycles/current returns 401 without auth', async () => {
      const res = await app
        .getHttpAdapter()
        .getInstance()
        .inject({ method: 'GET', url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current` });
      expect(res.statusCode).toBe(401);
    });

    it('GET /programs/:program/macrocycles/current returns the seeded macrocycle', async () => {
      const res = await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.program).toBe(SEED_PROGRAM);
      expect(body.macrocycleNum).toBe(1);
      expect(body.macrocycleStartDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('GET /programs/:program/workouts/:workoutNum returns grouped lifts', async () => {
      const res = await get(`${API}/programs/${SEED_PROGRAM}/workouts/1`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.workoutNum).toBe(1);
      expect(body.lifts.length).toBeGreaterThan(0);
      expectMatchesSchema(workoutResponseSchema, body);
      // Every logged set carries its record id and notes (issue #978) — the id is the
      // natural key, the same value LiftRecordResponse.id carries, so the logging page can
      // PATCH it without a second fetch.
      const logged = body.lifts.find((l: { sets: unknown[] }) => l.sets.length > 0);
      expect(logged).toBeDefined();
      expect(logged.sets[0]).toMatchObject({
        id: expect.stringMatching(/-1$/),
        notes: expect.any(String),
      });
    });

    it('GET /programs/:program/workouts/:workoutNum resolves a tiled week-2 workout in no-schedule mode (issue #740)', async () => {
      // The seeded 5-3-1 program is a 3-week block of offsets {0,3} but a canonical
      // length of 12 weeks, and the seeded user has no workout schedule. Workout 3 is
      // the first workout of week 2. Pre-#740 the no-schedule cap was the block's 2
      // distinct offsets, so this 400'd; now it tiles to the full length and resolves.
      const res = await get(`${API}/programs/${SEED_PROGRAM}/workouts/3`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.workoutNum).toBe(3);
      expect(body.week).toBe(2);
      // …and it plans block week 2's first day, not the whole week (issue #1014).
      expect(body.offset).toBe(0);
      expect(body.lifts.map((l: { lift: string }) => l.lift)).toEqual(['Squat', 'Bench Press']);
      expectMatchesSchema(workoutResponseSchema, body);
    });

    it('GET /programs/:program/workouts/:workoutNum plans only its own day’s lifts (issue #1014)', async () => {
      // The seeded 5-3-1 block trains Squat + Bench Press at offset 0 and Deadlift +
      // Overhead Press at offset 3. Pre-#1014 every workout listed all four.
      const res = await get(`${API}/programs/${SEED_PROGRAM}/workouts/2`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect([body.week, body.offset]).toEqual([1, 3]);
      expect(body.lifts.map((l: { lift: string }) => l.lift)).toEqual(['Deadlift', 'Overhead Press']);
    });

    it('GET /programs/:program/training-maxes returns the seeded maxes', async () => {
      const res = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes`);
      expect(res.statusCode).toBe(200);
      expect(res.json().length).toBeGreaterThan(0);
      expectMatchesSchema(trainingMaxesResponseSchema, res.json());
    });

    it('GET /programs/:program/lift-records returns records for current macrocycle', async () => {
      const res = await get(`${API}/programs/${SEED_PROGRAM}/lift-records`);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Array.isArray(body)).toBe(true);
      expect(body.every((r: { macrocycleNum: number }) => r.macrocycleNum === 1)).toBe(true);
      expect(body.length).toBeGreaterThan(0);
      expectMatchesSchema(liftRecordsResponseSchema, body);
    });

    // Issue #1027: a day can plan one lift twice, and each occurrence logs its own set 1.
    // A user of its own, with its own macrocycle 1, so these records disturb no other test.
    // Each occurrence's id PATCHes only its own set.
    it('POST /programs/:program/lift-records logs a lift’s second occurrence apart from its first', async () => {
      const userId = backend.user('user-occurrence');
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${userId}` };
      const postAs = (url: string, body: unknown) =>
        injectPage(app, { method: 'POST', url, headers, payload: JSON.stringify(body) });
      expect((await postAs(`${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, {})).statusCode).toBe(201);
      const base = { macrocycleNum: 1, workoutNum: 1, date: '2026-07-01', lift: 'Squat', setNum: 1, reps: 5 };
      const first = await postAs(`${API}/programs/${SEED_PROGRAM}/lift-records`, { ...base, weight: 200 });
      const second = await postAs(`${API}/programs/${SEED_PROGRAM}/lift-records`, { ...base, occurrence: 1, weight: 135 });
      expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
      expect(first.json()).not.toHaveProperty('occurrence');
      expect(second.json()).toMatchObject({ occurrence: 1, weight: 135 });
      expect(second.json().id).not.toBe(first.json().id);
      expectMatchesSchema(liftRecordResponseSchema, first.json());
      expectMatchesSchema(liftRecordResponseSchema, second.json());

      const patched = await injectPage(app, {
        method: 'PATCH',
        url: `${API}/programs/${SEED_PROGRAM}/lift-records/${encodeURIComponent(second.json().id)}`,
        headers,
        payload: JSON.stringify({ weight: 140 }),
      });
      expect(patched.statusCode).toBe(200);
      expectMatchesSchema(liftRecordResponseSchema, patched.json());
      const stored = await (await repositoriesOf(userId)).liftRecord.getLiftRecords(SEED_PROGRAM, 1, 1);
      expect(stored.map((r) => [r.occurrence ?? 0, r.weight]).sort()).toEqual([
        [0, 200],
        [1, 140],
      ]);

      const bad = await postAs(`${API}/programs/${SEED_PROGRAM}/lift-records`, { ...base, occurrence: -1, weight: 135 });
      expect(bad.statusCode).toBe(400);
    });

    it('GET /programs/:program/spec returns the seeded program spec', async () => {
      const res = await get(`${API}/programs/${SEED_PROGRAM}/spec`);
      expect(res.statusCode).toBe(200);
      expect(res.json().length).toBeGreaterThan(0);
    });

    it('GET /programs/rpt/spec returns the full seeded RPT spec (regression: issue #739)', async () => {
      // `rpt` was added to PRESET_BASE_SPECS in #596 but never seeded into the
      // in-memory adapter, so this endpoint silently returned [] for every
      // onboarded RPT user. The RPT split is 9 rows across 3 workout days
      // (offsets 0/2/4), each a distinct lift.
      const res = await get(`${API}/programs/rpt/spec`);
      expect(res.statusCode).toBe(200);
      const rows: { offset: number; lift: string }[] = res.json();
      expect(rows).toHaveLength(9);
      expect(new Set(rows.map((r) => r.offset))).toEqual(new Set([0, 2, 4]));
      expect(new Set(rows.map((r) => r.lift)).size).toBe(9);
    });

    it('GET unknown program returns 404', async () => {
      const res = await get(`${API}/programs/does-not-exist/macrocycles/current`);
      expect(res.statusCode).toBe(404);
    });

    // ---------------------------------------------------------------------------
    // Workout reschedule (read-compatible: uses seeded macrocycle 1 data)
    // Run before write operations so macrocycleNum is still 1.
    // ---------------------------------------------------------------------------

    describe('workout reschedule', () => {
      const RESCHEDULE_URL = `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/1/reschedule`;

      it('PATCH reschedule returns 204 No Content', async () => {
        const res = await patchJson(RESCHEDULE_URL, { newDate: '2026-06-01' });
        expect(res.statusCode).toBe(204);
      });

      it('GET workout after reschedule includes overrideDate', async () => {
        await patchJson(RESCHEDULE_URL, { newDate: '2026-06-01' });
        const res = await get(`${API}/programs/${SEED_PROGRAM}/workouts/1`);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.overrideDate).toBe('2026-06-01');
        const stored = await (await repositoriesOf(backend.seededUser)).workoutDateOverride.getOverridesForMacrocycle(SEED_PROGRAM, 1);
        expect(stored.get(1)?.toISOString().slice(0, 10)).toBe('2026-06-01');
      });

      it('PATCH reschedule with invalid date returns 400', async () => {
        const res = await patchJson(RESCHEDULE_URL, { newDate: 'not-a-date' });
        expect(res.statusCode).toBe(400);
      });

      it('PATCH reschedule with invalid workoutNum returns 400', async () => {
        const res = await patchJson(
          `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/0/reschedule`,
          { newDate: '2026-06-01' },
        );
        expect(res.statusCode).toBe(400);
      });

      it('PATCH reschedule with out-of-range workoutNum returns 400', async () => {
        // 9999 is a positive integer (passes the old check) but far past the
        // program's canonical length — an override there is dead data.
        const res = await patchJson(
          `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/9999/reschedule`,
          { newDate: '2026-06-01' },
        );
        expect(res.statusCode).toBe(400);
      });

      it('PATCH reschedule with a macrocycleNum the program lacks returns 409 macrocycle-moved', async () => {
        // Seed's active macrocycle is 1 (these tests run before any new-macrocycle writes), and
        // the program has no macrocycle 2 (ADR-042), so no page has an id for it: a page open on
        // 1 is told where its macrocycle is (#1200). The 400 for a stored, non-active macrocycle
        // is covered in reschedule.controller.spec.ts.
        const res = await injectPage(app, {
          method: 'PATCH',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/2/workouts/1/reschedule`,
          headers: { 'content-type': 'application/json', ...AUTH, ...(await currentPage(AUTH.authorization)) },
          payload: JSON.stringify({ newDate: '2026-06-01' }),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: MACROCYCLE_MOVED, macrocycleNum: 1 });
      });

      it('PATCH reschedule requires auth', async () => {
        const injectRaw = (opts: InjectOptions) => injectPage(app, opts);
        const res = await injectRaw({ method: 'PATCH', url: RESCHEDULE_URL });
        expect(res.statusCode).toBe(401);
      });

      it('PATCH reschedule with unknown program returns 404', async () => {
        const res = await patchJson(
          `${API}/programs/no-such-program/macrocycles/1/workouts/1/reschedule`,
          { newDate: '2026-06-01' },
        );
        expect(res.statusCode).toBe(404);
      });

      it('PATCH reschedule with datetime string returns 400', async () => {
        const res = await patchJson(RESCHEDULE_URL, { newDate: '2026-06-01T12:00:00Z' });
        expect(res.statusCode).toBe(400);
      });

      it('isolates reschedule overrides between users', async () => {
        const injectRaw = (opts: InjectOptions) => injectPage(app, opts);
        // Alice is the seeded user (has a macrocycle dashboard); Bob is a fresh user.
        const AS_ALICE = AUTH;
        const bobId = backend.user('user-bob-reschedule');
        const AS_BOB   = { authorization: `Bearer ${bobId}` };

        // Alice reschedules workout 1 of macrocycle 1
        const patchRes = await injectRaw({
          method: 'PATCH',
          url: RESCHEDULE_URL,
          headers: { 'content-type': 'application/json', ...AS_ALICE },
          payload: JSON.stringify({ newDate: '2026-08-15' }),
        });
        expect(patchRes.statusCode).toBe(204);

        // Bob reads the same workout — his bundle is independent; Alice's override must not appear
        const bobWorkout = await injectRaw({
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/workouts/1`,
          headers: AS_BOB,
        });
        expect(bobWorkout.statusCode).toBe(200);
        expect(bobWorkout.json().overrideDate).toBeUndefined();

        // Stored for Alice only.
        const alice = await (await repositoriesOf(backend.seededUser)).workoutDateOverride.getOverridesForMacrocycle(SEED_PROGRAM, 1);
        expect(alice.get(1)?.toISOString().slice(0, 10)).toBe('2026-08-15');
        expect((await (await repositoriesOf(bobId)).workoutDateOverride.getOverridesForMacrocycle(SEED_PROGRAM, 1)).size).toBe(0);
      });
    });

    // -------------------------------------------------------------------------
    // Write endpoints — order-sensitive; each test mutates the seeded user's stored
    // state and the next test observes that state. Do not reorder or randomize.
    // -------------------------------------------------------------------------

    describe('write operations', () => {
      // A user of its own, so the seeded user's maxes keep the values the tests below trace.
      it('PATCH /programs/:program/training-maxes updates maxes and returns the full set', async () => {
        const userId = backend.user('patch-training-maxes');
        const res = await injectPage(app, {
          method: 'PATCH',
          url: `${API}/programs/${SEED_PROGRAM}/training-maxes`,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${userId}` },
          payload: JSON.stringify({ maxes: [{ lift: 'Squat', weight: 300, unit: 'lbs' }] }),
        });
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(Array.isArray(body)).toBe(true);
        const squat = body.find((m: { lift: string }) => m.lift === 'Squat');
        expect(squat).toMatchObject({
          lift: 'Squat',
          weight: 300,
          unit: 'lbs',
          dateUpdated: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        });
        expectMatchesSchema(trainingMaxesResponseSchema, body);
      });

      it('POST /programs/:program/training-maxes/recalculate flags reductions and returns { maxes, flagged }', async () => {
        // Capture seeded Squat max before recalculate (macrocycle 1 has Squat records)
        const beforeRes = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes`);
        const squatBefore = beforeRes
          .json()
          .find((m: { lift: string }) => m.lift === 'Squat').weight;

        const res = await post(`${API}/programs/${SEED_PROGRAM}/training-maxes/recalculate`);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(Array.isArray(body.maxes)).toBe(true);
        expect(body.maxes.length).toBeGreaterThan(0);
        expect(Array.isArray(body.flagged)).toBe(true);
        for (const m of body.maxes) {
          expect(m).toMatchObject({
            lift: expect.any(String),
            weight: expect.any(Number),
            unit: 'lbs',
            dateUpdated: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
          });
        }
        // Macrocycle-1 Squat's top set, set 3 as the 5/3/1 climbs (#1819), was logged at 265 lbs →
        // proposed max 270 < seeded TM 315.
        // Reduction must be flagged, not auto-applied; TM is unchanged.
        const squatFlag = body.flagged.find((f: { lift: string }) => f.lift === 'Squat');
        expect(squatFlag).toBeDefined();
        expect(squatFlag.currentWeight).toBe(squatBefore);
        expect(squatFlag.proposedWeight).toBe(270); // 265 + increment 5
        const squatAfter = body.maxes.find((m: { lift: string }) => m.lift === 'Squat').weight;
        expect(squatAfter).toBe(squatBefore); // max unchanged
      });

      it('POST /programs/:program/macrocycles advances macrocycleNum and persists new maxes', async () => {
        // Pre-condition: recalculate does not advance the macrocycle; counter is still 1
        expect((await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`)).json().macrocycleNum).toBe(1);

        const res = await post(`${API}/programs/${SEED_PROGRAM}/macrocycles`);
        expect(res.statusCode).toBe(201);
        const body = res.json();
        expect(body.program).toBe(SEED_PROGRAM);
        // Macrocycle counter must have advanced from the seeded value of 1
        expect(body.macrocycleNum).toBe(2);
        expect(body.macrocycleStartDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

        // Verify the persisted dashboard is readable via GET
        const getRes = await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`);
        expect(getRes.statusCode).toBe(200);
        expect(getRes.json().macrocycleNum).toBe(2);
      });

      it('POST /programs/:program/macrocycles with fromMacrocycleNum uses that macrocycle\'s records', async () => {
        // Pre-condition: macrocycle is at 2 (advanced by previous test).
        // fromMacrocycleNum=1 takes its maxes from macrocycle 1's records, but the new macrocycle
        // still takes the next free number, 3, so it can't reuse 2 (ADR-042).
        expect((await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`)).json().macrocycleNum).toBe(2);
        const res = await postJson(`${API}/programs/${SEED_PROGRAM}/macrocycles`, { fromMacrocycleNum: 1 });
        expect(res.statusCode).toBe(201);
        const body = res.json();
        expect(body.macrocycleNum).toBe(3);
        expect(body.macrocycleStartDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      });

      it('POST /programs/:program/macrocycles with macrocycleDate pins the new macrocycle\'s start date', async () => {
        // Pre-condition: the previous test moved the macrocycle to 3.
        expect((await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`)).json().macrocycleNum).toBe(3);
        const res = await postJson(`${API}/programs/${SEED_PROGRAM}/macrocycles`, {
          macrocycleDate: '2026-06-01',
        });
        expect(res.statusCode).toBe(201);
        expect(res.json().macrocycleStartDate).toBe('2026-06-01');
        // It starts before macrocycles 2 and 3, which started today, so it is renumbered to 2 (#1200).
        expect(res.json().macrocycleNum).toBe(2);
        expect((await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`)).json().macrocycleNum).toBe(2);
      });

      // A number the program doesn't have: no id is a 400, and a page's id, which names another
      // number, is a 409 (#1200). It was a 404 under ADR-042, and before that a 400 for having no records.
      it('POST /programs/:program/macrocycles with an unknown fromMacrocycleNum returns 409 macrocycle-moved', async () => {
        // No page has an id for a macrocycle the program lacks, so a page's id names another (#1200).
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles`,
          headers: { 'content-type': 'application/json', ...AUTH, ...(await currentPage(AUTH.authorization)) },
          payload: JSON.stringify({ fromMacrocycleNum: 99 }),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: MACROCYCLE_MOVED });
      });

      it('POST /programs/unknown/macrocycles returns 404', async () => {
        const res = await post(`${API}/programs/does-not-exist/macrocycles`);
        expect(res.statusCode).toBe(404);
      });
    });

    // -------------------------------------------------------------------------
    // Multi-workout progression scenario — order-sensitive, continues from the
    // state left by 'write operations' above: macrocycleNum=2 (the macrocycle pinned to 2026-06-01, renumbered by start date), dev-token user.
    //
    // TMs after write operations (deterministic trace):
    //   Squat:          315 lbs  (macrocycle-1 set-1 was 205 lbs → proposed 210 < 315 → flagged, not applied)
    //   Bench Press:    225 lbs  (no macrocycle-1 Bench records; unchanged from seed)
    //   Deadlift:       405 lbs  (no macrocycle-1 DL records; unchanged from seed)
    //   Overhead Press: 145 lbs  (no macrocycle-1 OHP records; unchanged from seed)
    //
    // Macrocycle 2 records logged below use dates newer than the seed dateUpdated (2026-04-13),
    // so the progression gate (record.date > max.dateUpdated) passes for hits.
    // Both Squat (200+5=205 < 315) and Deadlift (300+10=310 < 405) would be reductions
    // → both flagged, not applied.
    // -------------------------------------------------------------------------

    describe('multi-workout progression scenario', () => {
      it('logs bodyweight at session start', async () => {
        const res = await putJson(`${API}/body-weight/2026-07-01`, { weight: 190, unit: 'lbs' });
        expect(res.statusCode).toBe(204);
      });

      it('logs workout 1 — Squat hits target, Bench Press misses', async () => {
        // Squat set 3, the top set (#1819): reps=5 >= spec.reps=5 → progression gate passes
        const squatRes = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 2,
          workoutNum: 1,
          date: '2026-07-01',
          lift: 'Squat',
          setNum: 3,
          weight: 200,
          reps: 5,
          notes: '',
        });
        expect(squatRes.statusCode).toBe(201);

        // Bench Press set 3, the top set (#1819): reps=3 < spec.reps=5 → progression gate fails
        const benchRes = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 2,
          workoutNum: 1,
          date: '2026-07-01',
          lift: 'Bench Press',
          setNum: 3,
          weight: 160,
          reps: 3,
          notes: '',
        });
        expect(benchRes.statusCode).toBe(201);
      });

      it('logs workout 2 — Deadlift hits target, Overhead Press misses', async () => {
        // Deadlift set 3, the top set (#1819): reps=5 >= spec.reps=5 → progression gate passes
        const dlRes = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 2,
          workoutNum: 2,
          date: '2026-07-08',
          lift: 'Deadlift',
          setNum: 3,
          weight: 300,
          reps: 5,
          notes: '',
        });
        expect(dlRes.statusCode).toBe(201);

        // Overhead Press set 3, the top set (#1819): reps=2 < spec.reps=5 → progression gate fails
        const ohpRes = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 2,
          workoutNum: 2,
          date: '2026-07-08',
          lift: 'Overhead Press',
          setNum: 3,
          weight: 100,
          reps: 2,
          notes: '',
        });
        expect(ohpRes.statusCode).toBe(201);
      });

      it('GET /workouts/1 reflects completion status after workout 1 is logged', async () => {
        const res = await get(`${API}/programs/${SEED_PROGRAM}/workouts/1`);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.macrocycleNum).toBe(2);
        expect(body.workoutNum).toBe(1);
        const liftNames = body.lifts.map((l: { lift: string }) => l.lift);
        expect(liftNames).toContain('Squat');
        expect(liftNames).toContain('Bench Press');
      });

      it('GET /workouts/1 set ids round-trip through PATCH /lift-records/:id (issue #978)', async () => {
        const before = await get(`${API}/programs/${SEED_PROGRAM}/workouts/1`);
        expect(before.statusCode).toBe(200);
        const squat = (before.json() as { lifts: { lift: string; planned: boolean; sets: { id: string; reps: number; notes: string }[] }[] })
          .lifts.find((l) => l.lift === 'Squat');
        expect(squat).toBeDefined();
        expect(squat?.planned).toBe(false);
        const set = squat?.sets[0];
        expect(set).toMatchObject({ reps: 5, notes: '' });
        expect(set?.id).toMatch(/-Squat-3$/);

        // The id on the workout's set is the id the record endpoint answers to.
        const patched = await patchJson(`${API}/programs/${SEED_PROGRAM}/lift-records/${set?.id}`, { notes: 'belt' });
        expect(patched.statusCode).toBe(200);

        const after = await get(`${API}/programs/${SEED_PROGRAM}/workouts/1`);
        const squatAfter = (after.json() as { lifts: { lift: string; sets: { id: string; notes: string }[] }[] })
          .lifts.find((l) => l.lift === 'Squat');
        expect(squatAfter?.sets[0]).toMatchObject({ id: set?.id, notes: 'belt' });
      });

      it('GET /workouts/2 reflects completion status after workout 2 is logged', async () => {
        const res = await get(`${API}/programs/${SEED_PROGRAM}/workouts/2`);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.macrocycleNum).toBe(2);
        expect(body.workoutNum).toBe(2);
        const liftNames = body.lifts.map((l: { lift: string }) => l.lift);
        expect(liftNames).toContain('Deadlift');
        expect(liftNames).toContain('Overhead Press');
      });

      it('GET /macrocycles/current lists each logged workoutNum once, sorted (issue #982)', async () => {
        // Workout 1 holds two records (Squat + Bench Press) and workout 2 two more,
        // so the set must dedupe as well as scope to the current macrocycle.
        const res = await get(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`);
        expect(res.statusCode).toBe(200);
        expect((res.json() as { completedWorkoutNums: number[] }).completedWorkoutNums).toEqual([1, 2]);
      });

      it('POST /training-maxes/recalculate flags reductions; only genuine increases are applied', async () => {
        const res = await post(`${API}/programs/${SEED_PROGRAM}/training-maxes/recalculate`);
        expect(res.statusCode).toBe(200);
        const body = res.json() as { maxes: Array<{ lift: string; weight: number }>; flagged: Array<{ lift: string; proposedWeight: number }> };
        const findMax = (lift: string) => body.maxes.find((m) => m.lift === lift)!;
        const findFlag = (lift: string) => body.flagged.find((f) => f.lift === lift);

        // Squat hit target (200 × 5) but 200+5=205 < current TM 315 → flagged, max unchanged
        expect(findMax('Squat').weight).toBe(315);
        expect(findFlag('Squat')).toBeDefined();
        expect(findFlag('Squat')!.proposedWeight).toBe(205);

        // Bench Press missed (3 reps < 5): no update, not flagged
        expect(findMax('Bench Press').weight).toBe(225);
        expect(findFlag('Bench Press')).toBeUndefined();

        // Deadlift hit target (300 × 5) but 300+10=310 < current TM 405 → flagged, max unchanged
        expect(findMax('Deadlift').weight).toBe(405);
        expect(findFlag('Deadlift')).toBeDefined();
        expect(findFlag('Deadlift')!.proposedWeight).toBe(310);

        // Overhead Press missed (2 reps < 5): no update, not flagged
        expect(findMax('Overhead Press').weight).toBe(145);
        expect(findFlag('Overhead Press')).toBeUndefined();
      });
    });

    // -------------------------------------------------------------------------
    // Multi-macrocycle progression scenario — issue #142.
    //
    // Order-sensitive, continues from the state left by the multi-workout
    // scenario above:
    //   macrocycleNum:   2
    //   TMs:        Squat 315, Bench 225, Deadlift 405, Overhead Press 145
    //               (all dateUpdated 2026-04-13 — none updated by prior recalc)
    //   records:    macrocycle-2 set-1 entries for all 4 lifts (none updated TMs)
    //
    // Goal: drive at least one lift through a genuine TM increase across two
    // macrocycle-advance boundaries and assert the updated maxes persist into the
    // next macrocycle (the carry-forward chain that makes new-macrocycle planned
    // weights derive from prior-macrocycle outcomes).
    //
    // Logged set-1 weights are engineered at-or-near current TMs (not realistic
    // 5/3/1 loading) so the progression branch fires deterministically:
    //   record.reps >= spec.reps AND record.weight + spec.increment > current TM.
    // -------------------------------------------------------------------------

    describe('multi-macrocycle progression scenario (issue #142)', () => {
      // Tests in this block are order-dependent — do not reorder. Each `it`
      // mutates adapter state (macrocycleNum, training maxes, dateUpdated) that the
      // next one reads. Reordering will silently break expected-weight assertions
      // because the TM/dateUpdated gates in updateMaxes depend on prior state.
      it('advances from macrocycle 2 to a new macrocycle 5 to clear prior-scenario state; TMs unchanged', async () => {
        // Existing macrocycle-2 records were all flagged → updateMaxes leaves TMs at
        // 315/225/405/145. The new macrocycle starts today, after the four stored ones, so it is 5.
        const advanceRes = await post(`${API}/programs/${SEED_PROGRAM}/macrocycles`);
        expect(advanceRes.statusCode).toBe(201);
        expect(advanceRes.json().macrocycleNum).toBe(5);

        const tmRes = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes`);
        expect(tmRes.statusCode).toBe(200);
        const findTm = (lift: string) =>
          tmRes.json().find((m: { lift: string }) => m.lift === lift)!;
        expect(findTm('Squat').weight).toBe(315);
        expect(findTm('Bench Press').weight).toBe(225);
        expect(findTm('Deadlift').weight).toBe(405);
        expect(findTm('Overhead Press').weight).toBe(145);
      });

      it('macrocycle 5: logs records that drive Squat + Bench progression, leaves DL + OHP unchanged', async () => {
        // Date 2026-08-03 > all current TMs' dateUpdated (2026-04-13) → gate passes on date.
        // Squat: 315 + 5 = 320 > current TM 315 → applies (TM → 320).
        const squat = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 5, workoutNum: 1, date: '2026-08-03',
          lift: 'Squat', setNum: 3, weight: 315, reps: 5, notes: '',
        });
        expect(squat.statusCode).toBe(201);

        // Bench: 225 + 5 = 230 > current TM 225 → applies (TM → 230).
        const bench = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 5, workoutNum: 1, date: '2026-08-03',
          lift: 'Bench Press', setNum: 3, weight: 225, reps: 5, notes: '',
        });
        expect(bench.statusCode).toBe(201);

        // Deadlift: reps 3 < spec.reps 5 → gate fails (TM unchanged at 405).
        const dl = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 5, workoutNum: 1, date: '2026-08-03',
          lift: 'Deadlift', setNum: 3, weight: 300, reps: 3, notes: '',
        });
        expect(dl.statusCode).toBe(201);

        // OHP: reps 2 < spec.reps 5 → gate fails (TM unchanged at 145).
        const ohp = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 5, workoutNum: 1, date: '2026-08-03',
          lift: 'Overhead Press', setNum: 3, weight: 100, reps: 2, notes: '',
        });
        expect(ohp.statusCode).toBe(201);
      });

      it('macrocycle 5 → 6: recalculate applies Squat + Bench increases with no flags', async () => {
        const res = await post(`${API}/programs/${SEED_PROGRAM}/training-maxes/recalculate`);
        expect(res.statusCode).toBe(200);
        const body = res.json() as {
          maxes: Array<{ lift: string; weight: number }>;
          flagged: Array<{ lift: string }>;
        };
        const findMax = (lift: string) => body.maxes.find((m) => m.lift === lift)!;

        expect(findMax('Squat').weight).toBe(320);          // 315 + 5
        expect(findMax('Bench Press').weight).toBe(230);    // 225 + 5
        expect(findMax('Deadlift').weight).toBe(405);       // unchanged
        expect(findMax('Overhead Press').weight).toBe(145); // unchanged
        expect(body.flagged).toEqual([]);
      });

      it('macrocycle 5 → 6: POST /macrocycles persists updated maxes into macrocycle 6 (carry-forward)', async () => {
        const advanceRes = await post(`${API}/programs/${SEED_PROGRAM}/macrocycles`);
        expect(advanceRes.statusCode).toBe(201);
        expect(advanceRes.json().macrocycleNum).toBe(6);

        // Carry-forward assertion: the maxes that downstream macrocycle-6 planned
        // weights will be computed from must reflect macrocycle-5 outcomes.
        const tmRes = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes`);
        expect(tmRes.statusCode).toBe(200);
        const findTm = (lift: string) =>
          tmRes.json().find((m: { lift: string }) => m.lift === lift)!;
        expect(findTm('Squat').weight).toBe(320);
        expect(findTm('Bench Press').weight).toBe(230);
        expect(findTm('Deadlift').weight).toBe(405);
        expect(findTm('Overhead Press').weight).toBe(145);
      });

      it('macrocycle 6: logs records with different per-lift outcomes than macrocycle 5', async () => {
        // Date 2026-09-07 > all current TMs' dateUpdated (Squat/Bench: 2026-08-03;
        // DL/OHP: 2026-04-13) → gate passes on date for every lift.

        // Squat: reps 3 < 5 → gate fails (TM unchanged at 320).
        const squat = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 6, workoutNum: 1, date: '2026-09-07',
          lift: 'Squat', setNum: 3, weight: 322, reps: 3, notes: '',
        });
        expect(squat.statusCode).toBe(201);

        // Bench: 232 + 5 = 237 > current TM 230 → applies (TM → 237).
        const bench = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 6, workoutNum: 1, date: '2026-09-07',
          lift: 'Bench Press', setNum: 3, weight: 232, reps: 5, notes: '',
        });
        expect(bench.statusCode).toBe(201);

        // Deadlift: 410 + 10 = 420 > current TM 405 → applies (TM → 420).
        const dl = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 6, workoutNum: 1, date: '2026-09-07',
          lift: 'Deadlift', setNum: 3, weight: 410, reps: 5, notes: '',
        });
        expect(dl.statusCode).toBe(201);

        // OHP: 145 + 5 = 150 > current TM 145 → applies (TM → 150).
        const ohp = await postJson(`${API}/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum: 6, workoutNum: 1, date: '2026-09-07',
          lift: 'Overhead Press', setNum: 3, weight: 145, reps: 5, notes: '',
        });
        expect(ohp.statusCode).toBe(201);
      });

      it('macrocycle 6 → 7: recalculate composes correctly across the second boundary', async () => {
        const res = await post(`${API}/programs/${SEED_PROGRAM}/training-maxes/recalculate`);
        expect(res.statusCode).toBe(200);
        const body = res.json() as {
          maxes: Array<{ lift: string; weight: number }>;
          flagged: Array<{ lift: string }>;
        };
        const findMax = (lift: string) => body.maxes.find((m) => m.lift === lift)!;

        expect(findMax('Squat').weight).toBe(320);          // unchanged (reps<5)
        expect(findMax('Bench Press').weight).toBe(237);    // 232 + 5
        expect(findMax('Deadlift').weight).toBe(420);       // 410 + 10
        expect(findMax('Overhead Press').weight).toBe(150); // 145 + 5
        expect(body.flagged).toEqual([]);
      });

      it('macrocycle 6 → 7: POST /macrocycles persists final composed maxes into macrocycle 7', async () => {
        const advanceRes = await post(`${API}/programs/${SEED_PROGRAM}/macrocycles`);
        expect(advanceRes.statusCode).toBe(201);
        expect(advanceRes.json().macrocycleNum).toBe(7);

        const tmRes = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes`);
        expect(tmRes.statusCode).toBe(200);
        const findTm = (lift: string) =>
          tmRes.json().find((m: { lift: string }) => m.lift === lift)!;
        expect(findTm('Squat').weight).toBe(320);
        expect(findTm('Bench Press').weight).toBe(237);
        expect(findTm('Deadlift').weight).toBe(420);
        expect(findTm('Overhead Press').weight).toBe(150);
      });
    });

    // -------------------------------------------------------------------------
    // Training max history — order-sensitive, continues from multi-macrocycle scenario.
    // At this point macrocycle advances and recalculates have written history entries.
    // -------------------------------------------------------------------------

    describe('training max history', () => {
      it('GET /training-maxes/history returns entries after macrocycle advances', async () => {
        const res = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes/history`);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(Array.isArray(body.entries)).toBe(true);
        expect(body.entries.length).toBeGreaterThan(0);
        for (const e of body.entries) {
          expect(e).toMatchObject({
            id: expect.any(String),
            lift: expect.any(String),
            weight: expect.any(Number),
            unit: 'lbs',
            date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
            isPR: expect.any(Boolean),
            source: expect.stringMatching(/^(test|program)$/),
            goalMet: expect.any(Boolean),
          });
        }
        expectMatchesSchema(trainingMaxHistoryResponseSchema, body);
      });

      it('GET /training-maxes/history?lift=Bench+Press filters to that lift', async () => {
        const res = await get(
          `${API}/programs/${SEED_PROGRAM}/training-maxes/history?lift=${encodeURIComponent('Bench Press')}`,
        );
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.entries.every((e: { lift: string }) => e.lift === 'Bench Press')).toBe(true);
      });

      it('GET /training-maxes/history?isPR=true returns empty before any entry is marked', async () => {
        const res = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes/history?isPR=true`);
        expect(res.statusCode).toBe(200);
        expect(res.json().entries).toEqual([]);
      });

      it('PATCH /training-maxes/history/:id marks an entry as PR', async () => {
        const listRes = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes/history`);
        const firstId = listRes.json().entries[0].id as string;

        const patchRes = await injectPage(app, {
          method: 'PATCH',
          url: `${API}/programs/${SEED_PROGRAM}/training-maxes/history/${firstId}`,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${backend.seededUser}` },
          payload: JSON.stringify({ isPR: true }),
        });
        expect(patchRes.statusCode).toBe(200);
        expect(patchRes.json()).toMatchObject({ id: firstId, isPR: true });
        expectMatchesSchema(trainingMaxHistoryEntryResponseSchema, patchRes.json());

        // Verify persistence: GET ?isPR=true now includes the entry, and only PR entries
        const prRes = await get(`${API}/programs/${SEED_PROGRAM}/training-maxes/history?isPR=true`);
        const prEntries = prRes.json().entries as { id: string; isPR: boolean }[];
        expect(prEntries.some((e) => e.id === firstId)).toBe(true);
        expect(prEntries.every((e) => e.isPR)).toBe(true);
        const stored = await (await repositoriesOf(backend.seededUser)).trainingMaxHistory.getHistory(SEED_PROGRAM);
        expect(stored.find((e) => e.id === firstId)?.isPR).toBe(true);
      });

      it('PATCH /training-maxes/history/:id with unknown id returns 404', async () => {
        const res = await injectPage(app, {
          method: 'PATCH',
          url: `${API}/programs/${SEED_PROGRAM}/training-maxes/history/nonexistent-id`,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${backend.seededUser}` },
          payload: JSON.stringify({ isPR: true }),
        });
        expect(res.statusCode).toBe(404);
      });
    });

    it('isolates adapter state between users', async () => {
      const injectRaw = (opts: InjectOptions) => injectPage(app, opts);

      const aliceId = backend.user('user-alice');
      const bobId = backend.user('user-bob');
      const AS_ALICE = { authorization: `Bearer ${aliceId}` };
      const AS_BOB   = { authorization: `Bearer ${bobId}`  };

      // Alice writes a distinctive training max — her bundle starts empty, this creates it.
      const patchRes = await injectRaw({
        method: 'PATCH',
        url: `${API}/programs/${SEED_PROGRAM}/training-maxes`,
        headers: { 'content-type': 'application/json', ...AS_ALICE },
        payload: JSON.stringify({ maxes: [{ lift: 'Squat', weight: 999, unit: 'lbs' }] }),
      });
      expect(patchRes.statusCode).toBe(200);

      // Alice sees her value.
      const aliceRes = await injectRaw({
        method: 'GET',
        url: `${API}/programs/${SEED_PROGRAM}/training-maxes`,
        headers: AS_ALICE,
      });
      expect(aliceRes.json().find((m: { lift: string }) => m.lift === 'Squat')?.weight).toBe(999);

      // Bob reads the same program — his bundle is independent; Alice's write must not appear.
      const bobRes = await injectRaw({
        method: 'GET',
        url: `${API}/programs/${SEED_PROGRAM}/training-maxes`,
        headers: AS_BOB,
      });
      expect(bobRes.statusCode).toBe(200);
      const bobSquat = bobRes.json().find((m: { lift: string }) => m.lift === 'Squat');
      expect(bobSquat).toBeUndefined();

      // Stored for Alice only.
      const squatOf = async (userId: string) =>
        (await (await repositoriesOf(userId)).trainingMax.getTrainingMaxes(SEED_PROGRAM)).find((m) => m.lift === 'Squat');
      expect((await squatOf(aliceId))?.weight).toBe(999);
      expect(await squatOf(bobId)).toBeUndefined();
    });

    describe('strength-goals write operations', () => {
      const GOAL_URL = `${API}/programs/${SEED_PROGRAM}/strength-goals`;

      it('PUT → GET → DELETE lifecycle (relative goal)', async () => {
        // PUT creates a relative goal
        const putRes = await putJson(`${GOAL_URL}/Squat`, { goalType: 'relative', ratio: 1.75, unit: 'lbs' });
        expect(putRes.statusCode).toBe(200);
        const created = putRes.json();
        expect(created.lift).toBe('Squat');
        expect(created.goalType).toBe('relative');
        expect(created.ratio).toBe(1.75);
        expect(created.unit).toBe('lbs');

        // GET returns the goal
        const getRes = await get(GOAL_URL);
        expect(getRes.statusCode).toBe(200);
        expect(getRes.json()).toEqual(expect.arrayContaining([
          expect.objectContaining({ lift: 'Squat', goalType: 'relative', ratio: 1.75 }),
        ]));

        // DELETE removes the goal
        const delRes = await deleteReq(`${GOAL_URL}/Squat`);
        expect(delRes.statusCode).toBe(204);

        // GET after DELETE returns empty
        const getAfterDel = await get(GOAL_URL);
        const remaining = getAfterDel.json() as { lift: string }[];
        expect(remaining.find((g) => g.lift === 'Squat')).toBeUndefined();
        // …and the stored goal is gone.
        const stored = await (await repositoriesOf(backend.seededUser)).strengthGoal.getGoals(SEED_PROGRAM);
        expect(stored.find((g) => g.lift === 'Squat')).toBeUndefined();
      });

      it('PUT absolute goal stores target', async () => {
        const putRes = await putJson(`${GOAL_URL}/Bench Press`, { goalType: 'absolute', target: 225, unit: 'lbs' });
        expect(putRes.statusCode).toBe(200);
        const created = putRes.json();
        expect(created.goalType).toBe('absolute');
        expect(created.target).toBe(225);
      });

      it('PUT same lift twice — only latest persists (idempotency)', async () => {
        await putJson(`${GOAL_URL}/Deadlift`, { goalType: 'absolute', target: 400, unit: 'lbs' });
        const secondPut = await putJson(`${GOAL_URL}/Deadlift`, { goalType: 'absolute', target: 450, unit: 'lbs' });
        expect(secondPut.statusCode).toBe(200);
        expect(secondPut.json().target).toBe(450);

        const getRes = await get(GOAL_URL);
        const goals = getRes.json() as { lift: string; target: number }[];
        const deadlifts = goals.filter((g) => g.lift === 'Deadlift');
        expect(deadlifts).toHaveLength(1);
        expect(deadlifts[0]?.target).toBe(450);
        // One stored goal, not two.
        const stored = await (await repositoriesOf(backend.seededUser)).strengthGoal.getGoals(SEED_PROGRAM);
        expect(stored.filter((g) => g.lift === 'Deadlift').map((g) => g.target)).toEqual([450]);
      });

      it('DELETE unknown lift returns 404', async () => {
        const res = await deleteReq(`${GOAL_URL}/UnknownLift`);
        expect(res.statusCode).toBe(404);
      });

      it('isolates strength goals between users', async () => {
        const injectRaw = (opts: InjectOptions) => injectPage(app, opts);

        const aliceId = backend.user('user-alice-goals');
        const bobId = backend.user('user-bob-goals');
        const AS_ALICE = { authorization: `Bearer ${aliceId}` };
        const AS_BOB   = { authorization: `Bearer ${bobId}` };

        // Alice writes a strength goal
        const alicePut = await injectRaw({
          method: 'PUT',
          url: `${GOAL_URL}/Bench Press`,
          headers: { 'content-type': 'application/json', ...AS_ALICE },
          payload: JSON.stringify({ goalType: 'absolute', target: 200, unit: 'lbs' }),
        });
        expect(alicePut.statusCode).toBe(200);

        // Bob reads — must not see Alice's goal
        const bobGet = await injectRaw({
          method: 'GET',
          url: GOAL_URL,
          headers: AS_BOB,
        });
        expect(bobGet.statusCode).toBe(200);
        const bobGoals = bobGet.json() as { lift: string }[];
        expect(bobGoals.find((g) => g.lift === 'Bench Press')).toBeUndefined();

        // Stored for Alice only.
        const goalsOf = async (userId: string) => (await repositoriesOf(userId)).strengthGoal.getGoals(SEED_PROGRAM);
        expect((await goalsOf(aliceId)).map((g) => g.lift)).toEqual(['Bench Press']);
        expect(await goalsOf(bobId)).toEqual([]);
      });
    });

    describe('manage lifts overrides', () => {
      const PROGRAM = SEED_PROGRAM;
      // Macrocycle 1, workout 1 is used for override tests. The seed data has records
      // for the dev user so override operations run against a known baseline.
      const OVERRIDE_URL = (macrocycleNum: number, workoutNum: number) =>
        `${API}/programs/${PROGRAM}/macrocycles/${macrocycleNum}/workouts/${workoutNum}/lift-overrides`;

      it('GET /programs/:program/lifts returns the lift catalog', async () => {
        const res = await get(`${API}/programs/${PROGRAM}/lifts`);
        expect(res.statusCode).toBe(200);
        const lifts = res.json() as string[];
        expect(Array.isArray(lifts)).toBe(true);
        expect(lifts).toContain('Squat');
        // Every catalog lift, not only the presets' (#2117).
        expect(lifts).toEqual(expect.arrayContaining(['Thruster', 'Clean and Press', 'Front Squat']));
      });

      it('POST add override returns 201 with the override', async () => {
        const res = await postJson(OVERRIDE_URL(1, 1), { action: 'add', lift: 'Chin-up' });
        expect(res.statusCode).toBe(201);
        expect(res.json()).toMatchObject({ action: 'add', lift: 'Chin-up' });
        const stored = await (await repositoriesOf(backend.seededUser)).workoutLiftOverride.getOverrides(PROGRAM, 1, 1);
        expect(stored).toEqual([expect.objectContaining({ action: 'add', lift: 'Chin-up' })]);
      });

      it('POST remove override and GET workout — lift absent from response', async () => {
        // First confirm Squat is present in workout 1
        const before = await get(`${API}/programs/${PROGRAM}/workouts/1`);
        expect(before.statusCode).toBe(200);
        const liftsBefore = (before.json() as { lifts: { lift: string }[] }).lifts;
        expect(liftsBefore.some((l) => l.lift === 'Squat')).toBe(true);

        // Apply remove override using the current macrocycleNum from dashboard
        const dashRes = await get(`${API}/programs/${PROGRAM}/macrocycles/current`);
        const { macrocycleNum } = dashRes.json() as { macrocycleNum: number };
        await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'remove', lift: 'Squat' });

        // GET workout — Squat should now be absent
        const after = await get(`${API}/programs/${PROGRAM}/workouts/1`);
        expect(after.statusCode).toBe(200);
        const liftsAfter = (after.json() as { lifts: { lift: string }[] }).lifts;
        expect(liftsAfter.some((l) => l.lift === 'Squat')).toBe(false);

        // Delete the override, which removes what was stored.
        const dashRes2 = await get(`${API}/programs/${PROGRAM}/macrocycles/current`);
        const { macrocycleNum: cn } = dashRes2.json() as { macrocycleNum: number };
        expect((await deleteReq(`${OVERRIDE_URL(cn, 1)}/Squat`)).statusCode).toBe(204);
        const stored = await (await repositoriesOf(backend.seededUser)).workoutLiftOverride.getOverrides(PROGRAM, cn, 1);
        expect(stored.some((o) => o.lift === 'Squat')).toBe(false);
      });

      it('POST replace override — old lift absent, new lift present', async () => {
        const dashRes = await get(`${API}/programs/${PROGRAM}/macrocycles/current`);
        const { macrocycleNum } = dashRes.json() as { macrocycleNum: number };
        await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' });

        const res = await get(`${API}/programs/${PROGRAM}/workouts/1`);
        const lifts = (res.json() as { lifts: { lift: string; replaces?: string }[] }).lifts;
        expect(lifts.some((l) => l.lift === 'Squat')).toBe(false);
        // The replacement names the slot it took, so it inherits Squat's
        // prescription (issue #1014).
        expect(lifts.find((l) => l.lift === 'Front Squat')?.replaces).toBe('Squat');

        // Cleanup
        await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat`);
      });

      it('a swap made again after being undone takes effect (issue #1014)', async () => {
        // Squat → Front Squat, back to Squat, then Squat → Front Squat again. The
        // third save rewrites the Squat override; had it kept its first position
        // it would apply before the undo and the workout would stay on Squat.
        const dashRes = await get(`${API}/programs/${PROGRAM}/macrocycles/current`);
        const { macrocycleNum } = dashRes.json() as { macrocycleNum: number };
        try {
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' });
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Front Squat', replacedBy: 'Squat' });
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' });

          const res = await get(`${API}/programs/${PROGRAM}/workouts/1`);
          const lifts = (res.json() as { lifts: { lift: string; replaces?: string }[] }).lifts;
          expect(lifts.find((l) => l.lift === 'Front Squat')?.replaces).toBe('Squat');
          expect(lifts.some((l) => l.lift === 'Squat')).toBe(false);
        } finally {
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat`);
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/${encodeURIComponent('Front Squat')}`);
        }
      });

      it('an add of a planned lift lists it twice and asks; Combine answers it, and a removed lift added back is listed once (#1109)', async () => {
        const dashRes = await get(`${API}/programs/${PROGRAM}/macrocycles/current`);
        const { macrocycleNum } = dashRes.json() as { macrocycleNum: number };
        const workout = async () =>
          (await get(`${API}/programs/${PROGRAM}/workouts/1`)).json() as { lifts: { lift: string }[]; duplicateLifts?: string[] };
        const squats = (w: { lifts: { lift: string }[] }) => w.lifts.filter((l) => l.lift === 'Squat').length;
        try {
          expect(squats(await workout())).toBe(1);
          expect((await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'add', lift: 'Squat' })).statusCode).toBe(201);
          const duplicated = await workout();
          expect(squats(duplicated)).toBe(2);
          expect(duplicated.duplicateLifts).toEqual(['Squat']);

          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'combine', lift: 'Squat' });
          const combined = await workout();
          expect(squats(combined)).toBe(1);
          expect(combined.duplicateLifts).toBeUndefined();

          // The Combine answer is stored at occurrence 0, the add at 1 (#1778).
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat`);
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat?occurrence=1`);
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'remove', lift: 'Squat' });
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'add', lift: 'Squat' });
          const restored = await workout();
          expect(squats(restored)).toBe(1);
          expect(restored.duplicateLifts).toBeUndefined();
        } finally {
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat`);
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat?occurrence=1`);
        }
      });

      it('DELETE clears one occurrence of a lift the workout lists twice, leaving the other (#1778)', async () => {
        const { macrocycleNum } = (await get(`${API}/programs/${PROGRAM}/macrocycles/current`)).json() as { macrocycleNum: number };
        const squats = async () =>
          ((await get(`${API}/programs/${PROGRAM}/workouts/1`)).json() as { lifts: { lift: string; occurrence?: number; replaces?: string }[] }).lifts
            .filter((l) => l.lift === 'Front Squat' || l.lift === 'Box Squat')
            .map((l) => [l.lift, l.occurrence ?? 0, l.replaces]);
        try {
          // Workout 1 lists Squat twice once one is added; each occurrence is then swapped.
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'add', lift: 'Squat' });
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' });
          await postJson(OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Squat', occurrence: 1, replacedBy: 'Box Squat' });
          expect(await squats()).toEqual([['Front Squat', 0, 'Squat'], ['Box Squat', 0, 'Squat']]);

          expect((await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat?occurrence=1`)).statusCode).toBe(204);

          // The second occurrence's add and swap are gone; the first occurrence's swap stays.
          expect(await squats()).toEqual([['Front Squat', 0, 'Squat']]);
        } finally {
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat`);
          await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat?occurrence=1`);
        }
      });

      it('DELETE refuses an occurrence that is not a whole number (#1778)', async () => {
        const { macrocycleNum } = (await get(`${API}/programs/${PROGRAM}/macrocycles/current`)).json() as { macrocycleNum: number };
        expect((await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat?occurrence=-1`)).statusCode).toBe(400);
        expect((await deleteReq(`${OVERRIDE_URL(macrocycleNum, 1)}/Squat?occurrence=x`)).statusCode).toBe(400);
      });

      describe('replacing an added lift (issue #1026)', () => {
        // A user of its own: the set logged below stays out of the other tests' workouts.
        const userId = backend.user('user-replace-added-lift');
        const headers = { authorization: `Bearer ${userId}` };
        const send = (method: 'GET' | 'POST', url: string, body?: unknown) =>
          injectPage(app, {
            method,
            url,
            headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
            ...(body !== undefined && { payload: JSON.stringify(body) }),
          });
        type Lift = {
          lift: string;
          planned: boolean;
          replaces?: string;
          added?: true;
          sets: { reps: number; storedLift?: string }[];
        };
        const workoutLifts = async (workoutNum: number) => {
          const res = await send('GET', `${API}/programs/${PROGRAM}/workouts/${workoutNum}`);
          expect(res.statusCode).toBe(200);
          return (res.json() as { lifts: Lift[] }).lifts;
        };
        let macrocycleNum: number;

        beforeAll(async () => {
          const init = await send('POST', `${API}/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-05-19' });
          expect(init.statusCode).toBe(201);
          ({ macrocycleNum } = (await send('GET', `${API}/programs/${PROGRAM}/macrocycles/current`)).json() as { macrocycleNum: number });
        });

        it('plans the replacement', async () => {
          // The replace used to overwrite Chin-up's add, and then had no lift to
          // swap: neither lift was planned.
          await send('POST', OVERRIDE_URL(macrocycleNum, 1), { action: 'add', lift: 'Chin-up' });
          const replaced = await send('POST', OVERRIDE_URL(macrocycleNum, 1), {
            action: 'replace',
            lift: 'Chin-up',
            replacedBy: 'Pull-up',
          });
          expect(replaced.statusCode).toBe(201);

          const lifts = await workoutLifts(1);
          expect(lifts.some((l) => l.lift === 'Chin-up')).toBe(false);
          // It names the added lift as its slot, which has no prescription, and is added too (#1578).
          expect(lifts.find((l) => l.lift === 'Pull-up')).toEqual({
            lift: 'Pull-up',
            sets: [],
            planned: true,
            replaces: 'Chin-up',
            added: true,
          });
          // A lift the program plans isn't marked added.
          expect(lifts.filter((l) => l.added).map((l) => l.lift)).toEqual(['Pull-up']);
        });

        it('puts the replacement in the added lift’s place, with the sets logged under it', async () => {
          // Chin-up, then Face Pulls, are added; a Chin-up set is logged; then Chin-up is replaced.
          await send('POST', OVERRIDE_URL(macrocycleNum, 2), { action: 'add', lift: 'Chin-up' });
          await send('POST', OVERRIDE_URL(macrocycleNum, 2), { action: 'add', lift: 'Face Pulls' });
          const logged = await send('POST', `${API}/programs/${PROGRAM}/lift-records`, {
            macrocycleNum,
            workoutNum: 2,
            date: '2026-05-21',
            lift: 'Chin-up',
            setNum: 1,
            weight: 0,
            reps: 8,
            notes: '',
          });
          expect(logged.statusCode).toBe(201);
          await send('POST', OVERRIDE_URL(macrocycleNum, 2), { action: 'replace', lift: 'Chin-up', replacedBy: 'Pull-up' });

          const lifts = await workoutLifts(2);
          const names = lifts.map((l) => l.lift);
          expect(names).not.toContain('Chin-up');
          // Ahead of the lift added after Chin-up, not behind it as an unplanned lift.
          expect(names.slice(-2)).toEqual(['Pull-up', 'Face Pulls']);
          // An added lift is marked as one (#1578).
          expect(lifts.find((l) => l.lift === 'Face Pulls')?.added).toBe(true);
          expect(lifts.find((l) => l.lift === 'Pull-up')?.sets.map((s) => s.reps)).toEqual([8]);
          // The set logged before the swap is still Chin-up's, and says so (#1608).
          expect(lifts.find((l) => l.lift === 'Pull-up')?.sets[0]?.storedLift).toBe('Chin-up');
        });

        it('keeps the add stored beside the replace, and a remove supersedes the add', async () => {
          // Replace is its own kind, so it no longer overwrites the add; add and remove are one kind.
          const chinUps = async () =>
            (await (await repositoriesOf(userId)).workoutLiftOverride.getOverrides(PROGRAM, macrocycleNum, 3))
              .filter((o) => o.lift === 'Chin-up')
              .map((o) => o.action)
              // Which kinds are stored, not their order: Postgres orders by createdAt, which two
              // writes in one millisecond share.
              .sort();
          await send('POST', OVERRIDE_URL(macrocycleNum, 3), { action: 'add', lift: 'Chin-up' });
          await send('POST', OVERRIDE_URL(macrocycleNum, 3), { action: 'replace', lift: 'Chin-up', replacedBy: 'Pull-up' });
          expect(await chinUps()).toEqual(['add', 'replace']);

          // Once swapped, Chin-up isn't listed, so a remove of it is refused (#1777) and the rows stay.
          expect((await send('POST', OVERRIDE_URL(macrocycleNum, 3), { action: 'remove', lift: 'Chin-up' })).statusCode).toBe(409);
          expect(await chinUps()).toEqual(['add', 'replace']);

          // Unswapped and with nothing logged, the remove deletes the add and stores nothing, so its
          // number is free again (#1788). With logged sets it supersedes the add (controller spec).
          await send('POST', OVERRIDE_URL(macrocycleNum, 4), { action: 'add', lift: 'Chin-up' });
          expect((await send('POST', OVERRIDE_URL(macrocycleNum, 4), { action: 'remove', lift: 'Chin-up' })).statusCode).toBe(201);
          const atFour = (await (await repositoriesOf(userId)).workoutLiftOverride.getOverrides(PROGRAM, macrocycleNum, 4))
            .filter((o) => o.lift === 'Chin-up')
            .map((o) => o.action);
          expect(atFour).toEqual([]);
        });
      });

      describe('a replace or remove of an occurrence the workout no longer lists (#1777)', () => {
        // A user of its own: the set logged below stays out of the other tests' workouts.
        const userId = backend.user('user-unlisted-occurrence');
        const send = sendAs(userId);
        const lifts = async () =>
          ((await send('GET', `${API}/programs/${PROGRAM}/workouts/1`)).json() as { lifts: { lift: string; occurrence?: number }[] }).lifts
            .map((l) => [l.lift, l.occurrence ?? 0]);
        let macrocycleNum: number;

        beforeAll(async () => {
          expect((await send('POST', `${API}/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-05-19' })).statusCode).toBe(201);
          ({ macrocycleNum } = (await send('GET', `${API}/programs/${PROGRAM}/macrocycles/current`)).json() as { macrocycleNum: number });
        });

        it('refuses one with no logged sets with 409 and a kebab-case code, storing nothing', async () => {
          const before = await lifts();
          const res = await send('POST', OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Squat', occurrence: 5, replacedBy: 'Front Squat' });

          expect(res.statusCode).toBe(409);
          expect(res.json()).toMatchObject({ statusCode: 409, code: 'lift-occurrence-not-listed' });
          expect(await lifts()).toEqual(before);
          expect(await (await repositoriesOf(userId)).workoutLiftOverride.getOverrides(PROGRAM, macrocycleNum, 1)).toEqual([]);
        });

        it('still accepts a replace of an unplanned lift that has logged sets (an ad hoc lift)', async () => {
          const logged = await send('POST', `${API}/programs/${PROGRAM}/lift-records`, {
            macrocycleNum,
            workoutNum: 1,
            date: '2026-05-19',
            lift: 'Dips',
            setNum: 1,
            weight: 0,
            reps: 10,
            notes: '',
          });
          expect(logged.statusCode).toBe(201);

          const res = await send('POST', OVERRIDE_URL(macrocycleNum, 1), { action: 'replace', lift: 'Dips', replacedBy: 'Pull-up' });

          expect(res.statusCode).toBe(201);
        });
      });

      it('DELETE override is idempotent — returns 204 even when override absent', async () => {
        const dashRes = await get(`${API}/programs/${PROGRAM}/macrocycles/current`);
        const { macrocycleNum } = dashRes.json() as { macrocycleNum: number };
        const res = await deleteReq(`${OVERRIDE_URL(macrocycleNum, 99)}/NonExistentLift`);
        expect(res.statusCode).toBe(204);
      });

      it('POST replace without replacedBy returns 400', async () => {
        const res = await postJson(OVERRIDE_URL(1, 1), { action: 'replace', lift: 'Squat' });
        expect(res.statusCode).toBe(400);
      });

      it('isolates lift overrides between users', async () => {
        // Two fresh users, both on macrocycle 1, so Bob's request reads the same program,
        // macrocycle and workout Alice wrote; only the user scoping keeps her override out.
        const aliceId = backend.user('user-alice-lifts');
        const bobId = backend.user('user-bob-lifts');
        const sendAlice = sendAs(aliceId);
        const sendBob = sendAs(bobId);
        for (const send of [sendAlice, sendBob]) {
          expect((await send('POST', `${API}/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-05-19' })).statusCode).toBe(201);
        }
        expect((await sendAlice('POST', OVERRIDE_URL(1, 1), { action: 'add', lift: 'Cable Curls' })).statusCode).toBe(201);

        const liftsOf = async (send: typeof sendAlice) => {
          const res = await send('GET', `${API}/programs/${PROGRAM}/workouts/1`);
          expect(res.statusCode).toBe(200);
          return (res.json() as { lifts: { lift: string }[] }).lifts.map((l) => l.lift);
        };
        expect(await liftsOf(sendAlice)).toContain('Cable Curls');
        expect(await liftsOf(sendBob)).not.toContain('Cable Curls');

        // Stored for Alice only.
        const curlsOf = async (userId: string) =>
          (await (await repositoriesOf(userId)).workoutLiftOverride.getOverrides(PROGRAM, 1, 1)).some(
            (o) => o.lift === 'Cable Curls',
          );
        expect(await curlsOf(aliceId)).toBe(true);
        expect(await curlsOf(bobId)).toBe(false);
      });
    });

    describe('lift metadata', () => {
      const BOB_ID = backend.user('user-b-token');
      const AS_BOB = { authorization: `Bearer ${BOB_ID}` };

      it('GET /lifts/:lift/metadata requires auth', async () => {
        const res = await app
          .getHttpAdapter()
          .getInstance()
          .inject({ method: 'GET', url: `${API}/lifts/Squat/metadata` });
        expect(res.statusCode).toBe(401);
      });

      it('GET /lifts/:lift/metadata returns defaults when no record exists', async () => {
        const res = await get(`${API}/lifts/Squat/metadata`);
        expect(res.statusCode).toBe(200);
        const body = res.json() as { lift: string; muscleGroups: string[]; substitutions: string[]; foundational: boolean };
        expect(body.lift).toBe('Squat');
        expect(body.muscleGroups).toEqual([]);
        expect(body.substitutions).toEqual([]);
        expect(body.foundational).toBe(false);
      });

      it('PATCH /lifts/:lift/metadata persists values and GET returns them', async () => {
        const patchRes = await patchJson(`${API}/lifts/Squat/metadata`, {
          muscleGroups: ['Quads', 'Glutes'],
          substitutions: ['Leg Press'],
          foundational: true,
        });
        expect(patchRes.statusCode).toBe(200);
        const patched = patchRes.json() as { muscleGroups: string[]; substitutions: string[]; foundational: boolean };
        expect(patched.muscleGroups).toEqual(['Quads', 'Glutes']);
        expect(patched.substitutions).toEqual(['Leg Press']);
        expect(patched.foundational).toBe(true);

        const getRes = await get(`${API}/lifts/Squat/metadata`);
        expect(getRes.statusCode).toBe(200);
        const fetched = getRes.json() as typeof patched;
        expect(fetched.muscleGroups).toEqual(['Quads', 'Glutes']);
        expect(fetched.substitutions).toEqual(['Leg Press']);
        expect(fetched.foundational).toBe(true);
        const stored = await (await repositoriesOf(backend.seededUser)).liftMetadata.getMetadata('Squat');
        expect(stored).toMatchObject({ muscleGroups: ['Quads', 'Glutes'], foundational: true });
      });

      it('PATCH /lifts/:lift/metadata is partial — unpatched fields retain prior values', async () => {
        await patchJson(`${API}/lifts/Deadlift/metadata`, {
          muscleGroups: ['Hamstrings', 'Glutes'],
          substitutions: ['Romanian Deadlift'],
          foundational: true,
        });
        await patchJson(`${API}/lifts/Deadlift/metadata`, { substitutions: ['Trap Bar Deadlift'] });
        const res = await get(`${API}/lifts/Deadlift/metadata`);
        expect(res.statusCode).toBe(200);
        const body = res.json() as { muscleGroups: string[]; substitutions: string[]; foundational: boolean };
        expect(body.muscleGroups).toEqual(['Hamstrings', 'Glutes']);
        expect(body.substitutions).toEqual(['Trap Bar Deadlift']);
        expect(body.foundational).toBe(true);
      });

      it('GET /lifts/metadata lists every stored lift, and only the caller\'s (#1211)', async () => {
        await patchJson(`${API}/lifts/Cable%20Curl/metadata`, { progression: 'double', repsLow: 8, repsHigh: 12 });
        const res = await get(`${API}/lifts/metadata`);
        expect(res.statusCode).toBe(200);
        const body = res.json() as { lift: string; progression: string | null; repsLow: number | null }[];
        expect(body.map((m) => m.lift).sort()).toEqual(['Cable Curl', 'Deadlift', 'Squat']);
        expect(body.find((m) => m.lift === 'Cable Curl')).toMatchObject({ progression: 'double', repsLow: 8 });

        const bob = await app
          .getHttpAdapter()
          .getInstance()
          .inject({ method: 'GET', url: `${API}/lifts/metadata`, headers: AS_BOB });
        expect(bob.statusCode).toBe(200);
        expect(bob.json()).toEqual([]);
      });

      it('GET /lifts/metadata requires auth', async () => {
        const res = await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `${API}/lifts/metadata` });
        expect(res.statusCode).toBe(401);
      });

      // #1017: a user of its own, so these rows stay out of the exact list asserted above.
      describe('muscle overrides (#1017)', () => {
        const AS_CAROL = { authorization: `Bearer ${backend.user('user-1017-muscles')}` };
        const asCarol = (method: 'GET' | 'PATCH', url: string, body?: unknown) =>
          injectPage(app, {
            method,
            url,
            headers: body === undefined ? AS_CAROL : { 'content-type': 'application/json', ...AS_CAROL },
            ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
          });
        type Row = { lift: string; muscleGroups: string[]; secondaryMuscleGroups: string[]; substitutions: string[]; foundational: boolean };
        const list = async () => (await asCarol('GET', `${API}/lifts/metadata`)).json() as Row[];

        it('reads secondaryMuscleGroups as empty for a lift with no row', async () => {
          const res = await asCarol('GET', `${API}/lifts/Squat/metadata`);
          expect(res.statusCode).toBe(200);
          expect(res.json()).toMatchObject({ muscleGroups: [], secondaryMuscleGroups: [] });
        });

        it('round-trips secondaryMuscleGroups, and a patch without it keeps it', async () => {
          const patched = await asCarol('PATCH', `${API}/lifts/Squat/metadata`, {
            muscleGroups: ['Quads'],
            secondaryMuscleGroups: ['Glutes', 'Adductors'],
          });
          expect(patched.statusCode).toBe(200);
          expect(patched.json()).toMatchObject({ muscleGroups: ['Quads'], secondaryMuscleGroups: ['Glutes', 'Adductors'] });

          await asCarol('PATCH', `${API}/lifts/Squat/metadata`, { foundational: true });
          expect((await asCarol('GET', `${API}/lifts/Squat/metadata`)).json()).toMatchObject({
            secondaryMuscleGroups: ['Glutes', 'Adductors'],
            foundational: true,
          });
          expect((await list()).find((row) => row.lift === 'Squat')?.secondaryMuscleGroups).toEqual(['Glutes', 'Adductors']);
          const stored = await (await repositoriesOf(backend.user('user-1017-muscles'))).liftMetadata.getMetadata('Squat');
          expect(stored?.secondaryMuscleGroups).toEqual(['Glutes', 'Adductors']);
        });

        it('validates secondaryMuscleGroups like muscleGroups', async () => {
          const res = await asCarol('PATCH', `${API}/lifts/Squat/metadata`, { secondaryMuscleGroups: 'Glutes' });
          expect(res.statusCode).toBe(400);
          const tooMany = await asCarol('PATCH', `${API}/lifts/Squat/metadata`, {
            secondaryMuscleGroups: Array.from({ length: 21 }, (_, i) => `Muscle ${i}`),
          });
          expect(tooMany.statusCode).toBe(400);
        });

        // An explicit null passed @IsOptional() and reached Prisma's non-nullable columns as a 500.
        it.each(['muscleGroups', 'secondaryMuscleGroups', 'substitutions', 'foundational'])(
          'rejects a null %s with 400',
          async (field) => {
            const res = await asCarol('PATCH', `${API}/lifts/Squat/metadata`, { [field]: null });
            expect(res.statusCode).toBe(400);
          },
        );

        it('stores a multi-word lift under its real name', async () => {
          const res = await asCarol('PATCH', `${API}/lifts/Romanian%20Deadlift/metadata`, { muscleGroups: ['Hamstrings'] });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toMatchObject({ lift: 'Romanian Deadlift' });
          expect((await list()).map((row) => row.lift)).toContain('Romanian Deadlift');
        });

        it('retires a legacy URL-encoded row, carrying its values, when the real name is saved', async () => {
          // Before #1017 the lift editor stored "Bench%20Press"; sending it encoded once more
          // reproduces such a row.
          await asCarol('PATCH', `${API}/lifts/Bench%2520Press/metadata`, {
            muscleGroups: ['Chest'],
            substitutions: ['Dip'],
            foundational: true,
          });
          expect((await list()).map((row) => row.lift)).toContain('Bench%20Press');

          const res = await asCarol('PATCH', `${API}/lifts/Bench%20Press/metadata`, { secondaryMuscleGroups: ['Triceps'] });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toMatchObject({
            lift: 'Bench Press',
            muscleGroups: ['Chest'],
            secondaryMuscleGroups: ['Triceps'],
            substitutions: ['Dip'],
            foundational: true,
          });
          const lifts = (await list()).map((row) => row.lift);
          expect(lifts).toContain('Bench Press');
          expect(lifts).not.toContain('Bench%20Press');
        });

        it('deletes a legacy row without copying it when the real name already has one', async () => {
          await asCarol('PATCH', `${API}/lifts/Cable%20Row/metadata`, { muscleGroups: ['Upper Back'] });
          await asCarol('PATCH', `${API}/lifts/Cable%2520Row/metadata`, { muscleGroups: ['Lats'], foundational: true });
          expect((await list()).map((row) => row.lift)).toEqual(expect.arrayContaining(['Cable Row', 'Cable%20Row']));

          const res = await asCarol('PATCH', `${API}/lifts/Cable%20Row/metadata`, { substitutions: [] });
          expect(res.json()).toMatchObject({ lift: 'Cable Row', muscleGroups: ['Upper Back'], foundational: false });
          expect((await list()).map((row) => row.lift)).not.toContain('Cable%20Row');
        });

        // Only the exact name the old editor saved is legacy. "Caf%c3%a9" decodes to "Café" but
        // isn't encodeURIComponent's output ("Caf%C3%A9"), so it is somebody's real row.
        it('leaves a row whose name only looks encoded', async () => {
          await asCarol('PATCH', `${API}/lifts/Caf%25c3%25a9/metadata`, { muscleGroups: ['Core'] });
          expect((await list()).map((row) => row.lift)).toContain('Caf%c3%a9');

          const res = await asCarol('PATCH', `${API}/lifts/Caf%C3%A9/metadata`, { foundational: true });
          expect(res.json()).toMatchObject({ lift: 'Café', muscleGroups: [], foundational: true });
          expect((await list()).map((row) => row.lift)).toEqual(expect.arrayContaining(['Café', 'Caf%c3%a9']));
        });

        it("keeps one user's rows out of another's list", async () => {
          await asCarol('PATCH', `${API}/lifts/Hip%20Thrust/metadata`, { muscleGroups: ['Glutes'] });
          expect((await list()).map((row) => row.lift)).toContain('Hip Thrust');

          const bob = await app
            .getHttpAdapter()
            .getInstance()
            .inject({ method: 'GET', url: `${API}/lifts/metadata`, headers: AS_BOB });
          expect(bob.statusCode).toBe(200);
          expect((bob.json() as Row[]).map((row) => row.lift)).not.toContain('Hip Thrust');
        });
      });

      it('user isolation: User B gets empty defaults when User A has metadata', async () => {
        const res = await app
          .getHttpAdapter()
          .getInstance()
          .inject({ method: 'GET', url: `${API}/lifts/Squat/metadata`, headers: AS_BOB });
        expect(res.statusCode).toBe(200);
        const body = res.json() as { muscleGroups: string[]; substitutions: string[]; foundational: boolean };
        expect(body.muscleGroups).toEqual([]);
        expect(body.substitutions).toEqual([]);
        expect(body.foundational).toBe(false);
        // User A's Squat row is stored; User B has none.
        expect(await (await repositoriesOf(backend.seededUser)).liftMetadata.getMetadata('Squat')).not.toBeNull();
        expect(await (await repositoriesOf(BOB_ID)).liftMetadata.getMetadata('Squat')).toBeNull();
      });
    });

    // ---------------------------------------------------------------------------
    // Schedule mode: verify distributeWorkouts() integrates with macrocycle lifecycle
    // Uses a fresh user ID to avoid interfering with the seeded user's state.
    // ---------------------------------------------------------------------------

    describe('schedule mode', () => {
      const SCHEDULE_USER_TOKEN = backend.user('schedule-e2e-user');
      const AS_SCHEDULE_USER = { authorization: `Bearer ${SCHEDULE_USER_TOKEN}` };

      const scheduleGet = (url: string) =>
        injectPage(app, { method: 'GET', url, headers: AS_SCHEDULE_USER });

      const schedulePost = (url: string, body?: unknown) =>
        injectPage(app, {
          method: 'POST',
          url,
          headers: body
            ? { 'content-type': 'application/json', ...AS_SCHEDULE_USER }
            : AS_SCHEDULE_USER,
          ...(body ? { payload: JSON.stringify(body) } : {}),
        });

      async function setScheduleForUser(
        userId: string,
        schedule: UserWorkoutSchedule = { type: 'fixed', days: [0, 2, 4] }, // Mon, Wed, Fri
      ): Promise<void> {
        await (await repositoriesOf(userId)).userSettings.upsertSettings({ workoutSchedule: schedule });
      }

      it('GET macrocycle dashboard returns weeks:[] when no schedule is set', async () => {
        await schedulePost(`${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-05-19' });
        const res = await scheduleGet(`${API}/programs/${SEED_PROGRAM}/macrocycles/current`);
        expect(res.statusCode).toBe(200);
        expect(res.json().weeks).toEqual([]);
      });

      it('GET macrocycle dashboard returns populated weeks when schedule is set before macrocycle init', async () => {
        const userId = backend.user('schedule-e2e-with-schedule');
        const token = `Bearer ${userId}`;
        await setScheduleForUser(userId);

        const initRes = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({ macrocycleDate: '2026-05-19' }),
        });
        expect(initRes.statusCode).toBe(201);

        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        expect(dashRes.statusCode).toBe(200);
        const body = dashRes.json();
        expect(Array.isArray(body.weeks)).toBe(true);
        expect(body.weeks.length).toBeGreaterThan(0);
        // Mon-Wed-Fri schedule: week 1 should have dates on Mon/Wed/Fri
        const week1 = body.weeks[0];
        expect(week1.week).toBe(1);
        expect(Array.isArray(week1.workouts)).toBe(true);
        expect(week1.workouts.length).toBeGreaterThan(0);
        expect(week1.completed).toBe(false);
        // Each workout entry should have workoutNum and a valid ISO date string
        for (const ws of week1.workouts) {
          expect(typeof ws.workoutNum).toBe('number');
          expect(ws.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
      });

      it('GET workout returns scheduled date as date when no records exist and schedule is active', async () => {
        const userId = backend.user('schedule-e2e-workout-date');
        const token = `Bearer ${userId}`;
        await setScheduleForUser(userId);

        await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({ macrocycleDate: '2026-05-19' }),
        });

        // Get the scheduled date for workout 1 from the dashboard
        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        const dashBody = dashRes.json();
        const allWorkouts = dashBody.weeks.flatMap((w: { workouts: { workoutNum: number; date: string }[] }) => w.workouts);
        const scheduled = allWorkouts.find((ws: { workoutNum: number }) => ws.workoutNum === 1);
        expect(scheduled).toBeDefined();

        // GET workout 1 — should return the scheduled date as `date`
        const workoutRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/workouts/1`,
          headers: { authorization: token },
        });
        expect(workoutRes.statusCode).toBe(200);
        expect(workoutRes.json().date).toBe(scheduled!.date);
      });

      it.each([
        ['with a schedule', true],
        ['with none', false],
      ])('the dashboard dates a logged workout by its sets, as the workout does, %s (#2464)', async (label, scheduled) => {
        const userId = backend.user(`logged-dates-${scheduled}`);
        const authorization = `Bearer ${userId}`;
        if (scheduled) await setScheduleForUser(userId);
        const send = async (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => {
          const res = await injectPage(app, {
            method,
            url: `${API}/programs/${SEED_PROGRAM}/${path}`,
            headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
            ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
          });
          expect({ label, path, ok: res.statusCode < 300 }).toEqual({ label, path, ok: true });
          return res;
        };
        const loggedDates = async () => (await send('GET', 'macrocycles/current')).json().loggedDates;
        const log = (setNum: number, date: string) =>
          send('POST', 'lift-records', { macrocycleNum: 1, workoutNum: 1, date, lift: 'Squat', setNum, weight: 225, reps: 5 });

        await send('POST', 'macrocycles/initialize', { macrocycleDate: '2026-05-19' });
        expect(await loggedDates()).toEqual({});
        await send('PATCH', 'macrocycles/1/workouts/1/reschedule', { newDate: '2026-05-21' });
        expect(await loggedDates()).toEqual({});

        // Logged over two days, neither the one it was moved to: the first day is the workout's.
        await log(1, '2026-05-23');
        await log(2, '2026-05-22');

        expect(await loggedDates()).toEqual({ 1: '2026-05-22' });
        expect((await send('GET', 'workouts/1')).json().date).toBe('2026-05-22');

        // Moving it again moves its sets, so the dashboard follows.
        await send('PATCH', 'macrocycles/1/workouts/1/reschedule', { newDate: '2026-05-25' });
        expect(await loggedDates()).toEqual({ 1: '2026-05-25' });
      });

      it('POST lift-records without date uses scheduled date', async () => {
        const userId = backend.user('schedule-e2e-lift-record-date');
        const token = `Bearer ${userId}`;
        await setScheduleForUser(userId);

        await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({ macrocycleDate: '2026-05-19' }),
        });

        // Get the scheduled date for workout 1
        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        const allWorkouts = dashRes.json().weeks.flatMap((w: { workouts: { workoutNum: number; date: string }[] }) => w.workouts);
        const scheduledDate = allWorkouts.find((ws: { workoutNum: number }) => ws.workoutNum === 1)!.date;

        // POST lift record without date
        const recordRes = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/lift-records`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({
            program: SEED_PROGRAM,
            macrocycleNum: 1,
            workoutNum: 1,
            lift: 'Squat',
            setNum: 1,
            weight: 135,
            reps: 5,
          }),
        });
        expect(recordRes.statusCode).toBe(201);
        expect(recordRes.json().date).toBe(scheduledDate);
      });

      // SEED_PROGRAM (5-3-1) trains two days a week, at offsets 0 and 3, for 12 weeks:
      // 24 program days. Neither schedule below trains two days every week — the
      // rotation alternates three and two, and Mon/Wed/Fri trains three — so before
      // #1023 both scheduled 36 workouts, numbered through the calendar, and the
      // workout endpoint and the Macrocycle Dashboard disagreed from workout 3 on.
      // Each case has its own user: the stored state lives for the whole suite, and a
      // second macrocycle initialize for the same user would 409.
      it.each<[string, UserWorkoutSchedule, string]>([
        ['a rotating schedule', { type: 'rotating', weeks: [[0, 2, 4], [1, 3]] }, 'schedule-e2e-1023-rotating'],
        ['a Mon/Wed/Fri schedule', { type: 'fixed', days: [0, 2, 4] }, 'schedule-e2e-1023-mon-wed-fri'],
      ])(
        'numbers %s by program day: the workout and the dashboard agree on every workout (issue #1023)',
        async (_label, schedule, name) => {
          const userId = backend.user(name);
          const token = `Bearer ${userId}`;
          const inject = (method: 'GET' | 'POST', url: string, body?: unknown) =>
            injectPage(app, {
              method,
              url,
              headers: body
                ? { 'content-type': 'application/json', authorization: token }
                : { authorization: token },
              ...(body ? { payload: JSON.stringify(body) } : {}),
            });
          await setScheduleForUser(userId, schedule);
          const initRes = await inject('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, {
            macrocycleDate: '2026-05-18',
          });
          expect(initRes.statusCode).toBe(201);

          const dashRes = await inject('GET', `${API}/programs/${SEED_PROGRAM}/macrocycles/current`);
          expect(dashRes.statusCode).toBe(200);
          const listed = (
            dashRes.json().weeks as { week: number; workouts: { workoutNum: number; date: string }[] }[]
          ).flatMap((w) => w.workouts.map((ws) => ({ ...ws, week: w.week })));

          // One scheduled workout per program day, and none past the last one.
          expect(listed.map((ws) => ws.workoutNum)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
          const pastTheEnd = await inject('GET', `${API}/programs/${SEED_PROGRAM}/workouts/25`);
          expect(pastTheEnd.statusCode).toBe(400);

          for (const ws of listed) {
            const res = await inject('GET', `${API}/programs/${SEED_PROGRAM}/workouts/${ws.workoutNum}`);
            expect(res.statusCode).toBe(200);
            const workout = res.json();
            // Workout N is the program's N-th day — the Macrocycle Dashboard card for N.
            const week = Math.ceil(ws.workoutNum / 2);
            const offset = ws.workoutNum % 2 === 1 ? 0 : 3;
            expect({ workoutNum: ws.workoutNum, week: workout.week, offset: workout.offset }).toEqual({
              workoutNum: ws.workoutNum,
              week,
              offset,
            });
            // The dashboard lists it in that same week, on the date the workout shows.
            expect(ws.week).toBe(week);
            expect(workout.date).toBe(ws.date);
            // And it plans that day's lifts, which the web prices from (week, offset).
            expect(workout.lifts.map((l: { lift: string }) => l.lift)).toEqual(
              offset === 0 ? ['Squat', 'Bench Press'] : ['Deadlift', 'Overhead Press'],
            );
          }
        },
      );

      it('GET macrocycle dashboard returns weeks:[] when no schedule is set (schedule user baseline)', async () => {
        // A fresh user with no schedule should still see weeks:[]
        const userId = backend.user('schedule-e2e-no-schedule');
        const token = `Bearer ${userId}`;

        await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({ macrocycleDate: '2026-05-19' }),
        });

        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        expect(dashRes.statusCode).toBe(200);
        expect(dashRes.json().weeks).toEqual([]);
      });

      // Issue #1032: a schedule dated a macrocycle only when it started, so changing or clearing
      // it mid-macrocycle did nothing until the next one.
      describe('re-dating the current macrocycle (issue #1032)', () => {
        const MON_WED_FRI: UserWorkoutSchedule = { type: 'fixed', days: [0, 2, 4] };
        type DashboardWorkout = { workoutNum: number; date: string };

        async function startScheduled(name: string) {
          const userId = backend.user(name);
          const authorization = `Bearer ${userId}`;
          await setScheduleForUser(userId, MON_WED_FRI);
          const send = (method: 'POST' | 'PATCH', url: string, body: unknown = {}) =>
            injectPage(app, {
              method,
              url,
              headers: { 'content-type': 'application/json', authorization },
              payload: JSON.stringify(body),
            });
          const dates = async (): Promise<{ weeks: unknown[]; byNum: Map<number, string> }> => {
            const res = await injectPage(app, {
              method: 'GET',
              url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
              headers: { authorization },
            });
            expect(res.statusCode).toBe(200);
            const { weeks } = res.json() as { weeks: { workouts: DashboardWorkout[] }[] };
            return { weeks, byNum: new Map(weeks.flatMap((w) => w.workouts).map((w) => [w.workoutNum, w.date])) };
          };
          // Monday 2026-05-18: workouts 1–6 fall on May 18, 20, 22, 25, 27 and 29.
          expect((await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-05-18' })).statusCode).toBe(201);
          const bundle = await repositoriesOf(userId);
          return { send, dates, bundle };
        }

        it('re-dates the unlogged workouts from today; logged, skipped and rescheduled ones keep their dates', async () => {
          const { send, dates, bundle } = await startScheduled('redate-e2e-change');
          const before = await dates();
          expect(before.byNum.get(2)).toBe('2026-05-20');
          const dayCount = before.byNum.size;

          // Workout 2 logged before workout 1, which is skipped: done out of order.
          await bundle.liftRecord.appendLiftRecords(SEED_PROGRAM, [
            { program: SEED_PROGRAM, macrocycleNum: 1, workoutNum: 2, date: new Date('2026-05-20T00:00:00Z'), lift: 'Squat', setNum: 1, weight: 200, reps: 5, notes: '' },
          ]);
          expect((await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/1/skip`)).statusCode).toBe(204);
          expect((await send('PATCH', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/4/reschedule`, { newDate: '2026-06-30' })).statusCode).toBe(204);

          // Tue/Thu from Thursday 2026-05-21.
          expect((await send('PATCH', `${API}/users/me/settings`, { workoutSchedule: { type: 'fixed', days: [1, 3] } })).statusCode).toBe(200);
          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/current/redate`, { today: '2026-05-21' });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual({ macrocycleNum: 1, scheduled: true, redated: dayCount - 3, firstDate: '2026-05-21', kept: 2 });

          const after = await dates();
          expect(after.byNum.size).toBe(dayCount);
          expect(after.byNum.get(1)).toBe('2026-05-18');
          expect(after.byNum.get(2)).toBe('2026-05-20');
          expect(after.byNum.get(3)).toBe('2026-05-21');
          expect(after.byNum.get(4)).toBe('2026-06-30');
          expect(after.byNum.get(5)).toBe('2026-05-26');
          expect(after.byNum.get(6)).toBe('2026-05-28');
          expect(after.byNum.get(7)).toBe('2026-06-02');
        });

        it('clearing the schedule takes a macrocycle with nothing logged out of schedule mode', async () => {
          const { send, dates } = await startScheduled('redate-e2e-clear');
          expect((await dates()).weeks.length).toBeGreaterThan(0);

          expect((await send('PATCH', `${API}/users/me/settings`, { workoutSchedule: null })).statusCode).toBe(200);
          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/current/redate`, { today: '2026-05-21' });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual({ macrocycleNum: 1, scheduled: false, redated: 0, firstDate: null, kept: 0 });
          expect((await dates()).weeks).toEqual([]);
        });

        it('clearing the schedule keeps a logged workout dated, and the rest lose their scheduled dates', async () => {
          const { send, dates, bundle } = await startScheduled('redate-e2e-clear-logged');
          await bundle.liftRecord.appendLiftRecords(SEED_PROGRAM, [
            { program: SEED_PROGRAM, macrocycleNum: 1, workoutNum: 3, date: new Date('2026-05-22T00:00:00Z'), lift: 'Squat', setNum: 1, weight: 200, reps: 5, notes: '' },
          ]);
          expect((await send('PATCH', `${API}/users/me/settings`, { workoutSchedule: null })).statusCode).toBe(200);
          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/current/redate`, { today: '2026-05-21' });
          expect(res.json()).toEqual({ macrocycleNum: 1, scheduled: false, redated: 0, firstDate: null, kept: 1 });
          const scheduled = await bundle.macrocycleScheduledWorkout.getScheduledWorkouts(SEED_PROGRAM, 1);
          expect(scheduled.map((s) => s.workoutNum)).toEqual([3]);
          expect((await dates()).byNum.get(3)).toBe('2026-05-22');
        });

        // A 200, not a 404, so the page can tell "nothing to re-date" from a route that failed.
        it('re-dates nothing, with macrocycleNum null, when the program has no current macrocycle', async () => {
          const res = await injectPage(app, {
            method: 'POST',
            url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current/redate`,
            headers: { 'content-type': 'application/json', authorization: `Bearer ${backend.user('redate-e2e-none')}` },
            payload: JSON.stringify({ today: '2026-05-21' }),
          });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toEqual({ macrocycleNum: null, scheduled: false, redated: 0, firstDate: null, kept: 0 });
        });

        // Each would move the start a day or more: an offset datetime, a rolled-over day, or a
        // format that parses to no date at all and silently re-dated from the macrocycle's start.
        it.each([['missing', undefined], ['not a date', 'tomorrow'], ['a datetime', '2026-05-21T23:00:00-05:00'], ['a day that does not exist', '2026-02-30'], ['a week date', '2026-W21'], ['no separators', '20260521']])(
          'rejects a today that is %s',
          async (_label, today) => {
            const { send } = await startScheduled(`redate-e2e-bad-date-${String(today)}`);
            const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/current/redate`, today === undefined ? {} : { today });
            expect(res.statusCode).toBe(400);
          },
        );

        // #2726: the writes a shortening makes, on each backend: the logged sets past the new end
        // move onto its last unlogged day, and the date changes past it go.
        it('shortening moves the workouts logged past the end and clears the dates past it', async () => {
          const { send, bundle } = await startScheduled('length-e2e-move');
          const lastWorkout = (await bundle.macrocycleScheduledWorkout.getScheduledWorkouts(SEED_PROGRAM, 1)).length;
          await bundle.liftRecord.appendLiftRecords(SEED_PROGRAM, [
            { program: SEED_PROGRAM, macrocycleNum: 1, workoutNum: lastWorkout, date: new Date('2026-08-07T00:00:00Z'), lift: 'Squat', setNum: 1, weight: 200, reps: 5, notes: '' },
          ]);
          expect((await send('PATCH', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/${lastWorkout - 1}/reschedule`, { newDate: '2026-08-10' })).statusCode).toBe(204);

          const dry = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/length`, { lengthWeeks: 3, today: '2026-05-21', dryRun: true });
          expect(dry.statusCode).toBe(200);
          const { workouts } = dry.json() as { workouts: number };
          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/length`, { lengthWeeks: 3, today: '2026-05-21', loggedPastEnd: 'move' });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toMatchObject({ applied: true, moved: [{ from: lastWorkout, to: workouts }] });

          const records = await bundle.liftRecord.getLiftRecords(SEED_PROGRAM, 1);
          expect(records.map((r) => r.workoutNum)).toEqual([workouts]);
          expect(await bundle.workoutDateOverride.getOverridesForMacrocycle(SEED_PROGRAM, 1)).toEqual(new Map());
          const rows = await bundle.macrocycleScheduledWorkout.getScheduledWorkouts(SEED_PROGRAM, 1);
          expect(Math.max(...rows.map((r) => r.workoutNum))).toBe(workouts);
        });

        // #2726 review: the moved workout's lift change, focus choice and import key go with it, and
        // a cleared workout's focus choice goes, written through each backend's repositories.
        it('shortening moves a logged workout with its lift change, focus choice and import key', async () => {
          const { send, bundle } = await startScheduled('length-e2e-move-context');
          const from = (await bundle.macrocycleScheduledWorkout.getScheduledWorkouts(SEED_PROGRAM, 1)).length - 1;
          const date = new Date('2026-08-05T00:00:00Z');
          await bundle.liftRecord.appendLiftRecords(SEED_PROGRAM, [
            { program: SEED_PROGRAM, macrocycleNum: 1, workoutNum: from, date, lift: 'Squat', setNum: 1, weight: 200, reps: 5, notes: '' },
          ]);
          await bundle.workoutLiftOverride.upsertOverride(SEED_PROGRAM, 1, from, { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' });
          const choices = { ...emptyFocusDayState(), dismissed: true };
          await bundle.focus.saveDayState(SEED_PROGRAM, 1, from, choices);
          await bundle.focus.saveDayState(SEED_PROGRAM, 1, from + 1, choices); // unlogged, past the end: cleared
          await bundle.importBatch.save({
            id: 'batch-length-move',
            userId: '',
            program: SEED_PROGRAM,
            destination: 'lift-records',
            preImage: buildLiftRecordsPreImage(await bundle.liftRecord.getLiftRecords(SEED_PROGRAM, 1)),
            createdAt: new Date(),
          });

          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/length`, {
            lengthWeeks: 3,
            today: '2026-05-21',
            loggedPastEnd: 'move',
            expectedLoggedPastEnd: [from],
          });
          expect(res.statusCode).toBe(200);
          const { moved } = res.json() as { moved: Array<{ from: number; to: number }> };
          expect(moved).toHaveLength(1);
          const to = moved[0]!.to;

          const overrides = await bundle.workoutLiftOverride.getOverridesForMacrocycle(SEED_PROGRAM, 1);
          expect(overrides.get(to)).toEqual([expect.objectContaining({ lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' })]);
          expect(overrides.get(from) ?? []).toEqual([]);
          expect([...(await bundle.focus.getDayStatesForMacrocycle(SEED_PROGRAM, 1)).keys()]).toEqual([to]);
          const batches = await bundle.importBatch.listWithKeysOn(SEED_PROGRAM, 'lift-records', { on: [1] });
          const key = liftRecordNaturalKey({ macrocycleNum: 1, workoutNum: to, date, lift: 'Squat', setNum: 1 });
          expect(Object.keys(batches.find((b) => b.id === 'batch-length-move')?.preImage ?? {})).toEqual([key]);
        });

        // #2802: the cleared workouts' skips and lift changes go in one write each, through each
        // backend's batched delete; a kept workout's stay.
        it('shortening clears the skips and lift changes of every workout past the new end, and keeps the rest', async () => {
          const { send, bundle } = await startScheduled('length-e2e-clear-batched');
          const last = (await bundle.macrocycleScheduledWorkout.getScheduledWorkouts(SEED_PROGRAM, 1)).length;
          const swap = { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' } as const;
          for (const workoutNum of [1, last - 1, last]) {
            await bundle.workoutSkipOverride.skipWorkout(SEED_PROGRAM, 1, workoutNum);
            await bundle.workoutLiftOverride.upsertOverride(SEED_PROGRAM, 1, workoutNum, swap);
          }

          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/1/length`, { lengthWeeks: 3, today: '2026-05-21' });
          expect(res.statusCode).toBe(200);
          expect(res.json()).toMatchObject({ applied: true, moved: [] });

          expect([...(await bundle.workoutSkipOverride.getSkipsForMacrocycle(SEED_PROGRAM, 1))]).toEqual([1]);
          const overrides = await bundle.workoutLiftOverride.getOverridesForMacrocycle(SEED_PROGRAM, 1);
          expect([...overrides.keys()]).toEqual([1]);
          expect(overrides.get(1)).toEqual([expect.objectContaining(swap)]);
        });
      });
    });

    describe('workout skip override', () => {
      async function setupSkipUser(name: string): Promise<string> {
        const userId = backend.user(name);
        const token = `Bearer ${userId}`;
        // A Mon/Wed/Fri schedule, stored as setScheduleForUser in the schedule mode tests does.
        await (await repositoriesOf(userId)).userSettings.upsertSettings({ workoutSchedule: { type: 'fixed', days: [0, 2, 4] } });
        await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({ macrocycleDate: '2026-05-19' }),
        });
        return token;
      }

      it('POST skip marks workout as skipped:true in dashboard', async () => {
        const token = await setupSkipUser('skip-e2e-skip-marks');

        const skipRes = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/1/skip`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({}),
        });
        expect(skipRes.statusCode).toBe(204);

        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        expect(dashRes.statusCode).toBe(200);
        const allWorkouts = dashRes.json().weeks.flatMap((w: { workouts: { workoutNum: number; skipped: boolean }[] }) => w.workouts);
        const w1 = allWorkouts.find((ws: { workoutNum: number }) => ws.workoutNum === 1);
        expect(w1).toBeDefined();
        expect(w1!.skipped).toBe(true);
      });

      it('DELETE skip clears the skip mark (skipped:false)', async () => {
        const token = await setupSkipUser('skip-e2e-unskip');

        await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/1/skip`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({}),
        });

        const unskipRes = await injectPage(app, {
          method: 'DELETE',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/1/skip`,
          headers: { authorization: token },
        });
        expect(unskipRes.statusCode).toBe(204);

        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        const allWorkouts = dashRes.json().weeks.flatMap((w: { workouts: { workoutNum: number; skipped: boolean }[] }) => w.workouts);
        const w1 = allWorkouts.find((ws: { workoutNum: number }) => ws.workoutNum === 1);
        expect(w1!.skipped).toBe(false);
      });

      it('week is completed when all workouts are either logged or skipped', async () => {
        const token = await setupSkipUser('skip-e2e-completion');

        // Get week 1 workouts
        const dashRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        const week1 = dashRes.json().weeks[0];
        const workoutNums: number[] = week1.workouts.map((ws: { workoutNum: number }) => ws.workoutNum);

        // Log all but the last; skip the last
        for (let i = 0; i < workoutNums.length - 1; i++) {
          await injectPage(app, {
            method: 'POST',
            url: `${API}/programs/${SEED_PROGRAM}/lift-records`,
            headers: { 'content-type': 'application/json', authorization: token },
            payload: JSON.stringify({
              program: SEED_PROGRAM,
              macrocycleNum: 1,
              workoutNum: workoutNums[i],
              lift: 'Squat',
              setNum: 1,
              weight: 135,
              reps: 5,
            }),
          });
        }
        const lastWorkoutNum = workoutNums[workoutNums.length - 1];
        await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/${lastWorkoutNum}/skip`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({}),
        });

        const finalDash = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: token },
        });
        expect(finalDash.json().weeks[0].completed).toBe(true);
      });

      // ---- Bounds / macrocycle / existence validation (#776; mirrors reschedule #775) ----
      // Each uses a fresh setupSkipUser whose active macrocycle is deterministically 1
      // (it initializes a single macrocycle), so macrocycle 2 is reliably non-active. Before
      // #776 the skip controller never loaded the spec or dashboard, so all three
      // of these silently wrote a 204 skip the current-macrocycle read model can't show.

      it('POST skip with unknown program returns 404', async () => {
        const token = await setupSkipUser('skip-e2e-404-post');
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/no-such-program/macrocycles/1/workouts/1/skip`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({}),
        });
        expect(res.statusCode).toBe(404);
      });

      it('POST skip with out-of-range workoutNum returns 400', async () => {
        const token = await setupSkipUser('skip-e2e-oob-post');
        // 9999 is a positive integer (passes the old check) but far past the
        // program's canonical length — a skip there is dead data.
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/9999/skip`,
          headers: { 'content-type': 'application/json', authorization: token },
          payload: JSON.stringify({}),
        });
        expect(res.statusCode).toBe(400);
      });

      it('POST skip with a macrocycleNum the program lacks returns 409 macrocycle-moved', async () => {
        const token = await setupSkipUser('skip-e2e-nac-post');
        // The fresh user's active macrocycle is 1 and there's no macrocycle 2 (ADR-042), so no
        // page has an id for it: a page open on 1 is told where its macrocycle is (#1200). The 400
        // for a stored, non-active macrocycle is covered in workout-skip.controller.spec.ts.
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/2/workouts/1/skip`,
          headers: { 'content-type': 'application/json', authorization: token, ...(await currentPage(token)) },
          payload: JSON.stringify({}),
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: MACROCYCLE_MOVED, macrocycleNum: 1 });
      });

      it('DELETE unskip with unknown program returns 404', async () => {
        const token = await setupSkipUser('skip-e2e-404-delete');
        const res = await injectPage(app, {
          method: 'DELETE',
          url: `${API}/programs/no-such-program/macrocycles/1/workouts/1/skip`,
          headers: { authorization: token },
        });
        expect(res.statusCode).toBe(404);
      });

      it('DELETE unskip with out-of-range workoutNum returns 400', async () => {
        const token = await setupSkipUser('skip-e2e-oob-delete');
        const res = await injectPage(app, {
          method: 'DELETE',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/1/workouts/9999/skip`,
          headers: { authorization: token },
        });
        expect(res.statusCode).toBe(400);
      });

      it('DELETE unskip with a macrocycleNum the program lacks returns 409 macrocycle-moved', async () => {
        const token = await setupSkipUser('skip-e2e-nac-delete');
        const res = await injectPage(app, {
          method: 'DELETE',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/2/workouts/1/skip`,
          headers: { authorization: token, ...(await currentPage(token)) },
        });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: MACROCYCLE_MOVED, macrocycleNum: 1 });
      });
    });

    // ---------------------------------------------------------------------------
    // DELETE macrocycles/current (issue #647) — a program not touched by SEED_PROGRAM's
    // order-sensitive write-operations chain, with fresh per-test user tokens, so
    // this block cannot interfere with (or depend on) state left by earlier blocks.
    // ---------------------------------------------------------------------------

    describe('DELETE /programs/:program/macrocycles/current', () => {
      const FRESH_PROGRAM = 'leangains';
      const injectRaw = () =>
        (opts: InjectOptions) => injectPage(app, opts);

      it('DELETE then re-initialize succeeds (full lifecycle)', async () => {
        const AS_FRESH = { authorization: `Bearer ${backend.user('user-macrocycle-delete-fresh')}` };
        const inject = injectRaw();

        const initRes = await inject({
          method: 'POST',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', ...AS_FRESH },
          payload: '{}',
        });
        expect(initRes.statusCode).toBe(201);

        const delRes = await inject({
          method: 'DELETE',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/current`,
          headers: AS_FRESH,
        });
        expect(delRes.statusCode).toBe(204);

        const getRes = await inject({
          method: 'GET',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/current`,
          headers: AS_FRESH,
        });
        expect(getRes.statusCode).toBe(404);

        // Re-initialize succeeds again — would 409 if the
        // delete had silently failed to remove the dashboard row.
        const reInitRes = await inject({
          method: 'POST',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', ...AS_FRESH },
          payload: '{}',
        });
        expect(reInitRes.statusCode).toBe(201);
      });

      it('DELETE with no existing macrocycle returns 404', async () => {
        const AS_NEW = { authorization: `Bearer ${backend.user('user-macrocycle-delete-none')}` };
        const res = await injectRaw()({
          method: 'DELETE',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/current`,
          headers: AS_NEW,
        });
        expect(res.statusCode).toBe(404);
      });

      it('isolates macrocycle deletion between users', async () => {
        const AS_ALICE = { authorization: `Bearer ${backend.user('user-macrocycle-delete-alice')}` };
        const AS_BOB = { authorization: `Bearer ${backend.user('user-macrocycle-delete-bob')}` };
        const inject = injectRaw();

        await inject({
          method: 'POST',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', ...AS_ALICE },
          payload: '{}',
        });
        await inject({
          method: 'POST',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', ...AS_BOB },
          payload: '{}',
        });

        const delRes = await inject({
          method: 'DELETE',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/current`,
          headers: AS_ALICE,
        });
        expect(delRes.statusCode).toBe(204);

        const aliceGet = await inject({
          method: 'GET',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/current`,
          headers: AS_ALICE,
        });
        expect(aliceGet.statusCode).toBe(404);

        const bobGet = await inject({
          method: 'GET',
          url: `${API}/programs/${FRESH_PROGRAM}/macrocycles/current`,
          headers: AS_BOB,
        });
        expect(bobGet.statusCode).toBe(200);
        expect(bobGet.json().macrocycleNum).toBe(1);
      });

      // Issue #1084: re-initializing always starts again at macrocycle 1, so an override left
      // on any earlier macrocycle number came back on the new one. Deleted here from
      // macrocycle 2, so an override on macrocycle 1 proves every number is cleared.
      it('DELETE then re-initialize brings back no workout overrides (issue #1084)', async () => {
        const userId = backend.user('user-macrocycle-delete-overrides');
        const AS_USER = { authorization: `Bearer ${userId}`, 'content-type': 'application/json' };
        const inject = injectRaw();
        const send = (method: 'POST' | 'PATCH', url: string, body: unknown = {}) =>
          inject({ method, url, headers: AS_USER, payload: JSON.stringify(body) });
        const base = `${API}/programs/${FRESH_PROGRAM}/macrocycles`;
        const bundle = await repositoriesOf(userId);

        expect((await send('POST', `${base}/initialize`)).statusCode).toBe(201);
        await bundle.focus.saveDayState(FRESH_PROGRAM, 1, 1, {
          modes: {},
          picks: {},
          trims: {},
          placement: 'after',
          order: null,
          dismissed: true,
        });
        expect((await send('PATCH', `${base}/1/workouts/1/reschedule`, { newDate: '2026-09-01' })).statusCode).toBe(204);
        expect((await send('POST', `${base}/1/workouts/2/skip`)).statusCode).toBe(204);
        expect((await send('POST', `${base}/1/workouts/1/lift-overrides`, { action: 'add', lift: 'Dips' })).statusCode).toBe(201);
        expect((await send('POST', base)).statusCode).toBe(201);
        expect((await send('PATCH', `${base}/2/workouts/1/reschedule`, { newDate: '2026-10-01' })).statusCode).toBe(204);

        expect((await inject({ method: 'DELETE', url: `${base}/current`, headers: AS_USER })).statusCode).toBe(204);
        expect((await send('POST', `${base}/initialize`)).statusCode).toBe(201);

        expect(await bundle.focus.getDayState(FRESH_PROGRAM, 1, 1)).toBeNull();
        for (const macrocycleNum of [1, 2]) {
          expect((await bundle.workoutDateOverride.getOverridesForMacrocycle(FRESH_PROGRAM, macrocycleNum)).size).toBe(0);
          expect((await bundle.workoutSkipOverride.getSkipsForMacrocycle(FRESH_PROGRAM, macrocycleNum)).size).toBe(0);
          expect(await bundle.workoutLiftOverride.getOverrides(FRESH_PROGRAM, macrocycleNum, 1)).toEqual([]);
        }
      });
    });

    // Regression coverage for the production onboarding escape (#665 / #687).
    // Onboarding's "Start My Program" called POST /programs/:program/switch. The api-client sent
    // `Content-Type: application/json` with an EMPTY body; the real Fastify API rejects that with
    // FST_ERR_CTP_EMPTY_JSON_BODY → 400 (fixed client-side in #667 by sending `{}`). The Playwright
    // mock (apps/web/e2e/mock-api.mjs) had swallowed the empty body to a 200, so the broken request
    // passed every mock-backed test while failing in production. This suite is the always-on
    // (no-Docker) layer; locking the server's 400 here means a future client or mock regression is
    // caught without a database. Fastify rejects the body before the handler runs, so these assert
    // the contract without touching Prisma. The happy path is covered below (#1029) and by the
    // DB-backed suite (programs.db.e2e.spec.ts). See #704.
    describe('POST /programs/:program/switch — malformed/empty JSON body (regression for #665)', () => {
      const AS_SWITCH = { authorization: `Bearer ${backend.user('switch-regression-user')}` };

      it('rejects an empty application/json body with 400 (not a swallowed 200)', async () => {
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/switch`,
          headers: { 'content-type': 'application/json', ...AS_SWITCH },
          // No payload → an empty body under a JSON content-type: the exact shape #665 sent.
        });
        expect(res.statusCode).toBe(400);
      });

      it('rejects a malformed JSON body with 400', async () => {
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/switch`,
          headers: { 'content-type': 'application/json', ...AS_SWITCH },
          payload: '{not valid json',
        });
        expect(res.statusCode).toBe(400);
      });
    });

    // Regression coverage for #1029: the happy path used to construct UserSettingsRepository
    // directly from PrismaService.clientForRequest(), which is null without a database
    // (see jest.env.setup.js) — a 500 on every built-in-program switch on the in-memory
    // backend. Fixed by routing the settings write through the same RepositoryBundle the
    // other factory-backed controllers use, so it resolves to whichever backend is wired.
    // Order-sensitive: the second test switches the same user again.
    describe('POST /programs/:program/switch — built-in program (regression for #1029)', () => {
      const userId = backend.user('switch-inmemory-user');
      const token = userId;

      it('switches the active program and initializes the first macrocycle', async () => {
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/switch`,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          payload: JSON.stringify({}),
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ activeProgram: SEED_PROGRAM, macrocycleNum: 1 });

        // A 200 with these exact values is also what a throwaway repository (one never read
        // by GET) would return — activeProgram just echoes the path param and macrocycleNum is the
        // handler's own default. Confirm the write actually landed in the bundle GET reads
        // from, which is the part #1029 broke (the settings write 500'd before it could).
        const settings = await injectPage(app, {
          method: 'GET',
          url: `${API}/users/me/settings`,
          headers: { authorization: `Bearer ${token}` },
        });
        expect(settings.statusCode).toBe(200);
        expect(settings.json().activeProgram).toBe(SEED_PROGRAM);

        const macrocycle = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/current`,
          headers: { authorization: `Bearer ${token}` },
        });
        expect(macrocycle.statusCode).toBe(200);
        expect(macrocycle.json().macrocycleNum).toBe(1);

        // And it is stored, read back outside the request.
        const stored = await repositoriesOf(userId);
        expect((await stored.userSettings.getSettings()).activeProgram).toBe(SEED_PROGRAM);
        expect((await stored.macrocycleDashboard.getMacrocycleDashboard(SEED_PROGRAM)).macrocycleNum).toBe(1);
      });

      it('returns the existing macrocycleNum when the program already has a macrocycle', async () => {
        // The test above started one: switching again must not initialize another.
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/switch`,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          payload: JSON.stringify({}),
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ activeProgram: SEED_PROGRAM, macrocycleNum: 1 });
      });
    });

    // ---------------------------------------------------------------------------
    // POST/PATCH /lift-records — request-body validation (issue #893). Both routes
    // declared their @Body() as a plain TypeScript interface, which is erased at
    // compile time — Nest's ValidationPipe had no metatype to validate against and
    // silently let any JSON object reach the handler unchecked. CreateLiftRecordDto /
    // UpdateLiftRecordDto (both in ./create-lift-record.dto / ./update-lift-record.dto)
    // close that gap. Fresh per-test user token against SEED_PROGRAM with an explicit
    // `date` on every write, so — like the DELETE-macrocycles and switch-regression blocks
    // above — this block cannot interfere with (or depend on) state left by the
    // order-sensitive blocks earlier in this file.
    // ---------------------------------------------------------------------------
    describe('POST/PATCH /lift-records — request-body validation (regression for #893)', () => {
      const AS_VALIDATION = { authorization: `Bearer ${backend.user('lift-record-validation-user')}` };
      const LIFT_RECORDS_URL = `${API}/programs/${SEED_PROGRAM}/lift-records`;

      // Macrocycle 1 has to exist to take sets (ADR-042).
      beforeAll(async () => {
        const res = await injectPage(app, {
          method: 'POST',
          url: `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`,
          headers: { 'content-type': 'application/json', ...AS_VALIDATION },
          payload: '{}',
        });
        expect(res.statusCode).toBe(201);
      });

      const validBody = (overrides: Record<string, unknown> = {}) => ({
        program: SEED_PROGRAM,
        macrocycleNum: 1,
        workoutNum: 1,
        date: '2026-05-01',
        lift: 'Bench Press',
        setNum: 1,
        weight: 180,
        reps: 5,
        notes: '',
        ...overrides,
      });

      const postValidation = (body: unknown) =>
        injectPage(app, {
          method: 'POST',
          url: LIFT_RECORDS_URL,
          headers: { 'content-type': 'application/json', ...AS_VALIDATION },
          payload: JSON.stringify(body),
        });

      const patchValidation = (id: string, body: unknown) =>
        injectPage(app, {
          method: 'PATCH',
          url: `${LIFT_RECORDS_URL}/${id}`,
          headers: { 'content-type': 'application/json', ...AS_VALIDATION },
          payload: JSON.stringify(body),
        });

      it('rejects a non-date-string date with 400 (previously reached the handler unchecked)', async () => {
        const res = await postValidation(validBody({ date: 'not-a-date' }));
        expect(res.statusCode).toBe(400);
      });

      it('rejects a non-numeric weight with 400', async () => {
        const res = await postValidation(validBody({ weight: 'heavy' }));
        expect(res.statusCode).toBe(400);
      });

      it('rejects a non-integer reps with 400', async () => {
        const res = await postValidation(validBody({ reps: 'five' }));
        expect(res.statusCode).toBe(400);
      });

      it('rejects a setNum below 1 with 400', async () => {
        const res = await postValidation(validBody({ setNum: 0 }));
        expect(res.statusCode).toBe(400);
      });

      // The bounds are the ones the complex card places its sets within (`complexSetKey`, #1496).
      it.each([
        ['occurrence', { occurrence: MAX_SET_OCCURRENCE + 1 }],
        ['setNum', { setNum: MAX_SET_NUM + 1 }],
        ['complexRound', { complex: 'Bear', complexRound: MAX_SET_NUM + 1 }],
      ])('rejects a %s past the bound complexSetKey uses with 400', async (_field, overrides) => {
        const res = await postValidation(validBody(overrides));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 2: an ISO 8601 week-date string passes
      // non-strict (and even strict) isISO8601, but `new Date(...)` can't parse it —
      // without the @Matches decorator this reached the persistence layer as an
      // Invalid Date and 500'd. Proves the fix end-to-end over HTTP, not just at the
      // class-validator level.
      it('rejects an ISO 8601 week-date with 400, not a 500 from Invalid Date downstream', async () => {
        const res = await postValidation(validBody({ date: '2026-W05' }));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 2: a shape-valid but nonexistent calendar
      // date (Feb 30) — without the @IsDateString strict option this silently rolled
      // over to a different day rather than being rejected.
      it('rejects a nonexistent calendar date with 400, not a silent day rollover', async () => {
        const res = await postValidation(validBody({ date: '2026-02-30' }));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 2: an empty lift would create a record
      // whose id parser rejects the empty lift segment, permanently unreachable by a
      // later PATCH — verified against real Postgres in create-lift-record.dto.spec.ts.
      it('rejects an empty lift with 400', async () => {
        const res = await postValidation(validBody({ lift: '' }));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 2: reps is a Postgres Int (32-bit) column —
      // verified this 500s against real Postgres before the @Max ceiling was added.
      it('rejects reps above the int32-safe ceiling with 400', async () => {
        const res = await postValidation(validBody({ reps: 3_000_000_000 }));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 2: this harness's ValidationPipe previously
      // omitted forbidNonWhitelisted, so it could not prove this behavior over HTTP —
      // only the DTO-level unit specs (calling class-validator's validate() directly)
      // exercised it. The harness now gets its pipe from configureApp, the same
      // setup main.ts uses (#1657), which closes that wiring gap.
      it('rejects an unrecognized extra field with 400 (forbidNonWhitelisted, matches production)', async () => {
        const res = await postValidation(validBody({ hacked: true }));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 3: date was previously accepted with an
      // optional time/offset component; the controller's toUTCMidnight(new
      // Date(body.date)) reads UTC components, so an offset-bearing value silently
      // shifted to a different calendar day. date is now bare YYYY-MM-DD only.
      it('rejects a date-time with 400 (bare YYYY-MM-DD only, avoids a timezone-dependent day-shift)', async () => {
        const res = await postValidation(validBody({ date: '2026-05-01T10:30:00Z' }));
        expect(res.statusCode).toBe(400);
      });

      // Regression for #893's review round 3: body.program is unused by the write
      // itself (the route :program param is authoritative) but is now a declared,
      // validated part of the accepted contract — silently discarding a *conflicting*
      // value would let a client bug write real data into the wrong program with a
      // 201 giving no indication anything was wrong.
      it('rejects a body.program that conflicts with the route :program param, with 400', async () => {
        const res = await postValidation(validBody({ program: 'some-other-program' }));
        expect(res.statusCode).toBe(400);
      });

      it('accepts a well-formed body with 201 (valid-input pass-through)', async () => {
        const res = await postValidation(validBody({ setNum: 2 }));
        expect(res.statusCode).toBe(201);
        const body = res.json();
        expect(body.lift).toBe('Bench Press');
        expect(body.weight).toBe(180);
      });

      it('PATCH rejects a negative weight with 400', async () => {
        const created = await postValidation(validBody({ setNum: 3 }));
        expect(created.statusCode).toBe(201);

        const res = await patchValidation(created.json().id, { weight: -10 });
        expect(res.statusCode).toBe(400);
      });

      it('PATCH accepts a well-formed partial update with 200 (valid-input pass-through)', async () => {
        const created = await postValidation(validBody({ setNum: 4 }));
        expect(created.statusCode).toBe(201);

        const res = await patchValidation(created.json().id, { reps: 6 });
        expect(res.statusCode).toBe(200);
        expect(res.json().reps).toBe(6);
      });

      // Regression for #893's review round 3: an untrimmed lift is a different
      // natural key than its trimmed form, silently fragmenting one lift's history.
      it('accepts a whitespace-padded lift, trimmed before persisting (valid-input pass-through)', async () => {
        const res = await postValidation(validBody({ setNum: 5, lift: '  Bench Press  ' }));
        expect(res.statusCode).toBe(201);
        expect(res.json().lift).toBe('Bench Press');
      });

      // Regression for #893's review round 3: @IsOptional() (now @ValidateIf) skips
      // null, not just undefined — an explicit null weight/reps/notes previously
      // reached the Prisma update as a literal null against a non-nullable column and
      // 500'd (verified against real Postgres; this in-memory suite alone couldn't
      // reproduce it, which is exactly why the DB-backed suite matters here too).
      it('PATCH rejects an explicit null weight with 400', async () => {
        const created = await postValidation(validBody({ setNum: 6 }));
        expect(created.statusCode).toBe(201);

        const res = await patchValidation(created.json().id, { weight: null });
        expect(res.statusCode).toBe(400);
      });

      // #1578: a held set says so, and Finish workout can clear or set it later.
      it('stores holdsMax on POST and changes it on PATCH, leaving it off a plain set', async () => {
        const held = await postValidation(validBody({ setNum: 7, holdsMax: true }));
        expect(held.statusCode).toBe(201);
        expect(held.json().holdsMax).toBe(true);
        const cleared = await patchValidation(held.json().id, { holdsMax: false });
        expect(cleared.statusCode).toBe(200);
        expect(cleared.json()).not.toHaveProperty('holdsMax');
        const plain = await postValidation(validBody({ setNum: 8 }));
        expect(plain.json()).not.toHaveProperty('holdsMax');
        const setAgain = await patchValidation(plain.json().id, { holdsMax: true });
        expect(setAgain.json().holdsMax).toBe(true);
        // A reps edit leaves the flag as it was.
        expect((await patchValidation(plain.json().id, { reps: 4 })).json().holdsMax).toBe(true);
      });

      it.each([['a string', 'yes'], ['null', null]])('PATCH rejects holdsMax as %s with 400', async (_label, value) => {
        const created = await postValidation(validBody({ setNum: 9 }));
        expect((await patchValidation(created.json().id, { holdsMax: value })).statusCode).toBe(400);
      });

      // #1609: a planned set stores the weight it was offered at, and the workout returns it.
      it('stores plannedWeight on POST, returns it on the workout, and keeps it through an edit', async () => {
        const created = await postValidation(validBody({ setNum: 10, weight: 185, plannedWeight: 180 }));
        expect(created.statusCode).toBe(201);
        expect(created.json().plannedWeight).toBe(180);
        expect((await patchValidation(created.json().id, { weight: 190 })).json().plannedWeight).toBe(180);

        const workoutRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/workouts/1`,
          headers: AS_VALIDATION,
        });
        const workout = workoutRes.json() as {
          lifts: { lift: string; sets: { id: string; plannedWeight?: number }[] }[];
        };
        const sets = workout.lifts.flatMap((l) => l.sets);
        expect(sets.find((s) => s.id === created.json().id)?.plannedWeight).toBe(180);

        const plain = await postValidation(validBody({ setNum: 11 }));
        expect(plain.json()).not.toHaveProperty('plannedWeight');
      });

      // #1613: a bodyweight lift's set logged as added load keeps the body weight it subtracted,
      // through an edit too.
      it('stores loggedBodyWeight on POST, returns it on the workout, and keeps it through an edit', async () => {
        const created = await postValidation(validBody({ setNum: 13, weight: 30, loggedBodyWeight: 180 }));
        expect(created.statusCode).toBe(201);
        expect(created.json().loggedBodyWeight).toBe(180);
        expect((await patchValidation(created.json().id, { weight: 35 })).json().loggedBodyWeight).toBe(180);

        const workoutRes = await injectPage(app, {
          method: 'GET',
          url: `${API}/programs/${SEED_PROGRAM}/workouts/1`,
          headers: AS_VALIDATION,
        });
        const workout = workoutRes.json() as { lifts: { sets: { id: string; loggedBodyWeight?: number }[] }[] };
        expect(workout.lifts.flatMap((l) => l.sets).find((s) => s.id === created.json().id)?.loggedBodyWeight).toBe(180);

        const plain = await postValidation(validBody({ setNum: 14 }));
        expect(plain.json()).not.toHaveProperty('loggedBodyWeight');
      });

      it.each([['a string', 'heavy'], ['negative', -5]])('POST rejects loggedBodyWeight as %s with 400', async (_label, value) => {
        expect((await postValidation(validBody({ setNum: 15, loggedBodyWeight: value }))).statusCode).toBe(400);
      });

      it.each([['a string', 'heavy'], ['negative', -5]])('POST rejects plannedWeight as %s with 400', async (_label, value) => {
        expect((await postValidation(validBody({ setNum: 12, plannedWeight: value }))).statusCode).toBe(400);
      });

      // A set's group and its drop or rest-pause stages (#1738).
      describe('a grouped or staged set (#1738)', () => {
        const restPause = {
          setGroup: 'A',
          setStyle: 'rest_pause',
          stages: [{ weight: 180, reps: 3, restSeconds: 15 }, { weight: 180, reps: 2, restSeconds: 15 }],
        };

        it('POST stores a grouped rest-pause set, returns it, and reads it back', async () => {
          const res = await postValidation(validBody({ setNum: 20, ...restPause }));
          expect(res.statusCode).toBe(201);
          expect(res.json()).toMatchObject(restPause);
          const repos = await backend.repositories(app, backend.user('lift-record-validation-user'));
          const stored = (await repos.liftRecord.getLiftRecords(SEED_PROGRAM, 1, 1)).find((r) => r.setNum === 20);
          expect(stored).toMatchObject(restPause);
          // A retry of the same write is the same set, so it succeeds again (#884).
          expect((await postValidation(validBody({ setNum: 20, ...restPause }))).statusCode).toBe(201);
        });

        it('PATCH changes the stages, clears the group, and turns the set back into one stage', async () => {
          const created = await postValidation(validBody({ setNum: 21, ...restPause }));
          expect(created.statusCode).toBe(201);
          const id: string = created.json().id;
          const dropped = await patchValidation(id, { setStyle: 'drop', stages: [{ weight: 135, reps: 8 }], setGroup: null });
          expect(dropped.statusCode).toBe(200);
          expect(dropped.json()).toMatchObject({ setStyle: 'drop', stages: [{ weight: 135, reps: 8 }] });
          expect(dropped.json()).not.toHaveProperty('setGroup');
          const plain = await patchValidation(id, { setStyle: null, stages: null });
          expect(plain.statusCode).toBe(200);
          expect(plain.json()).not.toHaveProperty('setStyle');
          expect(plain.json()).not.toHaveProperty('stages');
          const repos = await backend.repositories(app, backend.user('lift-record-validation-user'));
          const stored = (await repos.liftRecord.getLiftRecords(SEED_PROGRAM, 1, 1)).find((r) => r.setNum === 21);
          expect(stored).toBeDefined();
          for (const field of ['setGroup', 'setStyle', 'stages']) expect(stored).not.toHaveProperty(field);
        });

        it.each([
          ['stages without a style', { stages: [{ weight: 135, reps: 8 }] }],
          ['a style without stages', { setStyle: 'drop' }],
          ['stages on a complex set', { complex: 'Bear', setStyle: 'drop', stages: [{ weight: 135, reps: 8 }] }],
          ['a complex set in a group', { complex: 'Bear', setGroup: 'A' }],
          ['a drop stage no lighter than the set', { setStyle: 'drop', stages: [{ weight: 180, reps: 8 }] }],
          ['a rest-pause stage at another weight', { setStyle: 'rest_pause', stages: [{ weight: 170, reps: 3 }] }],
          ['an unknown style', { setStyle: 'cluster', stages: [{ weight: 180, reps: 3 }] }],
          ['eleven stages', { setStyle: 'rest_pause', stages: Array.from({ length: 11 }, () => ({ weight: 180, reps: 1 })) }],
          ['a stage with no reps', { setStyle: 'drop', stages: [{ weight: 135 }] }],
          // Null passed @IsOptional(), and the set was then stored or read back without its stages.
          ['a stage with a null rest', { setStyle: 'rest_pause', stages: [{ weight: 180, reps: 3, restSeconds: null }] }],
          ['a group label over 20 characters', { setGroup: 'G'.repeat(21) }],
        ])('POST rejects %s with 400', async (_label, overrides) => {
          expect((await postValidation(validBody({ setNum: 22, ...overrides }))).statusCode).toBe(400);
        });

        it('PATCH rejects a weight that breaks a rest-pause set, and stages without a style', async () => {
          const created = await postValidation(validBody({ setNum: 23, ...restPause }));
          expect(created.statusCode).toBe(201);
          const id: string = created.json().id;
          expect((await patchValidation(id, { weight: 185 })).statusCode).toBe(400);
          expect((await patchValidation(id, { setStyle: null })).statusCode).toBe(400);
          expect((await patchValidation(id, { weight: 185, stages: [{ weight: 185, reps: 3 }] })).statusCode).toBe(200);
        });
      });
    });

    // ---------------------------------------------------------------------------
    // PATCH /training-maxes — request-body validation (issue #897). The route declared
    // its @Body() as a plain TypeScript interface, which is erased at compile time, so
    // Nest's ValidationPipe had no metatype to validate against and let any JSON object
    // reach the handler unchecked. UpdateTrainingMaxesDto (./update-training-maxes.dto)
    // closes that gap, the same one #893 closed for POST/PATCH /lift-records. The body
    // weight half of this block moved to body-weight/body-weight.e2e.spec.ts (#1627).
    // ---------------------------------------------------------------------------
    describe('PATCH /training-maxes — request-body validation (regression for #897)', () => {
      const AS_VALIDATION_897 = { authorization: `Bearer ${backend.user('body-weight-training-max-validation-user')}` };
      const TRAINING_MAXES_URL = `${API}/programs/${SEED_PROGRAM}/training-maxes`;

      const patchTrainingMaxes = (body: unknown) =>
        injectPage(app, {
          method: 'PATCH',
          url: TRAINING_MAXES_URL,
          headers: { 'content-type': 'application/json', ...AS_VALIDATION_897 },
          payload: JSON.stringify(body),
        });

      describe('PATCH /training-maxes', () => {
        const validBody = (overrides: Record<string, unknown> = {}) => ({
          maxes: [{ lift: 'Squat', weight: 315, unit: 'lbs' }],
          ...overrides,
        });

        it('rejects a missing maxes field with 400 (previously reached body.maxes.map(...) unguarded and 500)', async () => {
          const res = await patchTrainingMaxes({});
          expect(res.statusCode).toBe(400);
        });

        it('rejects a non-array maxes with 400', async () => {
          const res = await patchTrainingMaxes({ maxes: 'not-an-array' });
          expect(res.statusCode).toBe(400);
        });

        it('rejects an entry missing lift with 400', async () => {
          const res = await patchTrainingMaxes({ maxes: [{ weight: 315, unit: 'lbs' }] });
          expect(res.statusCode).toBe(400);
        });

        it('rejects an entry with an empty lift with 400', async () => {
          const res = await patchTrainingMaxes(validBody({ maxes: [{ lift: '', weight: 315, unit: 'lbs' }] }));
          expect(res.statusCode).toBe(400);
        });

        it('rejects an entry with a non-numeric weight with 400', async () => {
          const res = await patchTrainingMaxes(
            validBody({ maxes: [{ lift: 'Squat', weight: 'heavy', unit: 'lbs' }] }),
          );
          expect(res.statusCode).toBe(400);
        });

        it('rejects an entry with a negative weight with 400', async () => {
          const res = await patchTrainingMaxes(validBody({ maxes: [{ lift: 'Squat', weight: -5, unit: 'lbs' }] }));
          expect(res.statusCode).toBe(400);
        });

        // Regression for #897 review: matches the client's own validation
        // (TrainingMaxesForm.tsx rejects `n <= 0` with "Enter a positive number") —
        // a training max of 0 is not meaningful.
        it('rejects an entry with a zero weight with 400', async () => {
          const res = await patchTrainingMaxes(validBody({ maxes: [{ lift: 'Squat', weight: 0, unit: 'lbs' }] }));
          expect(res.statusCode).toBe(400);
        });

        it('rejects an entry with an unrecognized unit with 400', async () => {
          const res = await patchTrainingMaxes(
            validBody({ maxes: [{ lift: 'Squat', weight: 315, unit: 'stone' }] }),
          );
          expect(res.statusCode).toBe(400);
        });

        // Regression for #897 review: `unit` is validated but never read by
        // TrainingMaxesController (TrainingMax has no unit field; the response
        // mapper always reports 'lbs'), so accepting 'kg' would silently mislabel
        // — not convert — a 140 kg max as 140 lbs. See TrainingMaxEntryDto.unit's
        // doc comment.
        it('rejects an entry with a kg unit with 400 (validated-but-unhonored, would silently mislabel)', async () => {
          const res = await patchTrainingMaxes(
            validBody({ maxes: [{ lift: 'Squat', weight: 140, unit: 'kg' }] }),
          );
          expect(res.statusCode).toBe(400);
        });

        // Regression for #897 review: each entry becomes one Prisma upsert inside
        // a single batched transaction (PrismaTrainingMaxRepository.saveTrainingMaxes),
        // so an unbounded array is an unbounded statement count in one transaction.
        it('rejects a maxes array above the size ceiling with 400', async () => {
          const maxes = Array.from({ length: 101 }, (_, i) => ({
            lift: `Custom Lift ${i}`,
            weight: 100,
            unit: 'lbs',
          }));
          const res = await patchTrainingMaxes({ maxes });
          expect(res.statusCode).toBe(400);
        });

        it('rejects an unrecognized top-level extra field with 400 (forbidNonWhitelisted, matches production)', async () => {
          const res = await patchTrainingMaxes(validBody({ hacked: true }));
          expect(res.statusCode).toBe(400);
        });

        it('rejects an unrecognized field within an entry with 400', async () => {
          const res = await patchTrainingMaxes({
            maxes: [{ lift: 'Squat', weight: 315, unit: 'lbs', hacked: true }],
          });
          expect(res.statusCode).toBe(400);
        });

        // Regression precedent: CreateLiftRecordDto.lift's #893 review round 3 trim
        // (a different endpoint, identical natural-key-fragmentation failure mode —
        // see TrainingMaxEntryDto.lift's doc comment). Proves the fix end-to-end over
        // HTTP: this repo's ValidationPipeOptions (whitelist: true) makes the pipe
        // return the transformed entity even without an explicit `transform: true`.
        it('accepts a well-formed body with 200, trimming a whitespace-padded lift (valid-input pass-through)', async () => {
          const res = await patchTrainingMaxes({ maxes: [{ lift: '  Squat  ', weight: 320, unit: 'lbs' }] });
          expect(res.statusCode).toBe(200);
          const squat = res.json().find((m: { lift: string }) => m.lift === 'Squat');
          expect(squat).toMatchObject({ lift: 'Squat', weight: 320 });
        });
      });
    });

    // Each describe below has a user of its own, so its writes disturb no other test.
    describe('POST /programs/:program/macrocycles/initialize', () => {
      const userId = backend.user('initialize');
      const send = sendAs(userId);

      it('creates the macrocycle and returns 201 with the dashboard shape', async () => {
        const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-06-02' });
        expect(res.statusCode).toBe(201);
        const body = res.json();
        expect(body.program).toBe(SEED_PROGRAM);
        expect(body.macrocycleNum).toBe(1);
        expect(body.macrocycleStartDate).toBe('2026-06-02');
        expect(body.currentWeekType).toBe('training');
        expect(body.weeks).toEqual([]);

        const stored = await (await repositoriesOf(userId)).macrocycleDashboard.getMacrocycleDashboard(SEED_PROGRAM);
        expect(stored.macrocycleNum).toBe(1);
      });

      it('returns 409 on a second call for the same user and program', async () => {
        const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, {});
        expect(res.statusCode).toBe(409);
      });

      it('returns 400 for an unrecognized program', async () => {
        const res = await send('POST', `${API}/programs/not-a-real-program/macrocycles/initialize`, {});
        expect(res.statusCode).toBe(400);
      });
    });

    // A POST that collides with a stored set on its natural key (#884). Each test logs a
    // set number of its own in workout 1, so no test sees another's row.
    describe('POST/PATCH /programs/:program/lift-records, single record', () => {
      const userId = backend.user('single-record');
      const send = sendAs(userId);
      const URL = `${API}/programs/${SEED_PROGRAM}/lift-records`;
      const base = { macrocycleNum: 1, workoutNum: 1, date: '2026-04-20', lift: 'Overhead Press', reps: 5 };
      const storedSets = async (setNum: number) =>
        (await (await repositoriesOf(userId)).liftRecord.getLiftRecords(SEED_PROGRAM, 1, 1)).filter(
          (r) => r.setNum === setNum,
        );

      beforeAll(async () => {
        const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-04-20' });
        expect(res.statusCode).toBe(201);
      });

      it('PATCHes the record it just POSTed, addressed by the id the POST returned', async () => {
        const created = await send('POST', URL, { ...base, setNum: 1, weight: 95 });
        expect(created.statusCode).toBe(201);

        const patched = await send('PATCH', `${URL}/${encodeURIComponent(created.json().id)}`, { weight: 100 });
        expect(patched.statusCode).toBe(200);
        expect(patched.json().weight).toBe(100);
        expect((await storedSets(1)).map((r) => r.weight)).toEqual([100]);
      });

      // A colliding write with different data is a genuine conflict, not a retry.
      it('returns 409 when the write collides with different data on an already-logged set', async () => {
        expect((await send('POST', URL, { ...base, setNum: 2, weight: 95 })).statusCode).toBe(201);
        expect((await send('POST', URL, { ...base, setNum: 2, weight: 100, reps: 3 })).statusCode).toBe(409);
        expect((await storedSets(2)).map((r) => r.weight)).toEqual([95]);
      });

      // A retry whose response was lost resubmits identical data: it gets the stored
      // record back, and no second row.
      it('returns the existing record instead of 409 when the retry is identical', async () => {
        const body = { ...base, setNum: 3, weight: 95 };
        expect((await send('POST', URL, body)).statusCode).toBe(201);
        const retry = await send('POST', URL, body);
        expect(retry.statusCode).toBe(201);
        expect(retry.json().weight).toBe(95);
        expect(await storedSets(3)).toHaveLength(1);
      });

      it('does not collide when the same set is logged on a different date', async () => {
        expect((await send('POST', URL, { ...base, setNum: 4, weight: 95, date: '2025-12-16' })).statusCode).toBe(201);
        expect((await send('POST', URL, { ...base, setNum: 4, weight: 95, date: '2024-01-12' })).statusCode).toBe(201);
        expect(await storedSets(4)).toHaveLength(2);
      });
    });

    // A user with two logged workouts and two training-max history entries, one a PR.
    describe('history page scenario', () => {
      const userId = backend.user('history-page');
      const send = sendAs(userId);

      beforeAll(async () => {
        expect(
          (await send('POST', `${API}/programs/${SEED_PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-04-20' })).statusCode,
        ).toBe(201);
        for (const record of [
          { workoutNum: 1, date: '2026-04-20', lift: 'Squat', weight: 205 },
          { workoutNum: 2, date: '2026-04-22', lift: 'Bench Press', weight: 145 },
        ]) {
          const res = await send('POST', `${API}/programs/${SEED_PROGRAM}/lift-records`, { ...record, macrocycleNum: 1, setNum: 1, reps: 5 });
          expect(res.statusCode).toBe(201);
        }
        await (await repositoriesOf(userId)).trainingMaxHistory.appendHistoryEntries(SEED_PROGRAM, [
          { lift: 'Squat', weight: 315, reps: 1, date: new Date('2026-04-20'), isPR: false, source: 'program', goalMet: false },
          { lift: 'Bench Press', weight: 225, reps: 1, date: new Date('2026-04-20'), isPR: true, source: 'program', goalMet: false },
        ]);
      });

      it('GET lift-records returns the 2 logged records for the current macrocycle', async () => {
        const res = await send('GET', `${API}/programs/${SEED_PROGRAM}/lift-records`);
        expect(res.statusCode).toBe(200);
        const records = res.json() as { macrocycleNum: number }[];
        expect(records).toHaveLength(2);
        expect(records.every((r) => r.macrocycleNum === 1)).toBe(true);
      });

      // On Postgres this is a grouped query under RLS (#982): exactly this user's two
      // workouts, each once.
      it('GET macrocycles/current derives completedWorkoutNums from this user’s records (issue #982)', async () => {
        const res = await send('GET', `${API}/programs/${SEED_PROGRAM}/macrocycles/current`);
        expect(res.statusCode).toBe(200);
        expect(res.json().completedWorkoutNums).toEqual([1, 2]);
      });

      it('GET training-maxes/history returns the 2 entries and keeps isPR', async () => {
        const res = await send('GET', `${API}/programs/${SEED_PROGRAM}/training-maxes/history`);
        expect(res.statusCode).toBe(200);
        const { entries } = res.json() as { entries: { isPR: boolean }[] };
        expect(entries).toHaveLength(2);
        expect(entries.some((e) => e.isPR)).toBe(true);
      });

      it('every lift in TM history also appears in lift records (cross-reference)', async () => {
        const records = (await send('GET', `${API}/programs/${SEED_PROGRAM}/lift-records`)).json() as { lift: string }[];
        const { entries } = (await send('GET', `${API}/programs/${SEED_PROGRAM}/training-maxes/history`)).json() as {
          entries: { lift: string }[];
        };
        const recordedLifts = new Set(records.map((r) => r.lift));
        for (const e of entries) expect(recordedLifts.has(e.lift)).toBe(true);
      });
    });

    describe('user settings', () => {
      const userId = backend.user('settings');
      const send = sendAs(userId);

      it('GET /users/me/settings returns null activeProgram for a new user', async () => {
        const res = await send('GET', `${API}/users/me/settings`);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ activeProgram: null });
      });

      it('PATCH /users/me/settings updates activeProgram and stores it', async () => {
        const res = await send('PATCH', `${API}/users/me/settings`, { activeProgram: SEED_PROGRAM });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ activeProgram: SEED_PROGRAM });
        expect((await (await repositoriesOf(userId)).userSettings.getSettings()).activeProgram).toBe(SEED_PROGRAM);
        expect((await send('GET', `${API}/users/me/settings`)).json()).toMatchObject({ activeProgram: SEED_PROGRAM });
      });

      it('PATCH /users/me/settings updates unit and stores it', async () => {
        const res = await send('PATCH', `${API}/users/me/settings`, { unit: 'kg' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ unit: 'kg' });
        expect((await (await repositoriesOf(userId)).userSettings.getSettings()).unit).toBe('kg');
        expect((await send('GET', `${API}/users/me/settings`)).json()).toMatchObject({ unit: 'kg' });
      });

      it('user isolation: settings are scoped to the user', async () => {
        const res = await sendAs(backend.user('settings-other'))('GET', `${API}/users/me/settings`);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ activeProgram: null });
      });
    });
  });
}
