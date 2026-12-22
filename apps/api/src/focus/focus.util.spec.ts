import { LiftRecord, defaultFocusPool, defaultPoolEntry } from '@lifting-logbook/core';
import { FocusBlock } from '@lifting-logbook/types';
import { InMemoryCustomLiftRepository } from '../adapters/in-memory/custom-lift.adapter';
import { InMemoryFocusRepository } from '../adapters/in-memory/focus.adapter';
import { InMemoryLiftRecordRepository } from '../adapters/in-memory/lift-record.adapter';
import { InMemoryLiftingProgramSpecRepository } from '../adapters/in-memory/lifting-program-spec.adapter';
import { InMemoryMacrocycleRepository } from '../adapters/in-memory/macrocycle.adapter';
import { InMemoryWorkoutLiftOverrideRepository } from '../adapters/in-memory/workout-lift-override.adapter';
import { FocusBlockConflictError, FocusBlockNotFoundError } from '../ports/errors';
import type { RepositoryBundle } from '../ports/factory';
import { loadFocusBlocks, recordFocusSessions, saveBlockEdit } from './focus.util';

const TODAY = '2026-10-25';

const october: FocusBlock = {
  id: 'october',
  series: 'series',
  area: 'Biceps',
  period: 'monthly',
  align: 'calendar',
  start: '2026-10-01',
  selection: 'rules',
  overlap: 'reduce',
  deload: 'none',
  progression: 'double',
  priority: 1,
  timer: { prep: 10, set: 40, rest: 45 },
  onEnd: 'autoroll',
  nextArea: 'Triceps',
  pool: defaultFocusPool('Biceps'),
};
const november: FocusBlock = {
  ...october,
  id: 'november',
  priority: 2,
  area: 'Triceps',
  start: '2026-11-01',
  onEnd: 'prompt',
  nextArea: null,
  pool: defaultFocusPool('Triceps'),
};

/** A block as created and never updated since: version 1 (ADR-039, Amendment 7). */
const unchanged = (b: FocusBlock) => ({ ...b, version: 1 });

// Pairs the success path with the catch in saveBlockEdit (focus.util.ts), which
// treats a successor deleted since it was read as nothing to carry (#1222, #1230).
describe('saveBlockEdit', () => {
  let focus: InMemoryFocusRepository;
  const block = async (id: string) => focus.getBlock(id);

  beforeEach(async () => {
    focus = new InMemoryFocusRepository();
    await focus.createBlock(october);
    await focus.createBlock(november);
  });

  it('saves the edit and updates the queued successor with the followed field', async () => {
    const saved = await saveBlockEdit(focus, 'october', { progression: 'percent_wave' }, TODAY);
    expect(saved.progression).toBe('percent_wave');
    expect((await block('november'))?.progression).toBe('percent_wave');
  });

  // Review of #2572: a style lift's max is its own last session's, so an edit to it doesn't carry.
  it("carries a percent-wave max change into the successor, except a style lift's", async () => {
    const curl = { ...defaultPoolEntry('Cable Curl'), trainingMax: 60 };
    const styled = { ...defaultPoolEntry('Hammer Curl'), trainingMax: 100, style: 'reverse_pyramid' as const };
    focus = new InMemoryFocusRepository();
    await focus.createBlock({ ...october, progression: 'percent_wave', pool: [curl, styled] });
    await focus.createBlock({ ...november, progression: 'percent_wave', pool: [curl, styled] });
    await saveBlockEdit(focus, 'october', { pool: [{ ...curl, trainingMax: 65 }, { ...styled, trainingMax: 110 }] }, TODAY);
    expect((await block('november'))?.pool.map((entry) => entry.trainingMax)).toEqual([65, 100]);
  });

  // #2580: a successor in the block's own area copied its pool at rollover, so pool edits follow it.
  describe('a pool edit, into a successor in the same area', () => {
    const curl = { ...defaultPoolEntry('Cable Curl'), trainingMax: 60 };
    const hammer = { ...defaultPoolEntry('Hammer Curl'), trainingMax: 50 };
    const pool = async () => (await block('november'))?.pool;
    beforeEach(async () => {
      focus = new InMemoryFocusRepository();
      await focus.createBlock({ ...october, nextArea: 'Biceps', pool: [curl, hammer] });
      await focus.createBlock({ ...november, area: 'Biceps', pool: [curl, hammer] });
    });

    it('carries a lift added, a style and a max set by hand, after the successor was stored', async () => {
      const spider = defaultPoolEntry('Spider Curl');
      const waved = { ...curl, style: 'wave_531' as const, waveStart: TODAY, trainingMax: 70 };
      await saveBlockEdit(focus, 'october', { pool: [waved, hammer, spider] }, TODAY);
      expect(await pool()).toEqual([waved, hammer, spider]);
    });

    it('removes a lift the block dropped', async () => {
      await saveBlockEdit(focus, 'october', { pool: [curl] }, TODAY);
      expect(await pool()).toEqual([curl]);
    });

    it("keeps the successor's own edits", async () => {
      await focus.updateBlock('november', { pool: [{ ...curl, sets: 5 }, { ...hammer, repsHigh: 15 }] });
      await saveBlockEdit(focus, 'october', { pool: [{ ...curl, sets: 4, trainingMax: 65 }] }, TODAY);
      // Sets stay the successor's 5; the max follows; Hammer Curl, edited there, stays.
      expect(await pool()).toEqual([{ ...curl, sets: 5, trainingMax: 65 }, { ...hammer, repsHigh: 15 }]);
    });

    it('drops the copy’s reps when a carried weight replaces the weight they were done at', async () => {
      const logged = { ...curl, weight: 25, lastReps: [12, 12, 12], lastDate: '2026-10-10' };
      focus = new InMemoryFocusRepository();
      await focus.createBlock({ ...october, nextArea: 'Biceps', pool: [logged] });
      await focus.createBlock({ ...november, area: 'Biceps', pool: [logged] });
      await saveBlockEdit(focus, 'october', { pool: [{ ...logged, weight: 30 }] }, TODAY);
      expect(await pool()).toEqual([{ ...curl, weight: 30, lastDate: '2026-10-10' }]);
    });
  });

  // #2580 review: the setup page copies a block's pool into its successor; the wave goes on.
  it('keeps the wave start of the block the edited one follows, for a lift put on the wave', async () => {
    const waved = { ...defaultPoolEntry('Hammer Curl'), style: 'wave_531' as const, waveStart: '2026-10-05' };
    focus = new InMemoryFocusRepository();
    await focus.createBlock({ ...october, nextArea: 'Biceps', pool: [waved] });
    await focus.createBlock({ ...november, area: 'Biceps', pool: defaultFocusPool('Biceps') });
    await saveBlockEdit(focus, 'november', { pool: [{ ...waved, waveStart: '2026-11-01' }] }, TODAY);
    expect((await block('november'))?.pool).toEqual([waved]);
  });

  it("throws FocusBlockNotFoundError for a block the user doesn't have", async () => {
    await expect(saveBlockEdit(focus, 'nope', { overlap: 'skip' }, TODAY)).rejects.toBeInstanceOf(FocusBlockNotFoundError);
  });

  it('carries nothing, without failing, when the successor was deleted after it was listed', async () => {
    const listed = await focus.listBlocks();
    await focus.deleteBlock('november');
    jest.spyOn(focus, 'listBlocks').mockResolvedValue(listed);
    await expect(saveBlockEdit(focus, 'october', { progression: 'percent_wave' }, TODAY)).resolves.toMatchObject({
      progression: 'percent_wave',
    });
    expect(await block('november')).toBeNull();
  });

  it('carries nothing, without failing, when the successor is deleted after its lock, as with no transaction', async () => {
    const locked = new Map((await focus.lockBlocks(['october', 'november'])).map((b) => [b.id, b] as const));
    await focus.deleteBlock('november');
    jest.spyOn(focus, 'listBlocks').mockResolvedValue([...locked.values()]);
    jest.spyOn(focus, 'lockBlocks').mockImplementation(async (ids) => ids.flatMap((id) => locked.get(id) ?? []));
    await expect(saveBlockEdit(focus, 'october', { progression: 'percent_wave' }, TODAY)).resolves.toMatchObject({
      progression: 'percent_wave',
    });
    expect(await block('november')).toBeNull();
  });

  // #1230: the successor edit saved since the list was read is what the carry compares against.
  it('computes the carry from the successor as locked, not as listed', async () => {
    const listed = await focus.listBlocks();
    await focus.updateBlock('november', { overlap: 'skip' });
    jest.spyOn(focus, 'listBlocks').mockResolvedValue(listed);
    await saveBlockEdit(focus, 'october', { overlap: 'swap' }, TODAY);
    expect((await block('november'))?.overlap).toBe('skip');
  });

  it("rethrows any other failure of the successor's update", async () => {
    const update = focus.updateBlock.bind(focus);
    jest
      .spyOn(focus, 'updateBlock')
      .mockImplementation((id, patch) => (id === 'november' ? Promise.reject(new Error('connection lost')) : update(id, patch)));
    await expect(saveBlockEdit(focus, 'october', { progression: 'percent_wave' }, TODAY)).rejects.toThrow('connection lost');
  });

  // ADR-039, Amendment 6 (#1226): a date edit moves the queued successor.
  describe('a date edit', () => {
    it('moves the successor to start after the lengthened block, taking its new period', async () => {
      await saveBlockEdit(focus, 'october', { period: 'quarterly' }, TODAY);
      expect(await block('november')).toMatchObject({ start: '2027-01-01', period: 'quarterly', align: 'calendar' });
    });

    it('moves the successor earlier when the block is shortened, closing the gap', async () => {
      await focus.updateBlock('october', { period: 'quarterly' });
      await focus.updateBlock('november', { start: '2027-01-01', period: 'quarterly' });
      await saveBlockEdit(focus, 'october', { period: 'monthly' }, TODAY);
      expect(await block('november')).toMatchObject({ start: '2026-11-01', period: 'monthly' });
    });

    it('keeps an align the lifter set on the successor, and still moves it', async () => {
      await focus.updateBlock('november', { align: 'custom' });
      await saveBlockEdit(focus, 'october', { period: 'quarterly' }, TODAY);
      expect(await block('november')).toMatchObject({ start: '2027-01-01', period: 'quarterly', align: 'custom' });
    });

    it('takes a new custom start and align, moving to the day after the new range', async () => {
      await saveBlockEdit(focus, 'october', { align: 'custom', start: '2026-10-10' }, TODAY);
      expect(await block('november')).toMatchObject({ start: '2026-11-10', period: 'monthly', align: 'custom' });
    });

    it("moves the successor first when the block's new start is the successor's old one", async () => {
      await saveBlockEdit(focus, 'october', { align: 'custom', start: '2026-11-01' }, TODAY);
      expect(await block('october')).toMatchObject({ start: '2026-11-01', align: 'custom' });
      expect(await block('november')).toMatchObject({ start: '2026-12-01', align: 'custom' });
    });

    it('leaves the successor alone when the range end is unchanged', async () => {
      await saveBlockEdit(focus, 'october', { align: 'custom', start: '2026-10-01' }, TODAY);
      expect(await block('november')).toMatchObject({ start: '2026-11-01', align: 'custom' });
    });

    it('refuses a move onto a start another block in the series holds, saving nothing', async () => {
      const january = { ...november, id: 'january', start: '2027-01-01', priority: 3 };
      await focus.createBlock(january);
      const error = await saveBlockEdit(focus, 'october', { period: 'quarterly' }, TODAY).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FocusBlockConflictError);
      expect(error).toMatchObject({ series: 'series', start: '2027-01-01' });
      expect(await block('october')).toEqual(unchanged(october));
      expect(await block('november')).toEqual(unchanged(november));
      expect(await block('january')).toEqual(unchanged(january));
    });

    it('moves a follow-on queued inside the new range to start after it, copying no settings', async () => {
      await focus.updateBlock('november', { start: '2026-11-15', align: 'custom' });
      await saveBlockEdit(focus, 'october', { period: 'quarterly' }, TODAY);
      expect(await block('november')).toMatchObject({ start: '2027-01-01', period: 'monthly', align: 'custom' });
    });

    it('refuses a lengthening that would overlap a block queued after the successor, saving nothing', async () => {
      const december = { ...november, id: 'december', start: '2026-12-01', priority: 3 };
      await focus.createBlock(december);
      const error = await saveBlockEdit(focus, 'october', { period: 'quarterly' }, TODAY).catch((e: unknown) => e);
      expect(error).toMatchObject({ series: 'series', start: '2026-12-01' });
      expect(await block('october')).toEqual(unchanged(october));
      expect(await block('november')).toEqual(unchanged(november));
    });

    // The block is written first here, so only the check before both writes keeps it unchanged.
    it('refuses a successor moving earlier onto a taken start before the block is written', async () => {
      await focus.updateBlock('october', { period: 'quarterly' });
      await focus.updateBlock('november', { start: '2027-01-01', period: 'quarterly' });
      await focus.createBlock({ ...november, id: 'extra', start: '2026-11-01', priority: 3 });
      const error = await saveBlockEdit(focus, 'october', { period: 'monthly' }, TODAY).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FocusBlockConflictError);
      expect(await block('october')).toMatchObject({ period: 'quarterly' });
      expect(await block('november')).toMatchObject({ start: '2027-01-01' });
    });

    it('saves the block when the successor moving later was deleted after its lock', async () => {
      const locked = new Map((await focus.lockBlocks(['october', 'november'])).map((b) => [b.id, b] as const));
      await focus.deleteBlock('november');
      jest.spyOn(focus, 'listBlocks').mockResolvedValue([...locked.values()]);
      jest.spyOn(focus, 'lockBlocks').mockImplementation(async (ids) => ids.flatMap((id) => locked.get(id) ?? []));
      await expect(saveBlockEdit(focus, 'october', { period: 'quarterly' }, TODAY)).resolves.toMatchObject({ period: 'quarterly' });
      expect(await block('october')).toMatchObject({ period: 'quarterly' });
    });
  });
});

describe('recordFocusSessions', () => {
  const cable = defaultPoolEntry('Cable Curl');
  const hammer = { ...defaultPoolEntry('Hammer Curl'), weight: 20 };
  const curls: FocusBlock = { ...october, id: 'curls', series: 'curls', onEnd: 'prompt', nextArea: null, pool: [cable, hammer] };
  const set = (setNum: number): LiftRecord => ({
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: new Date('2026-10-20T00:00:00.000Z'),
    lift: 'Cable Curl',
    setNum,
    weight: 25,
    reps: 12,
    notes: '',
  });
  // The workout being planned: the one after the workout the sets were logged in.
  const NEXT = { program: '5-3-1', macrocycleNum: 1, workoutNum: 2 };
  const recorded = { ...cable, weight: 25, lastReps: [12, 12], lastDate: '2026-10-20' };
  let focus: InMemoryFocusRepository;
  let repos: Parameters<typeof recordFocusSessions>[0];

  beforeEach(async () => {
    focus = new InMemoryFocusRepository();
    await focus.createBlock(curls);
    repos = {
      focus,
      liftRecord: new InMemoryLiftRecordRepository(new Map([['5-3-1', [set(1), set(2)]]])),
      customLift: new InMemoryCustomLiftRepository('u'),
      liftingProgramSpec: new InMemoryLiftingProgramSpecRepository(),
      macrocycle: new InMemoryMacrocycleRepository(),
      workoutLiftOverride: new InMemoryWorkoutLiftOverrideRepository(),
    };
  });

  it('records the last session on the stored block', async () => {
    const [block] = await recordFocusSessions(repos, await focus.listBlocks(), TODAY, NEXT);
    expect(block?.pool).toEqual([recorded, hammer]);
    expect((await focus.getBlock('curls'))?.pool).toEqual([recorded, hammer]);
  });

  // #2439: the same workout number in another program or macrocycle is another workout.
  it.each([
    [{ ...NEXT, program: 'rpt', workoutNum: 1 }],
    [{ ...NEXT, macrocycleNum: 2, workoutNum: 1 }],
  ])('records a session of another workout with the same number: planning %j', async (workout) => {
    const [block] = await recordFocusSessions(repos, await focus.listBlocks(), TODAY, workout);
    expect(block?.pool).toEqual([recorded, hammer]);
  });

  it("stores nothing from the planned workout's own sets", async () => {
    const [block] = await recordFocusSessions(repos, await focus.listBlocks(), TODAY, { ...NEXT, workoutNum: 1 });
    expect(block?.pool).toEqual([cable, hammer]);
    expect((await focus.getBlock('curls'))?.pool).toEqual([cable, hammer]);
  });

  // #2363: Boring But Big's week 4 is a deload week. With four workouts a week, workouts 13 to 16
  // are in it, and 12 and 17 are either side of it.
  describe('a session in a deload week', () => {
    const BBB = '531-bbb';
    const pool = async (deload: FocusBlock['deload'], workoutNum: number, program = BBB) => {
      await focus.updateBlock('curls', { deload });
      const sets = [set(1), set(2)].map((record) => ({ ...record, program, workoutNum }));
      const liftRecord = new InMemoryLiftRecordRepository(new Map([[program, sets]]));
      const next = { program: BBB, macrocycleNum: 1, workoutNum: 18 };
      await recordFocusSessions({ ...repos, liftRecord }, await focus.listBlocks(), TODAY, next);
      return (await focus.getBlock('curls'))?.pool;
    };

    it.each([13, 16])('is not stored when Reduce cut it: workout %i', async (workoutNum) => {
      expect(await pool('reduce', workoutNum)).toEqual([cable, hammer]);
    });

    it.each([
      ['under No change', 'none', 13, BBB],
      ['under Reduce, in the training week before', 'reduce', 12, BBB],
      ['under Reduce, in the training week after', 'reduce', 17, BBB],
      ['under Reduce, in a program that no longer exists', 'reduce', 13, 'deleted-program'],
    ] as const)('is stored %s', async (_label, deload, workoutNum, program) => {
      expect(await pool(deload, workoutNum, program)).toEqual([recorded, hammer]);
    });
  });

  // #1230: a setup edit saved after the plan read the blocks is kept, not overwritten.
  it('records into the block as locked, keeping an edit saved since the blocks were read', async () => {
    const read = await focus.listBlocks();
    await focus.updateBlock('curls', { pool: [cable, { ...hammer, weight: 30 }] });
    const [block] = await recordFocusSessions(repos, read, TODAY, NEXT);
    expect((await focus.getBlock('curls'))?.pool).toEqual([recorded, { ...hammer, weight: 30 }]);
    expect(block?.pool).toEqual([recorded, { ...hammer, weight: 30 }]);
  });

  // #2595: the raise is the entry's own.
  it("raises a 5/3/1 wave lift's max by its raise once its 5/3/1 week is logged", async () => {
    const wave = { ...hammer, style: 'wave_531' as const, trainingMax: 100, waveStart: '2026-10-05', waveRaise: 10 };
    await focus.updateBlock('curls', { pool: [cable, wave] });
    // 2026-10-21 is in week 3 of the wave that began on 2026-10-05.
    const logged = [1, 2, 3].map((setNum) => ({ ...set(setNum), lift: 'Hammer Curl', date: new Date('2026-10-21T00:00:00.000Z') }));
    const liftRecord = new InMemoryLiftRecordRepository(new Map([['5-3-1', logged]]));
    await recordFocusSessions({ ...repos, liftRecord }, await focus.listBlocks(), TODAY, NEXT);
    expect((await focus.getBlock('curls'))?.pool[1]).toMatchObject({ trainingMax: 110, lastDate: '2026-10-21' });
  });

  it('writes nothing to a block that stopped being double since it was read', async () => {
    const read = await focus.listBlocks();
    await focus.updateBlock('curls', { progression: 'manual' });
    const [block] = await recordFocusSessions(repos, read, TODAY, NEXT);
    expect((await focus.getBlock('curls'))?.pool).toEqual([cable, hammer]);
    expect(block?.progression).toBe('manual');
  });
});

// Pairs with the catch on the equipment read in loadFocusBlocks (focus.util.ts, #2289): the
// focus.e2e.spec.ts successor tests are the success path.
describe('loadFocusBlocks and a failed equipment read (#2289)', () => {
  it('stores no successor, and the next read stores one picked from the equipment', async () => {
    const focus = new InMemoryFocusRepository();
    await focus.createBlock(october);
    const owned = ['dumbbells'] as const;
    const getEquipment = jest.fn().mockRejectedValueOnce(new Error('database down')).mockResolvedValue([...owned]);
    const userSettings = { getEquipment, getSettings: jest.fn() } as unknown as RepositoryBundle['userSettings'];

    const first = await loadFocusBlocks({ focus, userSettings }, TODAY);
    expect(first.map((b) => b.id)).toEqual(['october']);

    const second = await loadFocusBlocks({ focus, userSettings }, TODAY);
    const successor = second.find((b) => b.area === 'Triceps');
    expect(successor).toMatchObject({ start: '2026-11-01', pool: defaultFocusPool('Triceps', owned) });
    expect(defaultFocusPool('Triceps', owned)).not.toEqual(defaultFocusPool('Triceps'));
  });
});
