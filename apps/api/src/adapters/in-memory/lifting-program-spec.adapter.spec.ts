import { programSpecNaturalKey, type LiftingProgramSpec } from '@lifting-logbook/core';
import type { LastSetPlan } from '@lifting-logbook/types';
import { InvalidRequestError, RecordNotFoundError } from '../../ports/errors';
import { InMemoryCustomProgramRepository } from './custom-program.adapter';
import { InMemoryLiftingProgramSpecRepository } from './lifting-program-spec.adapter';

/** A custom-program id no store holds. */
const UNKNOWN_PROGRAM = '11111111-1111-4111-8111-111111111111';

const spec = (lift: string, sets: number, extra: Partial<LiftingProgramSpec> = {}): LiftingProgramSpec => ({
  week: 1,
  offset: 0,
  lift,
  order: 1,
  increment: 5,
  sets,
  reps: 8,
  amrap: false,
  warmUpPct: '0.65',
  wtDecrementPct: 0,
  activation: 'main',
  ...extra,
});

/**
 * A repository with one custom program, created in its store, holding `rows`. The rows are stored
 * directly: a custom program's overrides reach the store some other way than an import.
 */
async function seeded(rows: LiftingProgramSpec[] = []) {
  const store = new InMemoryCustomProgramRepository();
  const repo = new InMemoryLiftingProgramSpecRepository(false, store);
  const { id } = await store.create({ name: 'Seeded', specs: [] });
  store.replaceSpec(id, rows);
  return { store, repo, PROGRAM: id };
}

// The import's save stores a name or nothing (#973) on its own, not only because the parser cleaned
// the rows first: a caller that skips the parser must not store a classification again.
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec activation (#973)', () => {
  it('stores a classification as no activation, and keeps a movement name', async () => {
    const { repo, PROGRAM } = await seeded();

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 3, { activation: 'compound' }),
      spec('Cable Curl', 3, { order: 2, activation: 'Glute Bridge' }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.activation])).toEqual([
      ['Squat', ''],
      ['Cable Curl', 'Glute Bridge'],
    ]);
  });
});

// The Prisma adapter's upsert never writes the progression columns, since an import never
// carries them (#1210). This adapter must store the same, or a re-import here would behave
// differently from production.
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec progression (#1210)', () => {
  it("keeps a stored row's override when an import updates the row", async () => {
    const { repo, PROGRAM } = await seeded([
      spec('Squat', 5, { progression: 'amrap_gated' }),
      spec('Cable Curl', 3, { progression: 'double', repsLow: 6 }),
    ]);

    await repo.saveProgramSpec(PROGRAM, [spec('Squat', 4), spec('Cable Curl', 4)]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.sets, r.progression, r.repsLow])).toEqual([
      ['Squat', 4, 'amrap_gated', undefined],
      ['Cable Curl', 4, 'double', 6],
    ]);
  });

  it('clears a stored repsLow that the imported reps falls below', async () => {
    const { repo, PROGRAM } = await seeded([spec('Cable Curl', 3, { progression: 'double', repsLow: 6 })]);

    await repo.saveProgramSpec(PROGRAM, [spec('Cable Curl', 3, { reps: 5 })]);

    const [row] = await repo.getProgramSpec(PROGRAM);
    expect([row?.reps, row?.progression, row?.repsLow]).toEqual([5, 'double', undefined]);
  });

  it("never stores an imported row's own progression fields", async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5, { progression: 'amrap_gated' })]);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4, { progression: 'linear', repsLow: 3 }),
      spec('Deadlift', 5, { progression: 'linear', repsLow: 3 }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.progression, r.repsLow])).toEqual([
      ['Squat', 'amrap_gated', undefined],
      ['Deadlift', undefined, undefined],
    ]);
  });
});

// The Prisma upsert leaves `loadPct` out when the file has no `Load %` column, keeping a stored
// value, and writes what a file with the column says (#1526). This adapter must store the same.
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec load percentage (#1526)', () => {
  it('keeps a stored load percentage for a file without the column, and sets or clears it for one with it', async () => {
    const { repo, PROGRAM } = await seeded([
      spec('Squat', 5, { loadPct: 0.85 }),
      spec('Bench Press', 5, { loadPct: 0.85 }),
      spec('Deadlift', 5, { loadPct: 0.85 }),
    ]);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4),
      spec('Bench Press', 4, { loadPct: 0.7 }),
      spec('Deadlift', 4, { loadPct: null }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.sets, r.loadPct])).toEqual([
      ['Squat', 4, 0.85],
      ['Bench Press', 4, 0.7],
      ['Deadlift', 4, undefined],
    ]);
  });
});

// A stored row with no week type is a training week, so the commit counts a file's training row as
// unchanged, as the preview does (#1947).
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec week type (#1947)', () => {
  it('skips a training row against a stored row with no week type, and updates a deload one', async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5), spec('Bench Press', 5)]);

    const result = await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 5, { weekType: 'training' }),
      spec('Bench Press', 5, { weekType: 'deload' }),
    ]);

    expect(result).toMatchObject({ created: 0, updated: 1, skipped: 1 });
  });
});

// The same for a holds-max setting and the `Holds Max?` column (#1527).
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec holds max (#1527)', () => {
  it('keeps a stored setting for a file without the column, and sets or clears it for one with it', async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5, { holdsMax: true }), spec('Bench Press', 5), spec('Deadlift', 5, { holdsMax: true })]);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4),
      spec('Bench Press', 4, { holdsMax: true }),
      spec('Deadlift', 4, { holdsMax: null }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.holdsMax])).toEqual([
      ['Squat', true],
      ['Bench Press', true],
      ['Deadlift', undefined],
    ]);
  });
});

// The same for a program's warm-up basis and the `Warm-Up Of` column (#2697).
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec warm-up basis (#2697)', () => {
  it('keeps a stored basis for a file without the column, and sets or clears it for one with it', async () => {
    const { repo, PROGRAM } = await seeded([
      spec('Squat', 5, { warmUpBasis: 'training_max' }),
      spec('Bench Press', 5, { warmUpBasis: 'training_max' }),
    ]);

    await repo.saveProgramSpec(PROGRAM, [spec('Squat', 4), spec('Bench Press', 4)]);
    expect((await repo.getProgramSpec(PROGRAM)).map((r) => r.warmUpBasis)).toEqual(['training_max', 'training_max']);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4, { warmUpBasis: 'top_set' }),
      spec('Bench Press', 4, { warmUpBasis: 'top_set' }),
    ]);
    expect((await repo.getProgramSpec(PROGRAM)).map((r) => r.warmUpBasis)).toEqual([undefined, undefined]);
  });

  it('gives a row a file without the column adds the program basis', async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5, { warmUpBasis: 'training_max' })]);
    await repo.saveProgramSpec(PROGRAM, [spec('Squat', 5), spec('Bench Press', 5)]);
    expect((await repo.getProgramSpec(PROGRAM)).map((r) => r.warmUpBasis)).toEqual(['training_max', 'training_max']);
  });
});

// The same for a slot's start-on modifications and the `Modifications` column (#1539). Bench changes
// only its list, so it is written only if the list alone makes the row an update.
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec start-on modifications (#1539)', () => {
  it('keeps a stored list for a file without the column, and sets or clears it for one with it', async () => {
    const { repo, PROGRAM } = await seeded([
      spec('Squat', 5, { modifications: ['m1'] }),
      spec('Bench Press', 5, { modifications: ['m1'] }),
      spec('Deadlift', 5, { modifications: ['m1'] }),
    ]);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4),
      spec('Bench Press', 5, { modifications: ['m1', 'm2'] }),
      spec('Deadlift', 4, { modifications: [] }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.modifications])).toEqual([
      ['Squat', ['m1']],
      ['Bench Press', ['m1', 'm2']],
      ['Deadlift', undefined],
    ]);
  });
});

// The same for a row's group and the `Group` column (#1739).
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec group (#1739)', () => {
  it('keeps a stored group for a file without the column, and sets or clears it for one with it', async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5, { group: 'A' }), spec('Bench Press', 5), spec('Deadlift', 5, { group: 'A' })]);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4),
      spec('Bench Press', 4, { group: 'A' }),
      spec('Deadlift', 4, { group: null }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.group])).toEqual([
      ['Squat', 'A'],
      ['Bench Press', 'A'],
      ['Deadlift', undefined],
    ]);
  });

  // The file's own groups are whole, but the program's aren't: the stored Bench Press would be
  // left alone in group A. Refused before anything is written.
  it.each([
    ['clears', { group: null }],
    ['moves', { group: 'B' }],
  ])('refuses a file that %s a stored group member, leaving its partner alone', async (_how, extra) => {
    const stored = [spec('Squat', 5, { group: 'A' }), spec('Bench Press', 5, { group: 'A' }), spec('Deadlift', 5, { group: 'B' })];
    const { repo, PROGRAM } = await seeded(stored);

    await expect(repo.saveProgramSpec(PROGRAM, [spec('Squat', 4, extra)])).rejects.toThrow(
      new InvalidRequestError(
        'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
      ),
    );
    expect(await repo.getProgramSpec(PROGRAM)).toEqual(stored);
  });

  it('accepts a file that leaves every group of the program with two or more rows', async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5, { group: 'A' }), spec('Bench Press', 5, { group: 'A' }), spec('Deadlift', 5)]);

    await repo.saveProgramSpec(PROGRAM, [spec('Deadlift', 4, { group: 'A' })]);

    expect((await repo.getProgramSpec(PROGRAM)).map((r) => r.group)).toEqual(['A', 'A', 'A']);
  });
});

// The same for a row's last-set plan and the `Last Set` column (#1740).
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec last-set plan (#1740)', () => {
  const DROP: LastSetPlan = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'all' };
  const REST_PAUSE: LastSetPlan = { style: 'rest_pause', stages: 3, reps: 3, restSeconds: 15, rule: 'first' };

  it('keeps a stored plan for a file without the column, and sets or clears it for one with it', async () => {
    const { repo, PROGRAM } = await seeded([spec('Squat', 5, { lastSet: DROP }), spec('Bench Press', 5), spec('Deadlift', 5, { lastSet: DROP })]);

    await repo.saveProgramSpec(PROGRAM, [
      spec('Squat', 4),
      spec('Bench Press', 4, { lastSet: REST_PAUSE }),
      spec('Deadlift', 4, { lastSet: null }),
    ]);

    const rows = await repo.getProgramSpec(PROGRAM);
    expect(rows.map((r) => [r.lift, r.lastSet])).toEqual([
      ['Squat', DROP],
      ['Bench Press', REST_PAUSE],
      ['Deadlift', undefined],
    ]);
  });

  it("never stores a row's parse-only problem", async () => {
    const { repo, PROGRAM } = await seeded();
    await repo.saveProgramSpec(PROGRAM, [spec('Squat', 4, { lastSetProblem: { field: 'stages', message: 'x' } })]);
    const [row] = await repo.getProgramSpec(PROGRAM);
    expect(row).not.toHaveProperty('lastSetProblem');
  });
});

// #1667: with the bundle's custom-program store, a custom program's rows are that store's, as the
// Prisma adapters share the CustomProgramSpec table.
describe('InMemoryLiftingProgramSpecRepository with a custom-program store (#1667)', () => {
  const ROW = {
    week: 1 as const,
    offset: 0,
    lift: 'Squat',
    increment: 5,
    order: 1,
    sets: 5,
    reps: 5,
    amrap: false,
    warmUpPct: '0.65',
    wtDecrementPct: 0,
    activation: 'main',
  };

  const setup = async () => {
    const store = new InMemoryCustomProgramRepository();
    const repo = new InMemoryLiftingProgramSpecRepository(false, store);
    const { id } = await store.create({ name: 'Mine', lengthWeeks: 4, specs: [{ ...ROW, progression: 'amrap_gated' }] });
    return { store, repo, id };
  };

  it('reads a created program with its length on each row', async () => {
    const { repo, id } = await setup();
    expect(await repo.getProgramSpec(id)).toEqual([{ ...ROW, progression: 'amrap_gated', lengthWeeks: 4 }]);
  });

  // As the Prisma adapter refuses an id the user doesn't own (#1761).
  it('refuses an import into an id the store does not have with a 404, storing nothing', async () => {
    const { store, repo } = await setup();
    await expect(repo.saveProgramSpec(UNKNOWN_PROGRAM, [spec('Squat', 4)])).rejects.toThrow(
      new RecordNotFoundError(`Custom program ${UNKNOWN_PROGRAM} not found`),
    );
    await expect(repo.saveProgramSpec(UNKNOWN_PROGRAM, [spec('Squat', 4)])).rejects.toBeInstanceOf(RecordNotFoundError);
    expect(await repo.getProgramSpec(UNKNOWN_PROGRAM)).toEqual([]);
    expect(store.has(UNKNOWN_PROGRAM)).toBe(false);
  });

  it('refuses an import into a built-in program with a 400', async () => {
    const { repo } = await setup();
    await expect(repo.saveProgramSpec('leangains', [spec('Squat', 4)])).rejects.toBeInstanceOf(InvalidRequestError);
  });

  it("writes an import into the store, keeping the stored row's progression", async () => {
    const { store, repo, id } = await setup();
    const result = await repo.saveProgramSpec(id, [spec('Squat', 4, { reps: 5 }), spec('Bench Press', 3, { order: 2 })]);
    expect(result).toMatchObject({ created: 1, updated: 1 });
    const { specs } = await store.get(id);
    expect(specs).toEqual([
      expect.objectContaining({ lift: 'Squat', sets: 4, progression: 'amrap_gated' }),
      expect.objectContaining({ lift: 'Bench Press', sets: 3 }),
    ]);
  });

  it('deletes rows from the store', async () => {
    const { store, repo, id } = await setup();
    await repo.deleteSpecRows(id, [programSpecNaturalKey(ROW)]);
    expect((await store.get(id)).specs).toEqual([]);
  });

  it('exports custom programs by name', async () => {
    const { repo, id } = await setup();
    expect(repo.customPrograms()).toEqual([{ id, name: 'Mine', specs: [expect.objectContaining({ lift: 'Squat' })] }]);
  });

  it('still serves the built-in programs from the seed', async () => {
    const { repo } = await setup();
    expect((await repo.getProgramSpec('leangains')).length).toBeGreaterThan(0);
  });
});
