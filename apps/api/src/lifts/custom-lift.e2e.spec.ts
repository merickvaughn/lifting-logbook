import 'reflect-metadata';
import {
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { CustomLiftResponse } from '@lifting-logbook/types';
import { SEED_PROGRAM } from '../adapters/in-memory/fixtures';
import { createTestApp } from '../testing/create-test-app';

describe('Custom Lifts HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // Each test signs in as its own account, so its custom-lift store holds only what it created
  // (#923): an earlier test's lift can't make a later one's 409 or absence check pass by accident.
  let accounts = 0;
  let account = '';
  let AUTH: Record<string, string> = {};
  const asAccount = (name: string) => ({ authorization: `Bearer ${name}-${account}` });
  beforeEach(() => {
    account = `custom-lift-e2e-${++accounts}`;
    AUTH = { authorization: `Bearer ${account}` };
  });

  const inject = (
    method: string,
    url: string,
    opts: { headers?: Record<string, string>; body?: unknown } = {},
  ) => {
    const headers = opts.headers ?? AUTH;
    if (opts.body !== undefined) {
      return app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: { 'content-type': 'application/json', ...headers },
        payload: JSON.stringify(opts.body),
      });
    }
    return app.getHttpAdapter().getInstance().inject({ method: method as 'GET', url, headers });
  };

  const create = (body: unknown, headers?: Record<string, string>) =>
    inject('POST', '/lifts/custom', { body, headers });

  // #1555: a catalog lift is used from the catalog, so its name, id or alias, in any case, is
  // refused with the reserved-name 409, for Power Clean and Good Morning as for Front Squat. The
  // message names the catalog lift to use instead.
  it.each([
    ['Power Clean', 'Power Clean'],
    ['Good Morning', 'Good Morning'],
    ['Front Squat', 'Front Squat'],
    ['good morning', 'Good Morning'],
    ['power-clean', 'Power Clean'],
    ['Calf Raises', 'Calf Raise'],
    ['squat', 'Back Squat'],
  ])('refuses the catalog name %s with the reserved-name 409, naming %s', async (name, builtIn) => {
    const res = await create({ name, classification: 'compound' });
    expect(res.statusCode).toBe(409);
    const { message } = res.json() as { message: string };
    expect(message).toMatch(/reserved lift name/i);
    expect(message).toContain(`use the built-in lift '${builtIn}'`);
  });

  it('refuses a rename to a catalog name', async () => {
    const { id } = (await create({ name: 'Clean Rename Target', classification: 'compound' })).json() as CustomLiftResponse;
    const res = await inject('PATCH', `/lifts/custom/${id}`, { body: { name: 'Power Clean' } });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { message: string }).message).toMatch(/reserved lift name/i);
  });

  it('creates a custom lift, returning a uuid id and isCustom:true', async () => {
    const res = await create({
      name: 'Safety Bar Squat',
      classification: 'compound',
      movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    });
    expect(res.statusCode).toBe(201);
    const lift = res.json() as CustomLiftResponse;
    expect(lift.id).toMatch(/[0-9a-f-]{36}/);
    expect(lift.name).toBe('Safety Bar Squat');
    expect(lift.classification).toBe('compound');
    expect(lift.movementProfile).toEqual({
      patterns: ['squat'],
      jointActions: ['flexion', 'extension'],
      complexity: 'compound',
    });
    expect(lift.isBodyweightComponent).toBe(false);
    expect(lift.isCustom).toBe(true);
    expect(typeof lift.createdAt).toBe('string');
  });

  it('defaults movementProfile to an empty simple profile when omitted', async () => {
    const res = await create({ name: 'Profileless Lift', classification: 'accessory' });
    expect(res.statusCode).toBe(201);
    const lift = res.json() as CustomLiftResponse;
    expect(lift.movementProfile).toEqual({ patterns: [], jointActions: [], complexity: 'simple' });
  });

  it('lists the created custom lift', async () => {
    await create({ name: 'Pin Press', classification: 'compound' });
    const res = await inject('GET', '/lifts/custom');
    expect(res.statusCode).toBe(200);
    const lifts = res.json() as CustomLiftResponse[];
    expect(lifts.some((l) => l.name === 'Pin Press')).toBe(true);
  });

  it('rejects a duplicate name with 409', async () => {
    await create({ name: 'Zercher Squat', classification: 'compound' });
    const dup = await create({ name: 'Zercher Squat', classification: 'accessory' });
    expect(dup.statusCode).toBe(409);
  });

  // #911 review: a case-variant of a canonical alias (e.g. "squat" for "Squat")
  // would otherwise create successfully — custom-lift name uniqueness is scoped
  // to this user and is exact-case — but buildEffectiveSlotMap always lets
  // DEFAULT_SLOT_MAP win on an exact-case collision, so that lift would never
  // actually be reachable by that name at import time, silently fragmenting
  // its history across two ids.
  it('rejects a name matching a canonical alias case-insensitively with 409', async () => {
    const exact = await create({ name: 'Squat', classification: 'compound' });
    expect(exact.statusCode).toBe(409);

    const lower = await create({ name: 'squat', classification: 'compound' });
    expect(lower.statusCode).toBe(409);

    const mixedAbbreviation = await create({ name: 'bench p.', classification: 'compound' });
    expect(mixedAbbreviation.statusCode).toBe(409);
  });

  it('rejects a PATCH rename to a name matching a canonical alias case-insensitively', async () => {
    const created = await create({ name: 'Rename Target Lift', classification: 'compound' });
    const { id } = created.json() as CustomLiftResponse;

    const res = await inject('PATCH', `/lifts/custom/${id}`, { body: { name: 'DEADLIFT' } });
    expect(res.statusCode).toBe(409);
  });

  // Regression guard (#911 review, sixth pass): UpdateCustomLiftDto now uses
  // @ValidateIf rather than @IsOptional() on every field (see the DTO's own
  // comment) specifically so {"name": null} is REJECTED with 400 — not just
  // "doesn't crash the in-memory-adapter-backed test harness" (round five's
  // narrower fix, which left production's Prisma adapter still 500ing on the
  // identical request; the in-memory adapter can't distinguish the two
  // outcomes, which is exactly why this must assert the specific status
  // rather than merely ruling out 500). Asserting a proper 400 is adapter-
  // independent: class-validator rejects the request in the Nest pipe,
  // before the controller method — and therefore either repository
  // implementation — is ever reached, so no cleanup is needed here (the
  // existing lift is never touched).
  it('rejects a PATCH with an explicit name: null with 400, not a crash or a silent no-op', async () => {
    const created = await create({ name: 'Null Rename Target', classification: 'compound' });
    const { id } = created.json() as CustomLiftResponse;

    const res = await inject('PATCH', `/lifts/custom/${id}`, { body: { name: null } });
    expect(res.statusCode).toBe(400);
  });

  // #911 review, third pass: the reserved-alias 409 above and a genuine
  // same-user duplicate-name 409 must not share a message — the reused
  // CustomLiftConflictError message ("A custom lift named 'squat' already
  // exists") asserted something false for the reserved-alias case, since no
  // custom lift by that name exists at all.
  it('distinguishes a reserved-alias 409 from a genuine duplicate-name 409 by message', async () => {
    const reserved = await create({ name: 'squat', classification: 'compound' });
    expect(reserved.statusCode).toBe(409);
    expect((reserved.json() as { message: string }).message).toMatch(/reserved lift name/i);
    expect((reserved.json() as { message: string }).message).not.toMatch(/already exists/i);

    await create({ name: 'Genuinely Duplicated Lift', classification: 'compound' });
    const duplicate = await create({ name: 'Genuinely Duplicated Lift', classification: 'compound' });
    expect(duplicate.statusCode).toBe(409);
    expect((duplicate.json() as { message: string }).message).toMatch(/already exists/i);
  });

  // #911 review, third pass: untrimmed whitespace previously defeated the
  // canonical-alias collision guard entirely (" Squat" !== "squat"
  // case-insensitively) and would have registered as a live, whitespace-padded
  // key in buildEffectiveSlotMap.
  it('rejects a name that only matches a canonical alias after trimming whitespace', async () => {
    const leading = await create({ name: ' Squat', classification: 'compound' });
    expect(leading.statusCode).toBe(409);

    const trailing = await create({ name: 'squat ', classification: 'compound' });
    expect(trailing.statusCode).toBe(409);
  });

  it('trims whitespace from a genuinely new custom lift name before persisting', async () => {
    const res = await create({ name: '  Sissy Squat  ', classification: 'accessory' });
    expect(res.statusCode).toBe(201);
    expect((res.json() as CustomLiftResponse).name).toBe('Sissy Squat');
  });

  it('updates classification, movementProfile and name via PATCH', async () => {
    const created = await create({ name: 'Belt Squat', classification: 'accessory' });
    const id = (created.json() as CustomLiftResponse).id;
    const res = await inject('PATCH', `/lifts/custom/${id}`, {
      body: {
        classification: 'compound',
        movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
        name: 'Belt Squat v2',
      },
    });
    expect(res.statusCode).toBe(200);
    const lift = res.json() as CustomLiftResponse;
    expect(lift.id).toBe(id);
    expect(lift.classification).toBe('compound');
    expect(lift.movementProfile).toEqual({
      patterns: ['squat'],
      jointActions: ['flexion', 'extension'],
      complexity: 'compound',
    });
    expect(lift.name).toBe('Belt Squat v2');
  });

  it('returns 404 when PATCHing an unknown id', async () => {
    const res = await inject('PATCH', '/lifts/custom/does-not-exist', {
      body: { classification: 'compound' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('deletes a custom lift and returns 204', async () => {
    const created = await create({ name: 'Hack Squat', classification: 'accessory' });
    const id = (created.json() as CustomLiftResponse).id;
    const del = await inject('DELETE', `/lifts/custom/${id}`);
    expect(del.statusCode).toBe(204);
    const list = await inject('GET', '/lifts/custom');
    expect((list.json() as CustomLiftResponse[]).some((l) => l.id === id)).toBe(false);
  });

  it('lists a deleted lift only when asked to include archived ones (#1293)', async () => {
    const id = ((await create({ name: 'Hack Squat', classification: 'accessory' })).json() as CustomLiftResponse).id;
    await inject('DELETE', `/lifts/custom/${id}`);
    const live = (await inject('GET', '/lifts/custom')).json() as CustomLiftResponse[];
    expect(live.some((l) => l.id === id)).toBe(false);
    const all = (await inject('GET', '/lifts/custom?includeArchived=true')).json() as CustomLiftResponse[];
    expect(all.find((l) => l.id === id)).toEqual(expect.objectContaining({ name: 'Hack Squat', archivedAt: expect.any(String) }));
  });

  it('refuses a rename to a deleted lift\'s name, saying the lift was deleted (#1293)', async () => {
    const gone = ((await create({ name: 'Hack Squat', classification: 'accessory' })).json() as CustomLiftResponse).id;
    await inject('DELETE', `/lifts/custom/${gone}`);
    const id = ((await create({ name: 'Belt Squat', classification: 'accessory' })).json() as CustomLiftResponse).id;
    const res = await inject('PATCH', `/lifts/custom/${id}`, { body: { name: 'Hack Squat' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/you deleted/);
  });

  it('archives on delete, and creating the name again restores the lift (#1137)', async () => {
    const id = ((await create({ name: 'Hack Squat', classification: 'accessory' })).json() as CustomLiftResponse).id;
    await inject('DELETE', `/lifts/custom/${id}`);
    const all = (await inject('GET', '/lifts/custom?includeArchived=true')).json() as CustomLiftResponse[];
    expect(all.find((l) => l.id === id)).toEqual(expect.objectContaining({ name: 'Hack Squat', archivedAt: expect.any(String) }));
    const again = await create({ name: 'Hack Squat', classification: 'compound' });
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(expect.objectContaining({ id, classification: 'compound' }));
  });

  it('returns 404 when DELETEing an unknown id', async () => {
    const res = await inject('DELETE', '/lifts/custom/does-not-exist');
    expect(res.statusCode).toBe(404);
  });

  describe('validation', () => {
    it('rejects a missing name with 400', async () => {
      const res = await create({ classification: 'compound' });
      expect(res.statusCode).toBe(400);
    });
    it('rejects an invalid classification with 400', async () => {
      const res = await create({ name: 'Bad Class', classification: 'isolation' });
      expect(res.statusCode).toBe(400);
    });
    it('rejects an invalid movement pattern with 400', async () => {
      const res = await create({
        name: 'Bad Pattern',
        classification: 'compound',
        movementProfile: { patterns: ['twist'], jointActions: [], complexity: 'simple' },
      });
      expect(res.statusCode).toBe(400);
    });
    it('rejects an invalid joint action with 400', async () => {
      const res = await create({
        name: 'Bad Joint',
        classification: 'compound',
        movementProfile: { patterns: ['squat'], jointActions: ['rotation'], complexity: 'compound' },
      });
      expect(res.statusCode).toBe(400);
    });
    it('rejects an invalid complexity with 400', async () => {
      const res = await create({
        name: 'Bad Complexity',
        classification: 'compound',
        movementProfile: { patterns: ['squat'], jointActions: [], complexity: 'multi' },
      });
      expect(res.statusCode).toBe(400);
    });
    it('rejects a primitive movementProfile with 400 (no nested no-op bypass)', async () => {
      const res = await create({ name: 'Primitive Profile', classification: 'compound', movementProfile: 'squat' });
      expect(res.statusCode).toBe(400);
    });
    // Regression guard (#911 review, seventh pass): CreateCustomLiftDto's
    // movementProfile/isBodyweightComponent were still @IsOptional() (round
    // six fixed only the sibling UpdateCustomLiftDto's identical gap) — an
    // explicit `null` reaches this method's own defaults today rather than a
    // hard crash, but that's incidental to two adapters' own `?? {}`/`?.`
    // chains, not enforced at the boundary.
    it('rejects an explicit movementProfile: null with 400', async () => {
      const res = await create({ name: 'Null Profile', classification: 'compound', movementProfile: null });
      expect(res.statusCode).toBe(400);
    });
    it('rejects an explicit isBodyweightComponent: null with 400', async () => {
      const res = await create({ name: 'Null Bodyweight Flag', classification: 'compound', isBodyweightComponent: null });
      expect(res.statusCode).toBe(400);
    });
    it('rejects an unknown extra field with 400', async () => {
      const res = await create({ name: 'Extra Field', classification: 'compound', userId: 'hacker' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('ownership isolation', () => {
    it("user B cannot see, update, or delete user A's custom lift", async () => {
      const AS_CLARKE = asAccount('clarke');
      const AS_DANA = asAccount('dana');
      const created = await create(
        { name: 'Clarke Special', classification: 'compound' },
        AS_CLARKE,
      );
      expect(created.statusCode).toBe(201);
      const id = (created.json() as CustomLiftResponse).id;

      // Dana's list does not include Clarke's lift
      const danaList = await inject('GET', '/lifts/custom', { headers: AS_DANA });
      expect((danaList.json() as CustomLiftResponse[]).some((l) => l.id === id)).toBe(false);

      // Dana cannot update Clarke's lift
      const danaUpdate = await inject('PATCH', `/lifts/custom/${id}`, {
        headers: AS_DANA,
        body: { classification: 'accessory' },
      });
      expect(danaUpdate.statusCode).toBe(404);

      // Dana cannot delete Clarke's lift
      const danaDelete = await inject('DELETE', `/lifts/custom/${id}`, { headers: AS_DANA });
      expect(danaDelete.statusCode).toBe(404);

      // Clarke still has it
      const clarkeList = await inject('GET', '/lifts/custom', { headers: AS_CLARKE });
      expect((clarkeList.json() as CustomLiftResponse[]).some((l) => l.id === id)).toBe(true);
    });
  });

  describe('consumption: GET /programs/:program/lifts', () => {
    it('includes the user custom lift names in the selectable lifts list', async () => {
      const AS_PICKER = asAccount('picker');
      await create({ name: 'Trap Bar Deadlift', classification: 'compound' }, AS_PICKER);
      const res = await inject('GET', `/programs/${SEED_PROGRAM}/lifts`, { headers: AS_PICKER });
      expect(res.statusCode).toBe(200);
      const lifts = res.json() as string[];
      expect(lifts).toContain('Trap Bar Deadlift');
      expect(lifts).toContain('Squat'); // built-ins still present
    });
  });
  // #923: two tests creating the same name each get a 201, so neither sees the other's lift.
  describe('per-test isolation', () => {
    it.each([1, 2])('creates "Isolation Check Lift" in a store of its own (run %p)', async () => {
      expect((await create({ name: 'Isolation Check Lift', classification: 'accessory' })).statusCode).toBe(201);
    });
  });
});
