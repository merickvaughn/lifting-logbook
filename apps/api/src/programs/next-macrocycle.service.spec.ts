import type { NextMacrocycleMax } from '@lifting-logbook/types';
import { InMemoryRepositoryFactory } from '../adapters/factory/in-memory-repository-factory';
import { RepositoryBundle } from '../ports/factory';
import { MacrocycleGenerationService } from './macrocycle-generation.service';
import { NextMacrocycleService } from './next-macrocycle.service';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * Switching to a program the lifter left with a macrocycle in progress (#2366): the start ends that
 * macrocycle too, so the preview suggests what ending it would store.
 */
describe('NextMacrocycleService, switching to a program with a macrocycle in progress', () => {
  let repos: RepositoryBundle;
  let service: NextMacrocycleService;

  /** Sets that reach every RPT target, so the lift's max goes up when the macrocycle ends. */
  const logSets = (program: string, lift: string, weight: number, date: string) =>
    repos.liftRecord.appendLiftRecords(
      program,
      [1, 2, 3].map((setNum) => ({
        program,
        macrocycleNum: 1,
        workoutNum: 1,
        date: day(date),
        lift,
        setNum,
        weight,
        reps: 20,
        notes: '',
      })),
    );

  const suggestions = async (): Promise<Map<string, NextMacrocycleMax>> =>
    new Map((await service.preview(repos, 'rpt', '5-3-1')).maxes.map((m) => [m.lift, m]));

  // 5/3/1 is active from September 7; RPT's Macrocycle 1, from June 1, was never ended.
  beforeEach(async () => {
    repos = await new InMemoryRepositoryFactory().forUser({ id: 'switcher', email: 's@example.com', provider: 'dev' });
    const generation = new MacrocycleGenerationService();
    service = new NextMacrocycleService(generation);
    await generation.initializeFirstMacrocycle(repos, 'rpt', { macrocycleDate: '2026-06-01' });
    await generation.initializeFirstMacrocycle(repos, '5-3-1', { macrocycleDate: '2026-09-07' });
    await repos.userSettings.upsertSettings({ activeProgram: '5-3-1' });
    await repos.trainingMax.saveTrainingMaxes('rpt', [
      { lift: 'Bench Press', weight: 180, dateUpdated: day('2026-05-25') },
      { lift: 'Deadlift', weight: 350, dateUpdated: day('2026-05-25') },
    ]);
  });

  it("suggests the max raised by the sets logged in the chosen program's macrocycle", async () => {
    await logSets('rpt', 'Bench Press', 190, '2026-06-01');

    const bench = (await suggestions()).get('Bench Press');

    expect(bench?.stored).toBe(180);
    expect(bench?.suggested?.weight).toBeGreaterThan(190);
    expect(bench?.suggested?.source).toEqual({ kind: 'recalculated', program: 'rpt', macrocycleNum: 1 });
  });

  it('leaves a lift that macrocycle does not move as stored', async () => {
    await logSets('rpt', 'Bench Press', 190, '2026-06-01');

    expect((await suggestions()).get('Deadlift')?.suggested).toEqual({
      weight: 350,
      source: { kind: 'stored', program: 'rpt', date: '2026-05-25' },
    });
  });

  it("keeps a newer max from another program over the chosen program's older sets", async () => {
    await logSets('rpt', 'Bench Press', 190, '2026-06-01');
    await repos.trainingMax.saveTrainingMaxes('5-3-1', [
      { lift: 'Bench Press', weight: 225, dateUpdated: day('2026-09-01') },
    ]);

    // The lifter's bench is 225 as of September; June's sets must not bring it back down.
    expect((await suggestions()).get('Bench Press')?.suggested).toEqual({
      weight: 225,
      source: { kind: 'stored', program: '5-3-1', date: '2026-09-01' },
    });
  });

  it("prefers the chosen program's recalculation when its sets are the newer ones", async () => {
    await repos.trainingMax.saveTrainingMaxes('5-3-1', [
      { lift: 'Bench Press', weight: 170, dateUpdated: day('2026-09-01') },
    ]);
    await logSets('5-3-1', 'Bench Press', 175, '2026-09-07');
    // The lifter went back to RPT without ending either macrocycle.
    await logSets('rpt', 'Bench Press', 200, '2026-11-20');

    const suggested = (await suggestions()).get('Bench Press')?.suggested;

    expect(suggested?.weight).toBeGreaterThan(200);
    expect(suggested?.source).toEqual({ kind: 'recalculated', program: 'rpt', macrocycleNum: 1 });
  });

  it('counts newer sets that reach the same max again, so an older, lower max does not replace it', async () => {
    await repos.trainingMax.saveTrainingMaxes('5-3-1', [
      { lift: 'Bench Press', weight: 170, dateUpdated: day('2026-09-01') },
    ]);
    // One increment under the 180 max: the end puts bench back at 180, as of November.
    await logSets('rpt', 'Bench Press', 175, '2026-11-20');

    expect((await suggestions()).get('Bench Press')?.suggested).toEqual({
      weight: 180,
      source: { kind: 'stored', program: 'rpt', date: '2026-11-20' },
    });
  });

  it.each(['rpt', '5-3-1'])('never calls an older spelling of a lift a recalculation (starting %s)', async (program) => {
    await repos.trainingMax.saveTrainingMaxes('5-3-1', [
      { lift: 'Bench Press', weight: 185, dateUpdated: day('2026-08-01') },
      { lift: 'bench-press', weight: 190, dateUpdated: day('2026-09-01') },
    ]);

    const { maxes } = await service.preview(repos, program, '5-3-1');

    expect(maxes.find((m) => m.name === 'Bench Press')?.suggested).toEqual({
      weight: 190,
      source: { kind: 'stored', program: '5-3-1', date: '2026-09-01' },
    });
  });

  it("prefers the ending macrocycle's recalculation when its sets are the newer ones", async () => {
    await logSets('rpt', 'Bench Press', 190, '2026-06-01');
    await repos.trainingMax.saveTrainingMaxes('5-3-1', [
      { lift: 'Bench Press', weight: 225, dateUpdated: day('2026-09-01') },
    ]);
    await logSets('5-3-1', 'Bench Press', 230, '2026-09-07');

    const suggested = (await suggestions()).get('Bench Press')?.suggested;

    expect(suggested?.weight).toBeGreaterThan(225);
    expect(suggested?.source).toEqual({ kind: 'recalculated', program: '5-3-1', macrocycleNum: 1 });
  });

  it("stores the raised max when the switch starts from the preview's figures", async () => {
    await logSets('rpt', 'Bench Press', 190, '2026-06-01');
    const previewed = [...(await suggestions()).values()].flatMap((m) =>
      m.suggested ? [{ lift: m.lift, weight: m.suggested.weight, unit: 'lbs' as const }] : [],
    );

    await service.start(repos, {
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
      expectedTargetMacrocycleNum: 1,
      trainingMaxes: previewed,
    });

    const stored = new Map((await repos.trainingMax.getTrainingMaxes('rpt')).map((m) => [m.lift, m.weight]));
    expect(stored.get('Bench Press')).toBeGreaterThan(190);
    expect(stored.get('Bench Press')).toBe(previewed.find((m) => m.lift === 'Bench Press')?.weight);
    expect(stored.get('Deadlift')).toBe(350);
  });
});
