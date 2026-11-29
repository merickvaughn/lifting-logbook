import type { LiftingProgramSpec } from '@lifting-logbook/core';
import { InMemoryLiftingProgramSpecRepository } from './lifting-program-spec.adapter';

const PROGRAM = '11111111-1111-4111-8111-111111111111';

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

/** Seeds stored rows directly: a custom program's overrides reach the store some other way than an import. */
class SeededRepository extends InMemoryLiftingProgramSpecRepository {
  seed(program: string, rows: LiftingProgramSpec[]): void {
    this.specByProgram.set(program, rows);
  }
}

// The Prisma adapter's upsert never writes the progression columns, since an import never
// carries them (#1210). This adapter must store the same, or a re-import here would behave
// differently from production.
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec progression (#1210)', () => {
  it("keeps a stored row's override when an import updates the row", async () => {
    const repo = new SeededRepository();
    repo.seed(PROGRAM, [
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
    const repo = new SeededRepository();
    repo.seed(PROGRAM, [spec('Cable Curl', 3, { progression: 'double', repsLow: 6 })]);

    await repo.saveProgramSpec(PROGRAM, [spec('Cable Curl', 3, { reps: 5 })]);

    const [row] = await repo.getProgramSpec(PROGRAM);
    expect([row?.reps, row?.progression, row?.repsLow]).toEqual([5, 'double', undefined]);
  });

  it("never stores an imported row's own progression fields", async () => {
    const repo = new SeededRepository();
    repo.seed(PROGRAM, [spec('Squat', 5, { progression: 'amrap_gated' })]);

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
    const repo = new SeededRepository();
    repo.seed(PROGRAM, [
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

// The same for a holds-max setting and the `Holds Max?` column (#1527).
describe('InMemoryLiftingProgramSpecRepository.saveProgramSpec holds max (#1527)', () => {
  it('keeps a stored setting for a file without the column, and sets or clears it for one with it', async () => {
    const repo = new SeededRepository();
    repo.seed(PROGRAM, [spec('Squat', 5, { holdsMax: true }), spec('Bench Press', 5), spec('Deadlift', 5, { holdsMax: true })]);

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
