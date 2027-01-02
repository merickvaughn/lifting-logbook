import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MROUND, defaultFocusPool, defaultPoolEntry, focusSettingsFor } from '@lifting-logbook/core';
import type {
  FocusBlockResponse,
  FocusBlockSummaryResponse,
  FocusDayPlanResponse,
  FocusDayState,
  FocusPoolEntry,
} from '@lifting-logbook/types';
import {
  DEFAULT_FOCUS_BUDGET,
  FOCUS_BLOCK_STALE_CODE,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  emptyFocusDayState,
} from '@lifting-logbook/types/values';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

const PROGRAM = '5-3-1';
const TODAY = '2026-10-25';

function entry(lift: string, overrides: Partial<FocusPoolEntry> = {}): FocusPoolEntry {
  return { ...defaultPoolEntry(lift), ...overrides };
}

/** A Q4 2026 calves focus block: active on TODAY. */
function blockBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    area: 'Calves',
    period: 'quarterly',
    align: 'calendar',
    start: '2026-10-01',
    selection: 'rules',
    overlap: 'reduce',
    progression: 'double',
    timer: { prep: 10, set: 40, rest: 45 },
    onEnd: 'prompt',
    nextArea: null,
    pool: [entry('Standing Calf Raise', { sets: 4 }), entry('Seated Calf Raise')],
    ...overrides,
  };
}

describe('Focus work HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // Each describe block acts as its own user, so the in-memory store starts empty.
  const as = (user: string) => {
    const headers = { authorization: `Bearer ${user}` };
    const inject = (method: string, url: string, body?: unknown) =>
      injectPage(app, {
        method: method as 'GET',
        url,
        headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    return {
      inject,
      create: (body: unknown, today = TODAY) => inject('POST', `/focus/blocks?today=${today}`, body),
      list: async (today = TODAY) => {
        const res = await inject('GET', `/focus/blocks?today=${today}`);
        expect(res.statusCode).toBe(200);
        return res.json() as FocusBlockResponse[];
      },
      plan: async (workoutNum = 1, today = TODAY, date?: string) => {
        const dateQuery = date === undefined ? '' : `&date=${date}`;
        const res = await inject('GET', `/programs/${PROGRAM}/workouts/${workoutNum}/focus?today=${today}${dateQuery}`);
        expect(res.statusCode).toBe(200);
        return res.json() as FocusDayPlanResponse;
      },
    };
  };

  // #2672: a block that lasts the macrocycle starting on `macrocycleStart`, ending on its last workout.
  describe('a macrocycle block', () => {
    let lifters = 0;
    const lifter = async () => {
      const id = `focus-e2e-macrocycle-${++lifters}`;
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id, email: `${id}@example.com`, provider: 'dev' });
      return { user: as(id), repos };
    };
    const macroBody = (overrides: Record<string, unknown> = {}) =>
      blockBody({
        period: 'macrocycle',
        align: 'custom',
        start: '2026-11-02',
        macrocycleStart: '2026-11-02',
        end: '2027-01-22',
        ...overrides,
      });
    /** A macrocycle from Nov 2 whose workouts run Mondays and Fridays to `last`. */
    const startMacrocycle = async (repos: Awaited<ReturnType<typeof lifter>>['repos'], last: string, endDate?: string) => {
      await repos.macrocycle.create({
        program: PROGRAM,
        macrocycleNum: 2,
        startDate: new Date('2026-11-02'),
        ...(endDate ? { endDate: new Date(endDate) } : {}),
        status: 'in-progress',
        origin: 'live',
      });
      await repos.macrocycleScheduledWorkout.saveScheduledWorkouts(PROGRAM, 2, [
        { workoutNum: 1, weekNum: 1, scheduledDate: new Date('2026-11-02') },
        { workoutNum: 2, weekNum: 1, scheduledDate: new Date('2026-11-06') },
        { workoutNum: 3, weekNum: 2, scheduledDate: new Date(last) },
      ]);
    };

    it('keeps the end it was saved with until its macrocycle starts', async () => {
      const { user } = await lifter();
      const res = await user.create(macroBody());
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        period: 'macrocycle',
        macrocycleStart: '2026-11-02',
        end: '2027-01-22',
        rangeStart: '2026-11-02',
        rangeEnd: '2027-01-22',
        status: 'queued',
      });
    });

    it("ends on its macrocycle's last scheduled workout once the macrocycle exists, on every read", async () => {
      const { user, repos } = await lifter();
      const created = (await user.create(macroBody())).json() as FocusBlockResponse;
      await startMacrocycle(repos, '2027-02-26');
      const [listed] = await user.list();
      expect(listed).toMatchObject({ id: created.id, end: '2027-02-26', rangeEnd: '2027-02-26' });
      // A longer schedule moves it again.
      await repos.macrocycleScheduledWorkout.saveScheduledWorkouts(PROGRAM, 2, [
        { workoutNum: 1, weekNum: 1, scheduledDate: new Date('2026-11-02') },
        { workoutNum: 2, weekNum: 14, scheduledDate: new Date('2027-03-05') },
      ]);
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2027-03-05' });
      // Every reader of the bundle's repository sees the same end, not only the list route.
      expect((await repos.focus.listBlocks())[0]).toMatchObject({ end: '2027-03-05' });
    });

    it('ends on the end date of a macrocycle that ended before its last workout', async () => {
      const { user, repos } = await lifter();
      await user.create(macroBody());
      await startMacrocycle(repos, '2027-02-26', '2026-12-18');
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2026-12-18' });
      expect((await user.list('2026-12-19'))[0]).toMatchObject({ status: 'ended' });
    });

    it('ignores a macrocycle starting on another day', async () => {
      const { user, repos } = await lifter();
      await user.create(macroBody({ macrocycleStart: '2026-11-09', start: '2026-11-09' }));
      await startMacrocycle(repos, '2027-02-26');
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2027-01-22' });
    });

    it('needs both macrocycle dates, as dates on or after its start, and refuses them with another period', async () => {
      const { user } = await lifter();
      expect((await user.create(macroBody({ end: undefined }))).statusCode).toBe(400);
      expect((await user.create(macroBody({ macrocycleStart: undefined }))).statusCode).toBe(400);
      expect((await user.create(macroBody({ end: '2027-02-30' }))).statusCode).toBe(400);
      expect((await user.create(macroBody({ end: '2026-11-01' }))).statusCode).toBe(400);
      expect((await user.create(blockBody({ end: '2027-01-22' }))).statusCode).toBe(400);
      expect((await user.create(blockBody({ macrocycleStart: '2026-11-02' }))).statusCode).toBe(400);
      expect(await user.list()).toEqual([]);
    });

    it('switches to a quarter on PATCH, dropping its macrocycle dates, and is never switched back', async () => {
      const { user } = await lifter();
      const created = (await user.create(macroBody())).json() as FocusBlockResponse;
      const toQuarter = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { period: 'quarterly' });
      expect(toQuarter.statusCode).toBe(200);
      const quarter = toQuarter.json() as FocusBlockResponse;
      expect(quarter).toMatchObject({ period: 'quarterly', rangeStart: '2026-11-02', rangeEnd: '2027-02-01' });
      expect(quarter).not.toHaveProperty('end');
      expect(quarter).not.toHaveProperty('macrocycleStart');
      const back = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { period: 'macrocycle' });
      expect(back.statusCode).toBe(400);
    });

    it('takes a PATCH of other fields, keeping its dates', async () => {
      const { user } = await lifter();
      const created = (await user.create(macroBody())).json() as FocusBlockResponse;
      const res = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { period: 'macrocycle', overlap: 'skip' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ overlap: 'skip', macrocycleStart: '2026-11-02', end: '2027-01-22' });
    });

    it('refuses a PATCH that moves its start past its end, and answers 404 for an unknown block', async () => {
      const { user } = await lifter();
      const created = (await user.create(macroBody())).json() as FocusBlockResponse;
      const late = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { start: '2027-01-23' });
      expect(late.statusCode).toBe(400);
      expect((await user.list())[0]).toMatchObject({ start: '2026-11-02', end: '2027-01-22' });
      const lastDay = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { start: '2027-01-22' });
      expect(lastDay.statusCode).toBe(200);
      const unknown = await user.inject('PATCH', `/focus/blocks/no-such-block?today=${TODAY}`, { period: 'macrocycle' });
      expect(unknown.statusCode).toBe(404);
    });

    it('ends on the day its last workout was moved to, and skips a skipped last workout', async () => {
      const { user, repos } = await lifter();
      await user.create(macroBody());
      await startMacrocycle(repos, '2027-02-26');
      await repos.workoutDateOverride.upsertOverride(PROGRAM, 2, 3, new Date('2027-03-02'));
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2027-03-02' });
      await repos.workoutSkipOverride.skipWorkout(PROGRAM, 2, 3);
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2026-11-06' });
    });

    it('follows the running macrocycle when the lifter switched program on its start day', async () => {
      const { user, repos } = await lifter();
      await user.create(macroBody());
      // The other program's macrocycle 8 started and ended that day; its number is higher.
      await repos.macrocycle.create({
        program: 'rpt',
        macrocycleNum: 8,
        startDate: new Date('2026-11-02'),
        endDate: new Date('2026-11-02'),
        status: 'abandoned',
        origin: 'live',
      });
      await repos.macrocycleScheduledWorkout.saveScheduledWorkouts('rpt', 8, [
        { workoutNum: 1, weekNum: 1, scheduledDate: new Date('2026-11-02') },
      ]);
      await startMacrocycle(repos, '2027-02-26');
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2027-02-26' });
    });

    it('keeps its saved end when its macrocycle can’t be read', async () => {
      const { user, repos } = await lifter();
      await user.create(macroBody());
      await startMacrocycle(repos, '2027-02-26');
      jest.spyOn(repos.macrocycle, 'listAll').mockRejectedValueOnce(new Error('database unavailable'));
      // The saved end, not the looked-up one the next read gives.
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2027-01-22' });
      expect((await user.list())[0]).toMatchObject({ rangeEnd: '2027-02-26' });
    });

    it('starts its own series, and nothing is queued after it until it has ended', async () => {
      const { user } = await lifter();
      expect((await user.create(macroBody({ series: 'another-series' }))).statusCode).toBe(400);
      const created = (await user.create(macroBody())).json() as FocusBlockResponse;
      const next = blockBody({ series: created.series, start: '2027-01-23', align: 'custom' });
      expect((await user.create(next)).statusCode).toBe(400);
      expect((await user.create(next, '2027-01-23')).statusCode).toBe(201);
    });
  });

  // #2273: a physique finding on the thigh or forearm maps to one of these areas.
  describe('the thigh and forearm areas', () => {
    const user = as('focus-e2e-new-areas');

    it.each([
      ['Quads', 'Hamstrings'],
      ['Hamstrings', 'Forearms'],
      ['Forearms', 'Quads'],
    ] as const)('saves a %s block with %s as its next area', async (area, nextArea) => {
      const pool = defaultFocusPool(area);
      const res = await user.create(blockBody({ area, nextArea, pool }));
      expect(res.statusCode).toBe(201);
      const block = res.json() as FocusBlockResponse;
      expect(block).toMatchObject({ area, nextArea, pool });
      const stored = (await user.list()).find((candidate) => candidate.id === block.id);
      expect(stored).toMatchObject({ area, nextArea });
    });
  });

  describe('an auto-roll successor and the equipment the lifter has (#2289)', () => {
    const rollToChest = blockBody({ onEnd: 'autoroll', nextArea: 'Chest' });
    const successorOf = async (user: ReturnType<typeof as>, id: string) => {
      const blocks = await user.list();
      const stored = blocks.find((block) => block.id === id);
      return blocks.find((block) => block.series === stored?.series && block.id !== id);
    };

    it("picks the successor's lifts from the saved equipment", async () => {
      const user = as('focus-e2e-equipment');
      const owned = ['barbell', 'rack', 'pull-up-bar'] as const;
      expect((await user.inject('PUT', '/equipment', { equipment: owned })).statusCode).toBe(200);
      const block = (await user.create(rollToChest)).json() as FocusBlockResponse;
      const successor = await successorOf(user, block.id);
      expect(successor).toMatchObject({ area: 'Chest', status: 'queued', pool: defaultFocusPool('Chest', owned) });
      expect(successor?.pool).not.toEqual(defaultFocusPool('Chest'));
    });

    it('picks from every lift with no saved list', async () => {
      const user = as('focus-e2e-no-equipment');
      const block = (await user.create(rollToChest)).json() as FocusBlockResponse;
      expect(await successorOf(user, block.id)).toMatchObject({ area: 'Chest', pool: defaultFocusPool('Chest') });
    });
  });

  describe('strength qualities (#2306)', () => {
    const user = as('focus-e2e-qualities');

    it('saves a Grip block that rolls into Power, whose successor has its own settings', async () => {
      const res = await user.create(
        blockBody({ area: 'Grip', ...focusSettingsFor('Grip'), onEnd: 'autoroll', nextArea: 'Power' }),
      );
      expect(res.statusCode).toBe(201);
      const stored = (await user.list()).find((block) => block.id === (res.json() as FocusBlockResponse).id);
      expect(stored).toMatchObject({ area: 'Grip', nextArea: 'Power', ...focusSettingsFor('Grip') });
      const successor = (await user.list()).find((block) => block.series === stored?.series && block.id !== stored?.id);
      expect(successor).toMatchObject({ area: 'Power', status: 'queued', ...focusSettingsFor('Power') });
    });

    it('changes a block to a quality and back', async () => {
      const block = (await user.create(blockBody())).json() as FocusBlockResponse;
      for (const area of ['Rotational', 'Calves'] as const) {
        const res = await user.inject('PATCH', `/focus/blocks/${block.id}?today=${TODAY}`, { area });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ area });
      }
    });
  });

  // spec: quality-8, requirement-14
  describe('creates with an Idempotency-Key (#2404)', () => {
    const keyed = (user: string, key: string, body: unknown, today = TODAY) =>
      injectPage(app, {
        method: 'POST',
        url: `/focus/blocks?today=${today}`,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${user}`,
          [IDEMPOTENCY_KEY_HEADER]: key,
        },
        payload: JSON.stringify(body),
      });

    it('stores one block for a create sent twice with one key, and answers both with it', async () => {
      const user = 'focus-e2e-key-twice';
      const first = await keyed(user, 'key-1', blockBody());
      // The retry comes after midnight: the day isn't part of what the key stands for.
      const second = await keyed(user, 'key-1', blockBody(), '2026-10-26');
      expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
      expect(second.json()).toEqual(first.json());
      expect(second.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBe('true');
      expect((await as(user).list()).map((block) => block.id)).toEqual([(first.json() as FocusBlockResponse).id]);
    });

    it('stores two blocks for the same create sent with two keys', async () => {
      const user = 'focus-e2e-key-two';
      const first = (await keyed(user, 'key-1', blockBody())).json() as FocusBlockResponse;
      const second = (await keyed(user, 'key-2', blockBody())).json() as FocusBlockResponse;
      expect(second.id).not.toBe(first.id);
      expect(await as(user).list()).toHaveLength(2);
    });
  });

  describe('focus block CRUD', () => {
    const user = as('focus-e2e-crud');

    it('creates a focus block in a series of its own, with its derived status and range', async () => {
      const res = await user.create(blockBody());
      expect(res.statusCode).toBe(201);
      const block = res.json() as FocusBlockResponse;
      expect(block.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(block.series).toBe(block.id);
      expect(block.priority).toBe(1);
      expect(block).toMatchObject({
        area: 'Calves',
        status: 'active',
        rangeStart: '2026-10-01',
        rangeEnd: '2026-12-31',
        pool: [entry('Standing Calf Raise', { sets: 4 }), entry('Seated Calf Raise')],
      });
      expect(block).not.toHaveProperty('userId');
    });

    it('gives a new block the next priority down, and lists highest priority first', async () => {
      const res = await user.create(blockBody({ area: 'Biceps', pool: [entry('Hammer Curl')] }));
      expect((res.json() as FocusBlockResponse).priority).toBe(2);
      const list = await user.list();
      expect(list.map((block) => block.area)).toEqual(['Calves', 'Biceps']);
    });

    it('derives status from the request day: queued before, active within, ended after', async () => {
      expect((await user.list('2026-09-30'))[0]?.status).toBe('queued');
      expect((await user.list('2026-12-31'))[0]?.status).toBe('active');
      expect((await user.list('2027-01-01'))[0]?.status).toBe('ended');
    });

    it('updates any field, including clearing nextArea, and leaves the rest', async () => {
      const [first] = await user.list();
      const res = await user.inject('PATCH', `/focus/blocks/${first?.id}?today=${TODAY}`, {
        selection: 'rotate',
        onEnd: 'autoroll',
        nextArea: 'Core',
        timer: { prep: 5, set: 30, rest: 30 },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ selection: 'rotate', onEnd: 'autoroll', nextArea: 'Core', area: 'Calves' });
      const cleared = await user.inject('PATCH', `/focus/blocks/${first?.id}?today=${TODAY}`, {
        onEnd: 'prompt',
        nextArea: null,
      });
      expect(cleared.json()).toMatchObject({ onEnd: 'prompt', nextArea: null });
    });

    // ADR-039, Amendment 7 (#1287).
    it('starts a block at version 1 and raises it on each update, but not on a reorder', async () => {
      const versioned = as('focus-e2e-version');
      const first = (await versioned.create(blockBody())).json() as FocusBlockResponse;
      const second = (await versioned.create(blockBody({ area: 'Core' }))).json() as FocusBlockResponse;
      expect([first.version, second.version]).toEqual([1, 1]);
      const url = `/focus/blocks/${second.id}?today=${TODAY}`;
      const checked = await versioned.inject('PATCH', url, { selection: 'fixed', version: 1 });
      expect(checked.statusCode).toBe(200);
      expect((checked.json() as FocusBlockResponse).version).toBe(2);
      // Without a version, an update isn't checked, and still counts.
      expect(((await versioned.inject('PATCH', url, { selection: 'rules' })).json() as FocusBlockResponse).version).toBe(3);

      const reordered = await versioned.inject('PUT', `/focus/blocks/order?today=${TODAY}`, { ids: [second.id, first.id] });
      expect((reordered.json() as FocusBlockResponse[]).map((block) => block.version)).toEqual([3, 1]);
    });

    it('409s an update sent with a version that is no longer stored, and writes nothing', async () => {
      const versioned = as('focus-e2e-version-stale');
      const created = (await versioned.create(blockBody())).json() as FocusBlockResponse;
      const url = `/focus/blocks/${created.id}?today=${TODAY}`;
      const saved = (await versioned.inject('PATCH', url, { selection: 'fixed', version: 1 })).json() as FocusBlockResponse;

      const res = await versioned.inject('PATCH', url, { selection: 'pick', version: 1 });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: FOCUS_BLOCK_STALE_CODE });
      expect(await versioned.list()).toEqual([saved]);
      // A version from the future is just as stale.
      expect((await versioned.inject('PATCH', url, { selection: 'pick', version: 3 })).statusCode).toBe(409);
    });

    it('409s on a second block in the same series starting the same day', async () => {
      const [first] = await user.list();
      const res = await user.create(blockBody({ series: first?.series }));
      expect(res.statusCode).toBe(409);
    });

    it('reorders priorities from a full list of ids, and rejects a partial one', async () => {
      const ids = (await user.list()).map((block) => block.id);
      const reversed = [...ids].reverse();
      const res = await user.inject('PUT', `/focus/blocks/order?today=${TODAY}`, { ids: reversed });
      expect(res.statusCode).toBe(200);
      const list = res.json() as FocusBlockResponse[];
      expect(list.map((block) => block.id)).toEqual(reversed);
      expect(list.map((block) => block.priority)).toEqual([1, 2]);

      const partial = await user.inject('PUT', `/focus/blocks/order?today=${TODAY}`, { ids: [ids[0]] });
      expect(partial.statusCode).toBe(400);
      const repeated = await user.inject('PUT', `/focus/blocks/order?today=${TODAY}`, { ids: [ids[0], ids[0]] });
      expect(repeated.statusCode).toBe(400);
    });

    it('deletes a block, and 404s on one that does not exist', async () => {
      const [first] = await user.list();
      expect((await user.inject('DELETE', `/focus/blocks/${first?.id}`)).statusCode).toBe(204);
      expect((await user.list()).some((block) => block.id === first?.id)).toBe(false);
      expect((await user.inject('DELETE', `/focus/blocks/${first?.id}`)).statusCode).toBe(404);
      expect((await user.inject('PATCH', `/focus/blocks/${first?.id}?today=${TODAY}`, { area: 'Core' })).statusCode).toBe(
        404,
      );
    });

    it("never shows or changes another user's blocks", async () => {
      const [mine] = await user.list();
      const other = as('focus-e2e-crud-other');
      expect(await other.list()).toEqual([]);
      expect((await other.inject('PATCH', `/focus/blocks/${mine?.id}?today=${TODAY}`, { area: 'Core' })).statusCode).toBe(
        404,
      );
      expect((await other.inject('DELETE', `/focus/blocks/${mine?.id}`)).statusCode).toBe(404);
      expect((await other.inject('GET', `/focus/blocks/${mine?.id}/summary`)).statusCode).toBe(404);
      expect((await user.list()).map((block) => block.id)).toContain(mine?.id);
    });
  });

  describe('validation', () => {
    const user = as('focus-e2e-validation');

    it.each([
      ['a missing today', '/focus/blocks'],
      ['a malformed today', '/focus/blocks?today=10/25/2026'],
      ['a day the month does not have', '/focus/blocks?today=2026-02-30'],
    ])('400s on %s', async (_label, url) => {
      expect((await user.inject('GET', url)).statusCode).toBe(400);
    });

    it.each([
      // Forearms was the unknown area here until #2273 made it a focus area.
      ['an unknown area', { area: 'Thighs' }],
      ['an unknown strength quality', { area: 'Speed' }],
      ['an unknown next area', { nextArea: 'Speed' }],
      ['a start that is not an ISO date', { start: 'October' }],
      ['a start the month does not have', { start: '2026-02-30' }],
      ['a primitive timer', { timer: 60 }],
      ['a negative timer value', { timer: { prep: -1, set: 40, rest: 45 } }],
      ['an unknown include', { pool: [entry('Hammer Curl', { include: 'sometimes' as 'auto' })] }],
      ['zero sets', { pool: [entry('Hammer Curl', { sets: 0 })] }],
      ['a percent over 100', { pool: [entry('Hammer Curl', { percent: 120 })] }],
      ['a primitive pool entry', { pool: ['Hammer Curl'] }],
      ['an unknown pool field', { pool: [{ ...entry('Hammer Curl'), note: 'x' }] }],
      ['an unknown block field', { status: 'active' }],
      ['a version, which the API sets', { version: 1 }],
      ['an oversized pool', { pool: Array.from({ length: 21 }, (_, i) => entry(`Lift ${i}`)) }],
      ['an unknown deload choice', { deload: 'half' }],
      ['a null deload choice', { deload: null }],
    ])('rejects a block with %s', async (_label, overrides) => {
      expect((await user.create(blockBody(overrides))).statusCode).toBe(400);
    });

    it('rejects a pool that lists a lift twice, on create and update (#1076)', async () => {
      const twice = [entry('Hammer Curl'), entry('Hammer Curl', { sets: 2 })];
      expect((await user.create(blockBody({ series: 'dup-create', pool: twice }))).statusCode).toBe(400);

      const created = (await user.create(blockBody({ series: 'dup-update' }))).json() as FocusBlockResponse;
      const url = `/focus/blocks/${created.id}?today=${TODAY}`;
      expect((await user.inject('PATCH', url, { pool: twice })).statusCode).toBe(400);

      // Names compare case-sensitively, as picks and trims do, and distinct lifts still pass.
      const distinct = [entry('Hammer Curl'), entry('hammer curl'), entry('Incline DB Curl')];
      const updated = await user.inject('PATCH', url, { pool: distinct });
      expect(updated.statusCode).toBe(200);
      expect((updated.json() as FocusBlockResponse).pool.map((e) => e.lift)).toEqual([
        'Hammer Curl',
        'hammer curl',
        'Incline DB Curl',
      ]);
      expect((await user.create(blockBody({ series: 'dup-distinct', pool: distinct }))).statusCode).toBe(201);
    });

    it('rejects a rule substitute that is not another lift in the pool, and stores a valid one (#2539)', async () => {
      const rule = (ruleInstead: string) =>
        entry('Hammer Curl', { include: 'rule', ruleLift: 'Bench Press', ruleInstead });
      const others = [entry('Incline DB Curl')];

      for (const bad of ['Preacher Curl', 'Hammer Curl']) {
        const created = await user.create(blockBody({ series: `sub-bad-${bad}`, pool: [rule(bad), ...others] }));
        expect(created.statusCode).toBe(400);
        expect(JSON.stringify(created.json())).toContain('ruleInstead');
      }

      const made = (await user.create(blockBody({ series: 'sub-ok' }))).json() as FocusBlockResponse;
      const url = `/focus/blocks/${made.id}?today=${TODAY}`;
      expect((await user.inject('PATCH', url, { pool: [rule('Preacher Curl'), ...others] })).statusCode).toBe(400);

      const updated = await user.inject('PATCH', url, { pool: [rule('Incline DB Curl'), ...others] });
      expect(updated.statusCode).toBe(200);
      const read = (await user.list()).find((block) => block.id === made.id);
      expect(read?.pool[0]?.ruleInstead).toBe('Incline DB Curl');

      // An empty substitute means skip, and is accepted.
      expect((await user.inject('PATCH', url, { pool: [rule(''), ...others] })).statusCode).toBe(200);
      // Core reads a substitute only on a rule lift, so a stale one left on another lift doesn't
      // block the save.
      const stale = entry('Hammer Curl', { ruleLift: 'Bench Press', ruleInstead: 'Preacher Curl' });
      expect((await user.inject('PATCH', url, { pool: [stale, ...others] })).statusCode).toBe(200);
    });

    it('stores a pool lift’s style and rejects one core cannot plan (#2540)', async () => {
      const made = (await user.create(blockBody({ series: 'style' }))).json() as FocusBlockResponse;
      const url = `/focus/blocks/${made.id}?today=${TODAY}`;
      const unknownStyle: Record<string, unknown> = { ...entry('Hammer Curl'), style: 'five_by_five' };
      const bad = await user.inject('PATCH', url, { pool: [unknownStyle] });
      expect(bad.statusCode).toBe(400);
      expect(JSON.stringify(bad.json())).toContain('style');

      // Saved with other sets, as a caller other than the setup page could: the style's are kept.
      const saved = await user.inject('PATCH', url, { pool: [entry('Hammer Curl', { style: 'ten_by_ten', sets: 5, repsLow: 8 })] });
      expect(saved.statusCode).toBe(200);
      const read = (await user.list()).find((block) => block.id === made.id);
      expect(read?.pool[0]).toMatchObject({ style: 'ten_by_ten', sets: 10, repsLow: 10, repsHigh: 10 });
    });

    it('starts a 5/3/1 wave lift’s wave on the day it is put on the wave, and keeps it (#2570)', async () => {
      const made = (await user.create(blockBody({ series: 'wave' }))).json() as FocusBlockResponse;
      const patch = (today: string, style: string, waveStart?: string) =>
        user.inject('PATCH', `/focus/blocks/${made.id}?today=${today}`, {
          pool: [{ ...entry('Hammer Curl', { trainingMax: 60 }), style, ...(waveStart ? { waveStart } : {}) }],
        });
      const stored = async () => (await user.list()).find((block) => block.id === made.id)?.pool[0];

      // A start the client sends is replaced: the wave starts on the day of the save.
      expect((await patch(TODAY, 'wave_531', '2020-01-06')).statusCode).toBe(200);
      expect(await stored()).toMatchObject({ style: 'wave_531', waveStart: TODAY, sets: 3, repsLow: 5, repsHigh: 5 });

      // A later save keeps it, so the wave runs on.
      expect((await patch('2026-12-31', 'wave_531', '2026-12-31')).statusCode).toBe(200);
      expect((await stored())?.waveStart).toBe(TODAY);

      // Off the wave it has none; back on, it starts again.
      expect((await patch('2026-12-31', 'ten_by_ten', TODAY)).statusCode).toBe(200);
      expect((await stored())?.waveStart).toBeUndefined();
      expect((await patch('2026-12-31', 'wave_531')).statusCode).toBe(200);
      expect((await stored())?.waveStart).toBe('2026-12-31');
    });

    it('keeps the wave of a block queued to follow another, and starts a later block’s on its start (#2570)', async () => {
      const pool = [{ ...entry('Hammer Curl', { trainingMax: 60 }), style: 'wave_531' }];
      const first = (await user.create(blockBody({ series: 'waves', pool }))).json() as FocusBlockResponse;
      expect(first.pool[0]?.waveStart).toBe(TODAY);

      // Queued from the calendar with the block's pool: the wave runs on, not from the day queued.
      const next = await user.create(blockBody({ series: 'waves', start: '2027-01-01', pool }));
      expect(next.statusCode).toBe(201);
      expect((next.json() as FocusBlockResponse).pool[0]?.waveStart).toBe(TODAY);

      // A new block that starts later starts its wave when it does.
      const later = await user.create(blockBody({ series: 'later', start: '2027-01-01', pool }));
      expect((later.json() as FocusBlockResponse).pool[0]?.waveStart).toBe('2027-01-01');
    });

    it('rejects a null on an update field that takes no null', async () => {
      const created = (await user.create(blockBody())).json() as FocusBlockResponse;
      const res = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { area: null });
      expect(res.statusCode).toBe(400);
    });

    it.each([['an unknown', 'half'], ['a null', null]])('rejects %s deload choice on update (#2234)', async (_label, deload) => {
      const created = (await user.create(blockBody({ series: `deload-${String(deload)}` }))).json() as FocusBlockResponse;
      const res = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { deload });
      expect(res.statusCode).toBe(400);
      expect((await user.list()).find((block) => block.id === created.id)?.deload).toBe('none');
    });

    it.each([
      ['zero', 0],
      ['a fraction', 1.5],
      ['a string', '1'],
      ['null', null],
    ])('rejects an update whose version is %s', async (_label, version) => {
      const created = (await user.create(blockBody({ series: `version-${String(version)}` }))).json() as FocusBlockResponse;
      const res = await user.inject('PATCH', `/focus/blocks/${created.id}?today=${TODAY}`, { selection: 'fixed', version });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('auto-roll successors', () => {
    const user = as('focus-e2e-rollover');
    let predecessorId = '';

    it('creates the successor of an ended auto-roll block on read, once', async () => {
      const created = (
        await user.create(
          blockBody({ area: 'Chest', start: '2026-07-01', onEnd: 'autoroll', nextArea: 'Back', pool: [entry('Cable Fly')] }),
        )
      ).json() as FocusBlockResponse;
      predecessorId = created.id;

      const list = await user.list();
      expect(list).toHaveLength(2);
      const successor = list.find((block) => block.id !== predecessorId);
      expect(successor).toMatchObject({
        series: created.series,
        area: 'Back',
        start: '2026-10-01',
        status: 'active',
        onEnd: 'prompt',
        nextArea: null,
        pool: defaultFocusPool('Back'),
      });
      expect(successor?.id).toMatch(/^[0-9a-f-]{36}$/);

      // A second read finds the successor stored and creates nothing more.
      expect((await user.list()).map((block) => block.id).sort()).toEqual(list.map((block) => block.id).sort());
    });

    // #2580: the same target again copies the block's pool, and a later pool edit follows it.
    it('rolls into the same area with the block’s pool, and carries a pool edit made after it was stored', async () => {
      const same = as('focus-e2e-rollover-same');
      const block = (
        await same.create(
          blockBody({
            area: 'Biceps',
            period: 'monthly',
            start: '2026-10-01',
            onEnd: 'autoroll',
            nextArea: 'Biceps',
            pool: [entry('Hammer Curl', { trainingMax: 50 })],
          }),
        )
      ).json() as FocusBlockResponse;
      // Queued from Nov 1, so the block's edits still reach it.
      const successorOf = async () => (await same.list()).find((other) => other.id !== block.id);
      expect(await successorOf()).toMatchObject({ area: 'Biceps', status: 'queued', pool: block.pool });

      // Mid-block, after the successor was stored: Hammer Curl goes on the wave, Spider Curl joins.
      const [hammer] = block.pool;
      const pool = [{ ...hammer, style: 'wave_531', trainingMax: 55 }, entry('Spider Curl')];
      expect((await same.inject('PATCH', `/focus/blocks/${block.id}?today=${TODAY}`, { pool })).statusCode).toBe(200);
      const saved = (await same.list()).find((other) => other.id === block.id);
      expect(saved?.pool).toEqual([
        expect.objectContaining({ lift: 'Hammer Curl', style: 'wave_531', waveStart: TODAY, trainingMax: 55 }),
        expect.objectContaining({ lift: 'Spider Curl' }),
      ]);
      expect((await successorOf())?.pool).toEqual(saved?.pool);
    });

    it('declines a successor on delete, so the next read does not recreate it', async () => {
      const successor = (await user.list()).find((block) => block.id !== predecessorId);
      expect((await user.inject('DELETE', `/focus/blocks/${successor?.id}`)).statusCode).toBe(204);
      const list = await user.list();
      expect(list.map((block) => block.id)).toEqual([predecessorId]);
      expect(list[0]?.onEnd).toBe('prompt');
    });

    it('declines the roll when a user-queued block that covered it mid-month is deleted', async () => {
      const other = as('focus-e2e-rollover-midmonth');
      const october = (
        await other.create(
          blockBody({ period: 'monthly', start: '2026-10-01', onEnd: 'autoroll', nextArea: 'Core' }),
        )
      ).json() as FocusBlockResponse;
      // Custom-aligned from Nov 15: not nextStart (Nov 1), but it still covers the roll.
      const queued = (
        await other.create(blockBody({ series: october.series, align: 'custom', start: '2026-11-15', period: 'monthly' }))
      ).json() as FocusBlockResponse;
      expect((await other.list()).map((block) => block.id).sort()).toEqual([october.id, queued.id].sort());

      expect((await other.inject('DELETE', `/focus/blocks/${queued.id}`)).statusCode).toBe(204);
      const list = await other.list();
      expect(list.map((block) => block.id)).toEqual([october.id]);
      expect(list[0]?.onEnd).toBe('prompt');
    });

    it('leaves an auto-roll alone when the deleted block was not covering it', async () => {
      const other = as('focus-e2e-rollover-unrelated');
      const rolling = (
        await other.create(blockBody({ period: 'monthly', onEnd: 'autoroll', nextArea: 'Core' }))
      ).json() as FocusBlockResponse;
      const unrelated = (await other.create(blockBody({ area: 'Biceps' }))).json() as FocusBlockResponse;
      const successor = (await other.list()).find((block) => block.series === rolling.series && block.id !== rolling.id);
      expect(successor).toBeDefined();

      expect((await other.inject('DELETE', `/focus/blocks/${unrelated.id}`)).statusCode).toBe(204);
      const list = await other.list();
      expect(list.find((block) => block.id === rolling.id)?.onEnd).toBe('autoroll');
      expect(list.map((block) => block.id)).toContain(successor?.id);
    });

    // The proposal's example (#1213): Cable Curl, max 60 at 80% for 10. The block plans
    // 47.5 each session; its successor starts from 60 plus the user's increment.
    it.each([
      ['the default increment', null, 61.25],
      ["the user's increment", 2.5, 62.5],
    ])('raises a percent_wave max into the successor by %s', async (_label, increment, nextMax) => {
      const other = as(`focus-e2e-rollover-wave-${String(increment)}`);
      if (increment !== null) {
        expect((await other.inject('PATCH', '/users/me/settings', { defaultWeightIncrement: increment })).statusCode).toBe(200);
      }
      const curl = entry('Cable Curl', { trainingMax: 60, percent: 80, repsHigh: 10 });
      const biceps = (
        await other.create(
          blockBody({ area: 'Biceps', period: 'monthly', start: '2026-09-01', progression: 'percent_wave', onEnd: 'autoroll', nextArea: 'Biceps', pool: [curl] }),
        )
      ).json() as FocusBlockResponse;
      const successor = (await other.list()).find((block) => block.series === biceps.series && block.id !== biceps.id);
      expect(successor?.start).toBe('2026-10-01');
      // Rolling into the same area, it copies the block's pool (#2580).
      expect(successor?.pool).toEqual([{ ...curl, trainingMax: nextMax }]);
    });

    // The successor is stored on the first read after the block starts, so a max edited
    // mid-block has to follow it there, keeping any edit already made to the successor.
    it('carries a percent_wave max edited mid-block into the queued successor', async () => {
      const other = as('focus-e2e-rollover-wave-edit');
      const curl = entry('Cable Curl', { trainingMax: 40, percent: 80, repsHigh: 10 });
      const biceps = (
        await other.create(
          blockBody({ area: 'Biceps', period: 'monthly', start: '2026-10-01', progression: 'percent_wave', onEnd: 'autoroll', nextArea: 'Biceps', pool: [curl] }),
        )
      ).json() as FocusBlockResponse;
      const queued = () => other.list().then((list) => list.find((block) => block.series === biceps.series && block.id !== biceps.id));
      const created = await queued();
      expect(created).toMatchObject({ start: '2026-11-01', status: 'queued' });
      expect(created?.pool.find((e) => e.lift === 'Cable Curl')?.trainingMax).toBe(41.25);

      // The lifter raises the successor's own max by 5, then sets the running block's to 60.
      const ownEdit = (created?.pool ?? []).map((e) => (e.lift === 'Cable Curl' ? { ...e, trainingMax: 46.25 } : e));
      expect((await other.inject('PATCH', `/focus/blocks/${created?.id}?today=${TODAY}`, { pool: ownEdit })).statusCode).toBe(200);
      expect((await other.inject('PATCH', `/focus/blocks/${biceps.id}?today=${TODAY}`, { pool: [{ ...curl, trainingMax: 60 }] })).statusCode).toBe(200);

      const after = await queued();
      expect(after?.pool.find((e) => e.lift === 'Cable Curl')?.trainingMax).toBe(66.25);
      expect(after?.pool.filter((e) => e.lift !== 'Cable Curl')).toEqual(created?.pool.filter((e) => e.lift !== 'Cable Curl'));
    });

    // #1287: a page that read the successor before a max was carried into it sends the pool it
    // read. Saved, that would put the pre-carry max back, and nothing would carry it again.
    it('refuses a save of a successor read before a max was carried into it, so the carry stays', async () => {
      const other = as('focus-e2e-rollover-wave-stale');
      const curl = entry('Cable Curl', { trainingMax: 40, percent: 80, repsHigh: 10, sets: 3 });
      const biceps = (
        await other.create(
          blockBody({ area: 'Biceps', period: 'monthly', start: '2026-10-01', progression: 'percent_wave', onEnd: 'autoroll', nextArea: 'Biceps', pool: [curl] }),
        )
      ).json() as FocusBlockResponse;
      const queued = () => other.list().then((list) => list.find((block) => block.series === biceps.series && block.id !== biceps.id));
      const loaded = await queued();
      expect(loaded).toMatchObject({ status: 'queued', progression: 'percent_wave', version: 1 });
      expect(loaded?.pool.find((e) => e.lift === 'Cable Curl')?.trainingMax).toBe(41.25);

      // The running block's max goes from 40 to 60, which carries into the successor.
      expect((await other.inject('PATCH', `/focus/blocks/${biceps.id}?today=${TODAY}`, { pool: [{ ...curl, trainingMax: 60 }] })).statusCode).toBe(200);
      const carried = await queued();
      expect(carried?.pool.find((e) => e.lift === 'Cable Curl')?.trainingMax).toBe(61.25);
      expect(carried?.version).toBe(2);

      // The page then saves a sets edit to the successor, from the pool it read first.
      const fromLoaded = (pool: FocusPoolEntry[]) => pool.map((e) => (e.lift === 'Cable Curl' ? { ...e, sets: 5 } : e));
      const stale = await other.inject('PATCH', `/focus/blocks/${loaded?.id}?today=${TODAY}`, {
        pool: fromLoaded(loaded?.pool ?? []),
        version: loaded?.version,
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ code: FOCUS_BLOCK_STALE_CODE });
      expect(await queued()).toEqual(carried);

      // Made again from the block as it now reads, the edit saves and the carry stays.
      const retried = await other.inject('PATCH', `/focus/blocks/${carried?.id}?today=${TODAY}`, {
        pool: fromLoaded(carried?.pool ?? []),
        version: carried?.version,
      });
      expect(retried.statusCode).toBe(200);
      expect((retried.json() as FocusBlockResponse).pool.find((e) => e.lift === 'Cable Curl')).toMatchObject({ trainingMax: 61.25, sets: 5 });
    });

    // ADR-039, Amendment 4 (#1222): the successor is stored when the block starts, so its
    // settings follow later edits to the block while it is still queued.
    describe("a queued successor following its block's settings", () => {
      const setUp = async (name: string) => {
        const other = as(name);
        const october = (
          await other.create(blockBody({ area: 'Biceps', period: 'monthly', onEnd: 'autoroll', nextArea: 'Triceps' }))
        ).json() as FocusBlockResponse;
        const successor = () =>
          other.list().then((list) => list.find((block) => block.series === october.series && block.id !== october.id));
        const stored = await successor();
        expect(stored).toMatchObject({ start: '2026-11-01', status: 'queued', progression: 'double' });
        const patch = async (id: string | undefined, body: unknown) =>
          expect((await other.inject('PATCH', `/focus/blocks/${id}?today=${TODAY}`, body)).statusCode).toBe(200);
        return { october, stored, successor, patch };
      };

      it('copies a progression, selection, overlap, deload and timer edit into the successor', async () => {
        const { october, stored, successor, patch } = await setUp('focus-e2e-follow');
        await patch(october.id, {
          progression: 'percent_wave',
          selection: 'rotate',
          overlap: 'swap',
          deload: 'skip',
          timer: { prep: 10, set: 30, rest: 90 },
        });

        expect(await successor()).toEqual({
          ...stored,
          version: 2,
          progression: 'percent_wave',
          selection: 'rotate',
          overlap: 'swap',
          deload: 'skip',
          timer: { prep: 10, set: 30, rest: 90 },
        });
      });

      it('keeps what was already changed on the successor, field by field', async () => {
        const { october, stored, successor, patch } = await setUp('focus-e2e-follow-own-edits');
        await patch(stored?.id, { selection: 'fixed', timer: { prep: 10, set: 50, rest: 45 } });
        await patch(october.id, { progression: 'rpe', selection: 'rotate', timer: { prep: 15, set: 30, rest: 90 } });

        expect(await successor()).toMatchObject({
          progression: 'rpe',
          selection: 'fixed',
          // prep and rest were the block's, so they follow; set was the lifter's own.
          timer: { prep: 15, set: 50, rest: 90 },
        });
      });

      it("leaves the successor's area, next area, on-end and pool alone", async () => {
        const { october, stored, successor, patch } = await setUp('focus-e2e-follow-not');
        await patch(october.id, { area: 'Chest', nextArea: 'Back', onEnd: 'prompt', pool: [entry('Cable Fly')] });
        expect(await successor()).toEqual(stored);
      });

      it("doesn't give an area's successor a strength quality's selection and progression (#2306)", async () => {
        const { october, stored, successor, patch } = await setUp('focus-e2e-follow-quality');
        await patch(october.id, { area: 'Grip', ...focusSettingsFor('Grip') });
        expect(await successor()).toEqual(stored);
        await patch(october.id, { overlap: 'swap' });
        expect(await successor()).toMatchObject({ overlap: 'swap', selection: 'rules', progression: 'double' });
      });

      it('leaves a successor that has already started alone', async () => {
        const other = as('focus-e2e-follow-started');
        const july = (
          await other.create(blockBody({ area: 'Chest', start: '2026-07-01', onEnd: 'autoroll', nextArea: 'Back' }))
        ).json() as FocusBlockResponse;
        const active = () => other.list().then((list) => list.find((block) => block.series === july.series && block.id !== july.id));
        const stored = await active();
        expect(stored?.status).toBe('active');

        const res = await other.inject('PATCH', `/focus/blocks/${july.id}?today=${TODAY}`, { progression: 'rpe', selection: 'fixed' });
        expect(res.statusCode).toBe(200);
        expect(await active()).toEqual(stored);
      });
    });
  });

  describe('priority among blocks that have not ended', () => {
    const user = as('focus-e2e-priority');

    it('orders only blocks that have not ended, and numbers new ones below them', async () => {
      const ended = (
        await user.create(blockBody({ area: 'Chest', period: 'monthly', start: '2026-08-01', priority: 5 }))
      ).json() as FocusBlockResponse;
      const first = (await user.create(blockBody())).json() as FocusBlockResponse;
      // The ended block's priority 5 does not push new blocks down.
      expect(first.priority).toBe(1);
      const second = (await user.create(blockBody({ area: 'Biceps' }))).json() as FocusBlockResponse;
      expect(second.priority).toBe(2);

      const res = await user.inject('PUT', `/focus/blocks/order?today=${TODAY}`, { ids: [second.id, first.id] });
      expect(res.statusCode).toBe(200);
      const byId = new Map((res.json() as FocusBlockResponse[]).map((block) => [block.id, block.priority]));
      expect([byId.get(second.id), byId.get(first.id), byId.get(ended.id)]).toEqual([1, 2, 5]);

      const withEnded = await user.inject('PUT', `/focus/blocks/order?today=${TODAY}`, {
        ids: [ended.id, second.id, first.id],
      });
      expect(withEnded.statusCode).toBe(400);
    });

    it('rejects a priority outside its bound', async () => {
      expect((await user.create(blockBody({ priority: 1001 }))).statusCode).toBe(400);
    });
  });

  describe('daily focus guide', () => {
    const user = as('focus-e2e-settings');

    it('defaults, saves, and reads back the guide', async () => {
      expect((await user.inject('GET', '/focus/settings')).json()).toEqual(DEFAULT_FOCUS_BUDGET);
      const put = await user.inject('PUT', '/focus/settings', { sets: 12, minutes: 25 });
      expect(put.statusCode).toBe(200);
      expect(put.json()).toEqual({ sets: 12, minutes: 25 });
      expect((await user.inject('GET', '/focus/settings')).json()).toEqual({ sets: 12, minutes: 25 });
    });

    it.each([
      ['a negative value', { sets: -1, minutes: 20 }],
      ['a fraction', { sets: 9.5, minutes: 20 }],
      ['a missing value', { sets: 9 }],
    ])('rejects %s', async (_label, body) => {
      expect((await user.inject('PUT', '/focus/settings', body)).statusCode).toBe(400);
    });
  });

  describe('workout focus state', () => {
    const user = as('focus-e2e-state');
    const url = (workoutNum: number) => `/programs/${PROGRAM}/workouts/${workoutNum}/focus-state`;
    const saved: FocusDayState = {
      modes: { b1: 'pick' },
      picks: { b1: ['Hammer Curl'] },
      trims: { b2: ['Seated Calf Raise'] },
      placement: 'interleave',
      order: ['Squat', 'Hammer Curl'],
      dismissed: true,
    };

    it('reads the empty state before anything is saved', async () => {
      const res = await user.inject('GET', url(1));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(emptyFocusDayState());
    });

    it('saves per workout, and does not leak to another workout or user', async () => {
      const put = await user.inject('PUT', url(1), saved);
      expect(put.statusCode).toBe(200);
      expect(put.json()).toEqual(saved);
      expect((await user.inject('GET', url(1))).json()).toEqual(saved);
      expect((await user.inject('GET', url(2))).json()).toEqual(emptyFocusDayState());
      expect((await as('focus-e2e-state-other').inject('GET', url(1))).json()).toEqual(emptyFocusDayState());
    });

    it.each([
      ['an unknown mode', { ...saved, modes: { b1: 'sometimes' } }],
      ['a pick list that is not strings', { ...saved, picks: { b1: [1] } }],
      ['an array for trims', { ...saved, trims: ['x'] }],
      ['an unknown placement', { ...saved, placement: 'middle' }],
      ['a missing field', { modes: {}, picks: {}, trims: {}, placement: 'after', order: null }],
    ])('rejects %s', async (_label, body) => {
      expect((await user.inject('PUT', url(1), body)).statusCode).toBe(400);
    });

    it('400s on a workoutNum that is not a positive integer, or past the bound', async () => {
      expect((await user.inject('GET', url(0))).statusCode).toBe(400);
      // Above INT4: a 400 here, not a database error.
      expect((await user.inject('PUT', url(2147483648), emptyFocusDayState())).statusCode).toBe(400);
      expect((await user.inject('GET', url(1001))).statusCode).toBe(400);
      expect((await user.inject('GET', `/programs/${PROGRAM}/workouts/1.5/focus-state`)).statusCode).toBe(400);
    });
  });

  describe("a workout's focus plan", () => {
    const user = as('focus-e2e-plan');
    let plannedLifts: string[] = [];
    let calvesId = '';

    beforeAll(async () => {
      const workout = await user.inject('GET', `/programs/${PROGRAM}/workouts/1`);
      plannedLifts = (workout.json() as { lifts: { lift: string; planned: boolean }[] }).lifts
        .filter((lift) => lift.planned)
        .map((lift) => lift.lift);
      calvesId = ((await user.create(blockBody())).json() as FocusBlockResponse).id;
    });

    it("plans against the workout's own planned lifts, with prescriptions", async () => {
      expect(plannedLifts.length).toBeGreaterThan(0);
      const plan = await user.plan();
      expect(plan).toMatchObject({ program: PROGRAM, macrocycleNum: 1, workoutNum: 1, today: TODAY, plannedLifts });
      expect(plan.budget).toEqual(DEFAULT_FOCUS_BUDGET);
      expect(plan.groups).toHaveLength(1);
      const [group] = plan.groups;
      expect(group?.block.id).toBe(calvesId);
      expect(group?.overlap).toBeNull();
      expect(group?.items.map((item) => [item.lift, item.sets])).toEqual([
        ['Standing Calf Raise', 4],
        ['Seated Calf Raise', 3],
      ]);
      expect(group?.items[0]?.prescription).toEqual({
        progression: 'double',
        sets: 4,
        repsLow: 10,
        repsHigh: 12,
        weight: 25,
        lastReps: null,
        progressed: false,
      });
      expect(plan.sets).toBe(7);
      expect(plan.over).toBe(false);
    });

    it('leaves out blocks that are not active on the day', async () => {
      expect((await user.plan(1, '2027-01-01')).groups).toEqual([]);
    });

    it("applies the user's muscle overrides to overlap", async () => {
      const lift = plannedLifts[0] ?? '';
      const patched = await user.inject('PATCH', `/lifts/${encodeURIComponent(lift)}/metadata`, {
        muscleGroups: ['Calves'],
      });
      expect(patched.statusCode).toBe(200);
      const [group] = (await user.plan()).groups;
      expect(group?.overlap).toEqual({ lifts: [lift], mode: 'reduce' });
      expect(group?.items.map((item) => [item.lift, item.sets, item.reducedFrom])).toEqual([
        ['Standing Calf Raise', 3, 4],
        ['Seated Calf Raise', 2, 3],
      ]);
      await user.inject('PATCH', `/lifts/${encodeURIComponent(lift)}/metadata`, { muscleGroups: [] });
    });

    it('applies a legacy URL-encoded override row to its real lift name (#1017)', async () => {
      const lift = plannedLifts.find((name) => name.includes(' '));
      expect(lift).toBeDefined();
      const legacy = encodeURIComponent(lift ?? '');
      // Stored under the still-encoded name, as the lift editor did before #1017.
      const patched = await user.inject('PATCH', `/lifts/${encodeURIComponent(legacy)}/metadata`, {
        muscleGroups: ['Calves'],
      });
      expect((patched.json() as { lift: string }).lift).toBe(legacy);
      const [group] = (await user.plan()).groups;
      expect(group?.overlap).toEqual({ lifts: [lift], mode: 'reduce' });
      await user.inject('PATCH', `/lifts/${encodeURIComponent(legacy)}/metadata`, { muscleGroups: [] });
    });

    it('plans a rule lift\'s substitute in its place and reports what it replaced (#2539)', async () => {
      const before = (await user.list()).find((block) => block.id === calvesId)?.pool ?? [];
      const patched = await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        pool: [
          entry('Standing Calf Raise', { include: 'rule', ruleLift: plannedLifts[0] ?? '', ruleInstead: 'Seated Calf Raise' }),
          entry('Seated Calf Raise', { include: 'swap' }),
        ],
      });
      expect(patched.statusCode).toBe(200);
      const [group] = (await user.plan()).groups;
      expect(group?.items.map((item) => [item.lift, item.insteadOf])).toEqual([['Seated Calf Raise', 'Standing Calf Raise']]);
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, { pool: before });
    });

    it('plans a picked lift the pool lacks, and flags one that doesn’t train the area (#2702)', async () => {
      const put = await user.inject('PUT', `/programs/${PROGRAM}/workouts/1/focus-state`, {
        ...emptyFocusDayState(),
        modes: { [calvesId]: 'pick' },
        picks: { [calvesId]: ['Bench Press', 'Seated Calf Raise'] },
      });
      expect(put.statusCode).toBe(200);
      const [group] = (await user.plan()).groups;
      expect(group?.items.map((item) => [item.lift, item.sets, item.offTarget])).toEqual([
        ['Seated Calf Raise', 3, undefined],
        ['Bench Press', 3, true],
      ]);
      expect(group?.items[1]?.prescription).toMatchObject({ progression: 'double', sets: 3, repsLow: 10, repsHigh: 12 });
      await user.inject('PUT', `/programs/${PROGRAM}/workouts/1/focus-state`, emptyFocusDayState());
    });

    it('rounds a percent-of-training-max weight to the program increment', async () => {
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        progression: 'percent_wave',
        pool: [entry('Standing Calf Raise', { trainingMax: 251, percent: 60 })],
      });
      const spec = (await user.inject('GET', `/programs/${PROGRAM}/spec`)).json() as {
        week: number;
        offset: number;
        increment: number;
      }[];
      const increment = spec.find((row) => row.week === 1 && row.offset === 0)?.increment ?? NaN;
      const [group] = (await user.plan()).groups;
      // 251 × 60% = 150.6, rounded to a loadable plate combination.
      expect(group?.items[0]?.prescription).toEqual({
        progression: 'percent_wave',
        sets: 3,
        reps: 12,
        weight: MROUND(150.6, increment),
        percent: 60,
        trainingMax: 251,
      });
      expect(MROUND(150.6, increment)).not.toBe(150.6);
    });

    it("plans a style lift's sets from its training max, whatever the block's progression (#2540)", async () => {
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        progression: 'manual',
        pool: [entry('Standing Calf Raise', { style: 'reverse_pyramid', sets: 3, trainingMax: 200 })],
      });
      const spec = (await user.inject('GET', `/programs/${PROGRAM}/spec`)).json() as {
        week: number;
        offset: number;
        increment: number;
      }[];
      const increment = spec.find((row) => row.week === 1 && row.offset === 0)?.increment ?? NaN;
      const [group] = (await user.plan()).groups;
      expect(group?.items[0]?.prescription).toEqual({
        progression: 'style',
        style: 'reverse_pyramid',
        sets: 3,
        reps: [6, 6, 6],
        weights: [MROUND(200, increment), MROUND(180, increment), MROUND(160, increment)],
        amrapSet: 1,
        trainingMax: 200,
        lastReps: null,
        progressed: false,
      });
    });

    it("plans a 5/3/1 wave lift's week of the wave for the plan's day (#2570)", async () => {
      // Put on the wave on TODAY, so two weeks later is week 3: 5, 3 and 1 up to 95%.
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        pool: [entry('Standing Calf Raise', { style: 'wave_531', trainingMax: 200 })],
      });
      const prescription = (await user.plan(1, '2026-11-08')).groups[0]?.items[0]?.prescription;
      expect(prescription).toMatchObject({ style: 'wave_531', waveWeek: 3, reps: [5, 3, 1], amrapSet: 3, trainingMax: 200 });
      expect((await user.plan(1, TODAY)).groups[0]?.items[0]?.prescription).toMatchObject({ waveWeek: 1, reps: [5, 5, 5] });
    });

    it("plans a back-dated workout's wave week for the workout's own date, the week its sets count in (#2581)", async () => {
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        pool: [entry('Standing Calf Raise', { style: 'wave_531', trainingMax: 200 })],
      });
      // Logged on the first day of week 3 for a workout dated on the last day of week 2.
      const prescription = (await user.plan(1, '2026-11-08', '2026-11-07')).groups[0]?.items[0]?.prescription;
      expect(prescription).toMatchObject({ style: 'wave_531', waveWeek: 2, reps: [3, 3, 3], amrapSet: 3 });
      // A date that isn't one is refused.
      const bad = await user.inject('GET', `/programs/${PROGRAM}/workouts/1/focus?today=2026-11-08&date=2026-02-30`);
      expect(bad.statusCode).toBe(400);
    });

    // #2595: the raise is the lift's own, not the user's default increment (#2582 used that).
    it("says what a 5/3/1 wave lift's max plans from and rises by: the lift's raise (#2595)", async () => {
      const before = (await user.inject('GET', '/users/me/settings')).json() as { defaultWeightIncrement: number | null };
      expect((await user.inject('PATCH', '/users/me/settings', { defaultWeightIncrement: 1.25 })).statusCode).toBe(200);
      try {
        await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
          pool: [entry('Standing Calf Raise', { style: 'wave_531', trainingMax: 200 })],
        });
        // With none set, the default for the lift, not the user's 1.25: the catalog has no
        // "Standing Calf Raise", so it can't be placed as lower-body, and it rises by 5.
        expect((await user.plan(1, TODAY)).groups[0]?.items[0]?.prescription).toMatchObject({ waveMax: 200, waveRaise: 5 });
        const saved = await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
          pool: [entry('Standing Calf Raise', { style: 'wave_531', trainingMax: 200, waveRaise: 7.5 })],
        });
        expect(saved.statusCode).toBe(200);
        expect((saved.json() as { pool: Array<{ waveRaise?: number }> }).pool[0]?.waveRaise).toBe(7.5);
        expect((await user.plan(1, TODAY)).groups[0]?.items[0]?.prescription).toMatchObject({ waveRaise: 7.5 });
      } finally {
        // The rest of this describe block plans with the user's increment as it was.
        await user.inject('PATCH', '/users/me/settings', { defaultWeightIncrement: before.defaultWeightIncrement });
      }
    });

    it('refuses a wave raise below 2.5 or over the limit (#2595)', async () => {
      for (const waveRaise of [0, 1.25, -5, 51]) {
        const res = await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
          pool: [entry('Standing Calf Raise', { style: 'wave_531', trainingMax: 200, waveRaise })],
        });
        expect(res.statusCode).toBe(400);
      }
    });

    it('rotates by workout number, so a large pool cycles across weeks', async () => {
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        selection: 'rotate',
        progression: 'double',
        pool: [entry('A'), entry('B'), entry('C'), entry('D'), entry('E')],
      });
      const picks: string[] = [];
      for (const workoutNum of [1, 2, 3, 4, 5]) {
        picks.push((await user.plan(workoutNum)).groups[0]?.items[0]?.lift ?? '');
      }
      expect(picks).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it("applies the day's saved trims and suggests a trim when over the guide", async () => {
      await user.inject('PATCH', `/focus/blocks/${calvesId}?today=${TODAY}`, {
        selection: 'rules',
        pool: [entry('Standing Calf Raise', { sets: 4 }), entry('Seated Calf Raise', { sets: 4 })],
      });
      await user.inject('PUT', '/focus/settings', { sets: 6, minutes: 60 });
      const over = await user.plan();
      expect(over.over).toBe(true);
      expect(over.suggestion).toMatchObject({ blockId: calvesId, lift: 'Seated Calf Raise', sets: 4 });

      await user.inject('PUT', `/programs/${PROGRAM}/workouts/1/focus-state`, {
        ...emptyFocusDayState(),
        trims: { [calvesId]: ['Seated Calf Raise'] },
      });
      const trimmed = await user.plan();
      expect(trimmed.groups[0]?.trimmed).toEqual(['Seated Calf Raise']);
      expect(trimmed.sets).toBe(4);
      expect(trimmed.over).toBe(false);
      expect(trimmed.dayState.trims).toEqual({ [calvesId]: ['Seated Calf Raise'] });
    });

    it('400s on a workout past the program, and without today', async () => {
      expect((await user.inject('GET', `/programs/${PROGRAM}/workouts/9999/focus?today=${TODAY}`)).statusCode).toBe(400);
      expect((await user.inject('GET', `/programs/${PROGRAM}/workouts/1/focus`)).statusCode).toBe(400);
    });
  });

  // #2236: priority order across blocks.
  // spec: requirement-367
  describe("the focus page's week preview, by each workout's date (#3446)", () => {
    const user = as('focus-e2e-blocks-on');
    const planOn = async (blocksOn: string, today = '2026-10-29') => {
      const res = await user.inject('GET', `/programs/${PROGRAM}/workouts/2/focus?today=${today}&blocksOn=${blocksOn}`);
      expect(res.statusCode).toBe(200);
      return res.json() as FocusDayPlanResponse;
    };

    beforeAll(async () => {
      // October's calves, ending on a Saturday, and November's back, queued to start the day after.
      expect((await user.create(blockBody({ period: 'monthly' }), '2026-10-29')).statusCode).toBe(201);
      const back = blockBody({ area: 'Back', period: 'monthly', align: 'custom', start: '2026-11-01', pool: [entry('Face Pull')] });
      expect((await user.create(back, '2026-10-29')).statusCode).toBe(201);
    });

    it("plans the blocks running on the workout's date: an ended block leaves it, a queued one joins it", async () => {
      expect((await planOn('2026-10-30')).groups.map((group) => group.block.area)).toEqual(['Calves']);
      const later = await planOn('2026-11-02');
      expect(later.groups.map((group) => group.block.area)).toEqual(['Back']);
      expect(later.groups.flatMap((group) => group.items.map((item) => item.lift))).toEqual(['Face Pull']);
      // Still the lifter's day, and nothing was rolled over or stored for the later date.
      expect(later.today).toBe('2026-10-29');
      expect((await user.list('2026-10-29')).map((block) => block.area).sort()).toEqual(['Back', 'Calves']);
    });

    it('plans today’s blocks without it, as a workout’s own screen asks', async () => {
      const res = await user.inject('GET', `/programs/${PROGRAM}/workouts/2/focus?today=2026-10-29`);
      expect((res.json() as FocusDayPlanResponse).groups.map((group) => group.block.area)).toEqual(['Calves']);
    });

    it('refuses a blocksOn that isn’t a date', async () => {
      const bad = await user.inject('GET', `/programs/${PROGRAM}/workouts/2/focus?today=2026-10-29&blocksOn=2026-02-30`);
      expect(bad.statusCode).toBe(400);
    });
  });

  describe('two active blocks over the guide', () => {
    const user = as('focus-e2e-two-blocks');
    let calvesId = '';
    let bicepsId = '';

    // `anyway` keeps the day's planned lifts from changing either block's sets.
    beforeAll(async () => {
      calvesId = ((await user.create(blockBody({ overlap: 'anyway' }))).json() as FocusBlockResponse).id;
      const biceps = blockBody({ area: 'Biceps', overlap: 'anyway', pool: [entry('Hammer Curl'), entry('Incline DB Curl')] });
      bicepsId = ((await user.create(biceps)).json() as FocusBlockResponse).id;
      expect((await user.inject('PUT', '/focus/settings', { sets: 6, minutes: 60 })).statusCode).toBe(200);
    });
    const prioritize = async (...ids: string[]) => {
      expect((await user.inject('PUT', `/focus/blocks/order?today=${TODAY}`, { ids })).statusCode).toBe(200);
    };
    const trim = async (trims: Record<string, string[]>) => {
      const url = `/programs/${PROGRAM}/workouts/1/focus-state`;
      expect((await user.inject('PUT', url, { ...emptyFocusDayState(), trims })).statusCode).toBe(200);
    };
    const areas = (plan: FocusDayPlanResponse) => plan.groups.map((group) => group.block.area);

    it("plans the higher-priority block first and suggests trimming the lower one's last lift", async () => {
      await trim({});
      await prioritize(calvesId, bicepsId);
      const plan = await user.plan();
      expect(areas(plan)).toEqual(['Calves', 'Biceps']);
      expect(plan).toMatchObject({ sets: 13, over: true });
      expect(plan.suggestion).toMatchObject({ blockId: bicepsId, lift: 'Incline DB Curl', sets: 10 });
    });

    it('follows a change of priority', async () => {
      await trim({});
      await prioritize(bicepsId, calvesId);
      const plan = await user.plan();
      expect(areas(plan)).toEqual(['Biceps', 'Calves']);
      expect(plan.suggestion).toMatchObject({ blockId: calvesId, lift: 'Seated Calf Raise', sets: 10 });
    });

    it('turns to the higher-priority block only once the lower one has no lifts left', async () => {
      await prioritize(calvesId, bicepsId);
      await trim({ [bicepsId]: ['Incline DB Curl'] });
      expect((await user.plan()).suggestion).toMatchObject({ blockId: bicepsId, lift: 'Hammer Curl', sets: 7 });

      await trim({ [bicepsId]: ['Incline DB Curl', 'Hammer Curl'] });
      const plan = await user.plan();
      expect(plan).toMatchObject({ sets: 7, over: true });
      expect(plan.suggestion).toMatchObject({ blockId: calvesId, lift: 'Seated Calf Raise', sets: 4 });
    });
  });

  // #2236: blocks and the guide belong to the lifter; a workout's focus state, to its macrocycle.
  describe('across macrocycles and programs', () => {
    const OTHER_PROGRAM = '531-bbb';
    const GUIDE = { sets: 5, minutes: 30 };
    const stateUrl = `/programs/${PROGRAM}/workouts/1/focus-state`;

    /** A lifter in macrocycle 1 of PROGRAM, with a Calves block, a guide and workout 1's trim saved. */
    async function lifter(name: string) {
      const user = as(name);
      const init = await user.inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-09-07' });
      expect(init.statusCode).toBe(201);
      const block = (await user.create(blockBody({ overlap: 'anyway' }))).json() as FocusBlockResponse;
      expect((await user.inject('PUT', '/focus/settings', GUIDE)).statusCode).toBe(200);
      const state: FocusDayState = { ...emptyFocusDayState(), trims: { [block.id]: ['Seated Calf Raise'] } };
      expect((await user.inject('PUT', stateUrl, state)).statusCode).toBe(200);
      expect((await user.plan()).groups[0]?.trimmed).toEqual(['Seated Calf Raise']);
      return { user, block };
    }

    it('keeps the blocks, guide and workout plan through the next macrocycle and a program switch', async () => {
      const { user, block } = await lifter('focus-e2e-carry');
      const planned = {
        budget: GUIDE,
        // The trim was for macrocycle 1's workout, so both lifts are back.
        dayState: emptyFocusDayState(),
        groups: [{ block: { id: block.id }, items: [{ lift: 'Standing Calf Raise' }, { lift: 'Seated Calf Raise' }] }],
        sets: 7,
        over: true,
      };

      const next = await user.inject('POST', '/macrocycles/next', {
        fromProgram: PROGRAM,
        program: PROGRAM,
        macrocycleDate: TODAY,
        expectedMacrocycleNum: 1,
      });
      expect(next.statusCode).toBe(201);
      expect(await user.plan()).toMatchObject({ program: PROGRAM, macrocycleNum: 2, ...planned });

      const switched = await user.inject('POST', `/programs/${OTHER_PROGRAM}/switch`);
      expect(switched.statusCode).toBe(200);
      expect(switched.json()).toEqual({ activeProgram: OTHER_PROGRAM, macrocycleNum: 1 });
      const plan = await user.inject('GET', `/programs/${OTHER_PROGRAM}/workouts/1/focus?today=${TODAY}`);
      expect(plan.statusCode).toBe(200);
      expect(plan.json()).toMatchObject({ program: OTHER_PROGRAM, macrocycleNum: 1, ...planned });

      expect(await user.list()).toEqual([block]);
      expect((await user.inject('GET', '/focus/settings')).json()).toEqual(GUIDE);
    });

    it('clears the workout focus state, and only that, when the current macrocycle is deleted', async () => {
      const { user, block } = await lifter('focus-e2e-delete-macrocycle');
      expect((await user.inject('DELETE', `/programs/${PROGRAM}/macrocycles/current`)).statusCode).toBe(204);

      // The next macrocycle takes number 1 again, so state left behind would show on its workout 1.
      const init = await user.inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: '2026-10-05' });
      expect(init.statusCode).toBe(201);
      expect((await user.inject('GET', stateUrl)).json()).toEqual(emptyFocusDayState());
      expect(await user.plan()).toMatchObject({ macrocycleNum: 1, groups: [{ block: { id: block.id }, trimmed: [] }] });
      expect(await user.list()).toEqual([block]);
      expect((await user.inject('GET', '/focus/settings')).json()).toEqual(GUIDE);
    });
  });

  // #2234: Boring But Big's week 4 is a deload week; with four workouts a week, workout 13 is
  // its first day and workout 1 is a training week's.
  describe('the deload choice', () => {
    const user = as('focus-e2e-deload');
    const BBB = '531-bbb';
    const DELOAD_WORKOUT = 13;
    const bbbPlan = async (workoutNum: number) => {
      const res = await user.inject('GET', `/programs/${BBB}/workouts/${workoutNum}/focus?today=${TODAY}`);
      expect(res.statusCode).toBe(200);
      return res.json() as FocusDayPlanResponse;
    };
    // Each test sets the choice it needs, so they share only this block and run in any order.
    let id = '';
    let omitted: FocusBlockResponse;
    let created: FocusBlockResponse;
    beforeAll(async () => {
      omitted = (await user.create(blockBody({ series: 'deload-default' }))).json() as FocusBlockResponse;
      await user.inject('DELETE', `/focus/blocks/${omitted.id}`);
      const res = await user.create(blockBody({ deload: 'reduce' }));
      expect(res.statusCode).toBe(201);
      created = res.json() as FocusBlockResponse;
      id = created.id;
    });
    const setChoice = async (deload: string) => {
      const res = await user.inject('PATCH', `/focus/blocks/${id}?today=${TODAY}`, { deload });
      expect(res.statusCode).toBe(200);
    };

    it('defaults to none, and creates, reads and updates a choice', async () => {
      expect(omitted.deload).toBe('none');
      expect(created.deload).toBe('reduce');
      await setChoice('reduce');
      expect((await user.list()).find((block) => block.id === id)?.deload).toBe('reduce');

      const updated = await user.inject('PATCH', `/focus/blocks/${id}?today=${TODAY}`, { deload: 'skip' });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ deload: 'skip', overlap: 'reduce' });
      expect((await user.list()).find((block) => block.id === id)?.deload).toBe('skip');
    });

    it('plans fewer sets per lift under reduce in a deload week', async () => {
      await setChoice('reduce');
      const plan = await bbbPlan(DELOAD_WORKOUT);
      const [group] = plan.groups;
      expect(group?.deload).toBe('reduce');
      expect(group?.items.map((item) => [item.lift, item.sets, item.deloadFrom, item.prescription.sets])).toEqual([
        ['Standing Calf Raise', 2, 4, 2],
        ['Seated Calf Raise', 2, 3, 2],
      ]);
      expect(plan.sets).toBe(4);
    });

    it('plans no focus work under skip in a deload week, listing why', async () => {
      await setChoice('skip');
      const plan = await bbbPlan(DELOAD_WORKOUT);
      const [group] = plan.groups;
      expect(group?.deload).toBe('skip');
      expect(group?.items).toEqual([]);
      expect(group?.skipped).toEqual([
        { lift: 'Standing Calf Raise', reason: 'deload', detail: '' },
        { lift: 'Seated Calf Raise', reason: 'deload', detail: '' },
      ]);
      expect(plan.sets).toBe(0);
    });

    it('plans as today under none in a deload week', async () => {
      await setChoice('none');
      const [group] = (await bbbPlan(DELOAD_WORKOUT)).groups;
      expect(group?.deload).toBe('none');
      expect(group?.skipped).toEqual([]);
      expect(group?.items.map((item) => [item.lift, item.sets, item.deloadFrom])).toEqual([
        ['Standing Calf Raise', 4, undefined],
        ['Seated Calf Raise', 3, undefined],
      ]);
    });

    it('leaves a training week alone whatever the choice', async () => {
      await setChoice('skip');
      const [group] = (await bbbPlan(1)).groups;
      expect(group?.deload).toBeNull();
      expect(group?.items.map((item) => item.sets)).toEqual([4, 3]);
    });
  });

  describe('focus block summary', () => {
    const user = as('focus-e2e-summary');
    // Macrocycle 1 has to exist to take sets (ADR-042).
    beforeAll(async () => {
      expect((await user.inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, {})).statusCode).toBe(201);
    });
    const log =(date: string, lift: string, weight: number, reps: number, setNum = 1) =>
      user.inject('POST', `/programs/${PROGRAM}/lift-records`, {
        macrocycleNum: 1,
        workoutNum: 1,
        date,
        lift,
        setNum,
        weight,
        reps,
      });

    it('totals pool-lift sets inside the range, with PRs against earlier bests', async () => {
      for (const res of [
        await log('2026-09-15', 'Hammer Curl', 30, 12),
        await log('2026-10-05', 'Hammer Curl', 35, 10),
        await log('2026-10-05', 'Hammer Curl', 35, 9, 2),
        await log('2026-10-12', 'Incline DB Curl', 20, 12),
        await log('2026-10-12', 'Squat', 300, 5),
        await log('2026-11-02', 'Hammer Curl', 40, 8),
      ]) {
        expect(res.statusCode).toBe(201);
      }
      const block = (
        await user.create(
          blockBody({
            area: 'Biceps',
            period: 'monthly',
            pool: [entry('Hammer Curl'), entry('Incline DB Curl')],
          }),
        )
      ).json() as FocusBlockResponse;

      const res = await user.inject('GET', `/focus/blocks/${block.id}/summary`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual<FocusBlockSummaryResponse>({
        blockId: block.id,
        rangeStart: '2026-10-01',
        rangeEnd: '2026-10-31',
        sessions: 2,
        sets: 3,
        volume: 35 * 10 + 35 * 9 + 20 * 12,
        prs: [{ lift: 'Hammer Curl', weight: 35, reps: 10, previousWeight: 30, previousReps: 12 }],
      });
    });

    it("counts a custom lift's records stored under its id", async () => {
      const custom = await user.inject('POST', '/lifts/custom', { name: 'Drag Curl', classification: 'accessory' });
      expect(custom.statusCode).toBe(201);
      const { id } = custom.json() as { id: string };
      expect((await log('2026-10-20', id, 25, 10)).statusCode).toBe(201);
      const block = (
        await user.create(blockBody({ area: 'Biceps', period: 'monthly', series: 'drag', pool: [entry('Drag Curl')] }))
      ).json() as FocusBlockResponse;
      const summary = (await user.inject('GET', `/focus/blocks/${block.id}/summary`)).json() as FocusBlockSummaryResponse;
      expect(summary).toMatchObject({ sessions: 1, sets: 1, volume: 250 });
    });
  });

  describe('double progression from logged sets (#1221)', () => {
    const user = as('focus-e2e-double');
    const lift = 'Standing Calf Raise';
    let blockId = '';
    let increment = NaN;

    beforeAll(async () => {
      // Macrocycle 1 has to exist to take sets (ADR-042).
      expect((await user.inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, {})).statusCode).toBe(201);
      // Workout 1's focus plan bumps by its program day's increment.
      const spec = (await user.inject('GET', `/programs/${PROGRAM}/spec`)).json() as {
        week: number;
        offset: number;
        increment: number;
      }[];
      increment = spec.find((row) => row.week === 1 && row.offset === 0)?.increment ?? NaN;
      expect(increment).toBeGreaterThan(0);
      blockId = ((await user.create(blockBody({ pool: [entry(lift)] }))).json() as FocusBlockResponse).id;
    });

    const logSession = async (workoutNum: number, date: string, weight: number, reps: number[]) => {
      for (const [index, setReps] of reps.entries()) {
        const res = await user.inject('POST', `/programs/${PROGRAM}/lift-records`, {
          macrocycleNum: 1,
          workoutNum,
          date,
          lift,
          setNum: index + 1,
          weight,
          reps: setReps,
        });
        expect(res.statusCode).toBe(201);
      }
    };
    // Workout 1's plan: the sessions are logged in later workouts, as its own sets never move it (#2439).
    const prescription = async (today = TODAY) => (await user.plan(1, today)).groups[0]?.items[0]?.prescription;

    it('plans the weight plus the increment once every set hit repsHigh, and stores the session', async () => {
      await logSession(2, '2026-10-20', 25, [12, 12, 12]);
      expect(await prescription()).toEqual({
        progression: 'double',
        sets: 3,
        repsLow: 10,
        repsHigh: 12,
        weight: 25 + increment,
        lastReps: [12, 12, 12],
        progressed: true,
      });
      const stored = (await user.list()).find((block) => block.id === blockId);
      expect(stored?.pool[0]).toMatchObject({ weight: 25, lastReps: [12, 12, 12], lastDate: '2026-10-20' });
    });

    it('holds the new weight after a session at it below repsHigh', async () => {
      await logSession(3, '2026-10-22', 25 + increment, [10, 9, 9]);
      expect(await prescription()).toMatchObject({ weight: 25 + increment, lastReps: [10, 9, 9], progressed: false });
    });

    it("doesn't move today's plan for sets logged today", async () => {
      await logSession(4, TODAY, 25 + increment, [12, 12, 12]);
      expect(await prescription()).toMatchObject({ weight: 25 + increment, lastReps: [10, 9, 9], progressed: false });
    });

    it("records today's sets the next day, and keeps a weight edited after them without their reps", async () => {
      const tomorrow = '2026-10-26';
      expect(await prescription(tomorrow)).toMatchObject({ weight: 25 + 2 * increment, progressed: true });
      // The setup page sends the entry back whole, recorded reps included.
      const [stored] = (await user.list(tomorrow)).find((block) => block.id === blockId)?.pool ?? [];
      const patched = await user.inject('PATCH', `/focus/blocks/${blockId}?today=${tomorrow}`, {
        pool: [{ ...stored, weight: 40 }],
      });
      expect(patched.statusCode).toBe(200);
      expect(await prescription(tomorrow)).toMatchObject({ weight: 40, lastReps: null, progressed: false });
    });
  });

  // Three lifts on three days a week line up, and the third day plans Overhead Press itself.
  it("moves a quality's rotation on each week, so a lift isn't stuck on the day that plans it (#2477)", async () => {
    const user = as('focus-e2e-rotation');
    const pool = defaultFocusPool('Maximal strength');
    const body = blockBody({ area: 'Maximal strength', ...focusSettingsFor('Maximal strength'), pool });
    expect((await user.create(body)).statusCode).toBe(201);
    const lift = async (workoutNum: number) => {
      const res = await user.inject('GET', `/programs/leangains/workouts/${workoutNum}/focus?today=${TODAY}`);
      expect(res.statusCode).toBe(200);
      return (res.json() as FocusDayPlanResponse).groups[0]?.items.map((item) => item.lift);
    };
    expect(await lift(2)).toEqual(['Deadlift']);
    expect(await lift(5)).toEqual(['Overhead Press']);
  });

  // The program plans Deadlift too, at its own weight, on days the block's rule keeps it out.
  describe("a strength quality's lift that the program also plans (#2477)", () => {
    const user = as('focus-e2e-program-lift');
    const DAYS = [1, 2, 3, 4];
    const WEEK = DAYS.length;
    let blockId = '';
    let programDay = 0;
    let otherDays: number[] = [];
    let noPressDay = 0;

    const log = async (workoutNum: number, date: string, weight: number, reps: number, lift = 'Deadlift') => {
      const body = { macrocycleNum: 1, workoutNum, date, lift, setNum: 1, weight, reps };
      expect((await user.inject('POST', `/programs/${PROGRAM}/lift-records`, body)).statusCode).toBe(201);
    };
    const deadlift = async () => {
      // A plan read records the sessions due.
      await user.plan(programDay);
      const stored = (await user.list()).find((block) => block.id === blockId);
      return stored?.pool.find((candidate) => candidate.lift === 'Deadlift');
    };
    const summary = async () =>
      (await user.inject('GET', `/focus/blocks/${blockId}/summary`)).json() as FocusBlockSummaryResponse;

    beforeAll(async () => {
      expect((await user.inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, {})).statusCode).toBe(201);
      const pool = defaultFocusPool('Maximal strength').map((candidate) =>
        candidate.lift === 'Deadlift' ? { ...candidate, weight: 155 } : candidate,
      );
      const body = blockBody({ area: 'Maximal strength', ...focusSettingsFor('Maximal strength'), pool });
      blockId = ((await user.create(body)).json() as FocusBlockResponse).id;
      const planned = await Promise.all(DAYS.map(async (day) => [day, (await user.plan(day)).plannedLifts] as const));
      programDay = planned.find(([, lifts]) => lifts.includes('Deadlift'))?.[0] ?? 0;
      otherDays = planned.filter(([, lifts]) => !lifts.includes('Deadlift')).map(([day]) => day);
      noPressDay = planned.find(([day, lifts]) => day !== programDay && !lifts.includes('Overhead Press'))?.[0] ?? 0;
      expect(programDay).toBeGreaterThan(0);
      expect(noPressDay).toBeGreaterThan(0);
      expect(otherDays.length).toBeGreaterThan(1);
    });

    it("keeps its weight and totals through the program's sets, and takes its own", async () => {
      // Logged in the next week's same day, as the planned workout's own sets never count.
      await log(programDay + WEEK, '2026-10-20', 340, 7);
      expect(await deadlift()).toMatchObject({ weight: 155 });
      expect((await deadlift())?.lastReps).toBeUndefined();
      expect(await summary()).toMatchObject({ sessions: 0, sets: 0, volume: 0, prs: [] });

      await log(otherDays[0] as number, '2026-10-21', 160, 5);
      expect(await deadlift()).toMatchObject({ weight: 160, lastReps: [5], lastDate: '2026-10-21' });
      expect(await summary()).toMatchObject({ sessions: 1, sets: 1, volume: 800 });
    });

    it('counts a lift added to a workout as planned there', async () => {
      const day = otherDays[1] as number;
      const url = `/programs/${PROGRAM}/macrocycles/1/workouts/${day}/lift-overrides`;
      expect((await user.inject('POST', url, { action: 'add', lift: 'Deadlift' })).statusCode).toBe(201);
      await log(day, '2026-10-22', 300, 3);
      // The block is stored again for this lift's session, and leaves Deadlift's alone.
      await log(noPressDay, '2026-10-22', 95, 5, 'Overhead Press');
      expect(await deadlift()).toMatchObject({ weight: 160, lastDate: '2026-10-21' });
      const stored = (await user.list()).find((block) => block.id === blockId);
      expect(stored?.pool.find((candidate) => candidate.lift === 'Overhead Press')).toMatchObject({ weight: 95, lastReps: [5] });
    });
  });

  // A workout dated in the past, part way through logging. Each test acts as its own user.
  describe('the focus plan of a back-dated workout being logged (#2439)', () => {
    const lift = 'Standing Calf Raise';

    async function lifter(name: string) {
      const user = as(`focus-e2e-back-dated-${name}`);
      expect((await user.inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, {})).statusCode).toBe(201);
      expect((await user.create(blockBody({ pool: [entry(lift)] }))).statusCode).toBe(201);
      const log = async (setNum: number, reps: number) => {
        const res = await user.inject('POST', `/programs/${PROGRAM}/lift-records`, {
          macrocycleNum: 1,
          workoutNum: 1,
          date: '2026-10-20',
          lift,
          setNum,
          weight: 25,
          reps,
        });
        expect(res.statusCode).toBe(201);
      };
      const planned = async (workoutNum: number) => (await user.plan(workoutNum)).groups[0]?.items[0]?.prescription;
      return { log, planned };
    }

    it('stays as it opened while its sets are logged, then the next workout goes up', async () => {
      const { log, planned } = await lifter('own');
      const opened = await planned(1);
      expect(opened).toMatchObject({ weight: 25, progressed: false });
      for (const setNum of [1, 2, 3]) {
        await log(setNum, 12);
        expect(await planned(1)).toEqual(opened);
      }
      expect(await planned(2)).toMatchObject({ lastReps: [12, 12, 12], progressed: true });
    });

    it('stays as it opened when another workout is opened part way through', async () => {
      const { log, planned } = await lifter('other');
      const opened = await planned(1);
      await log(1, 12);
      await planned(2);
      expect(await planned(1)).toEqual(opened);
    });

    it('counts the sets logged after another workout was opened part way through', async () => {
      const { log, planned } = await lifter('late');
      await log(1, 12);
      await planned(2);
      await log(2, 10);
      await log(3, 9);
      expect(await planned(2)).toMatchObject({ weight: 25, lastReps: [12, 10, 9], progressed: false });
    });
  });
});
