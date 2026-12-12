import { LiftRecord, buildLiftRecordId } from '@lifting-logbook/core';
import { InMemoryLiftRecordRepository } from './lift-record.adapter';

const PROGRAM = '5-3-1';
const SET: LiftRecord = {
  program: PROGRAM,
  macrocycleNum: 1,
  workoutNum: 1,
  date: new Date('2026-04-20T00:00:00.000Z'),
  lift: 'Bench Press',
  setNum: 1,
  weight: 200,
  reps: 5,
  notes: '',
  setStyle: 'drop',
  stages: [{ weight: 150, reps: 5 }],
};
const ID = buildLiftRecordId(PROGRAM, SET);

/** A drop set's stages must each be lighter than the stage before: the rule #1779 races on. */
const dropRule = (weight?: number, stage?: number) => async (stored: LiftRecord) => {
  const w = weight ?? stored.weight;
  const s = stage ?? stored.stages?.[0]?.weight ?? 0;
  if (!(s < w)) throw new Error(`stage ${s} is not lighter than ${w}`);
};

describe('InMemoryLiftRecordRepository modification amounts (#2156)', () => {
  const WITH: LiftRecord = { ...SET, setStyle: undefined, stages: undefined, modifications: ['vest', 'chains'], modificationAmounts: { vest: 20, chains: 40 } };
  const withId = buildLiftRecordId(PROGRAM, WITH);
  let repo: InMemoryLiftRecordRepository;
  beforeEach(() => {
    repo = new InMemoryLiftRecordRepository(new Map([[PROGRAM, [WITH]]]));
  });

  it('keeps the amounts when the update leaves the modifications alone', async () => {
    const updated = await repo.updateLiftRecord(PROGRAM, withId, { weight: 210 });
    expect(updated?.modificationAmounts).toEqual({ vest: 20, chains: 40 });
  });

  it('drops the amount of a modification an update removes, and keeps the other', async () => {
    const updated = await repo.updateLiftRecord(PROGRAM, withId, { modifications: ['vest'] });
    expect(updated?.modifications).toEqual(['vest']);
    expect(updated?.modificationAmounts).toEqual({ vest: 20 });
  });

  it('drops every amount when the update clears the modifications', async () => {
    const updated = await repo.updateLiftRecord(PROGRAM, withId, { modifications: [] });
    expect(updated?.modificationAmounts).toBeUndefined();
  });

  it('takes the amounts an update gives', async () => {
    const updated = await repo.updateLiftRecord(PROGRAM, withId, { modificationAmounts: { vest: 25, chains: 40 } });
    expect(updated?.modificationAmounts).toEqual({ vest: 25, chains: 40 });
  });
});

describe('InMemoryLiftRecordRepository.updateLiftRecord with a check (#1779)', () => {
  let repo: InMemoryLiftRecordRepository;
  beforeEach(() => {
    repo = new InMemoryLiftRecordRepository(new Map([[PROGRAM, [SET]]]));
  });

  it('runs the check against the stored set and writes when it passes', async () => {
    const seen: LiftRecord[] = [];
    const updated = await repo.updateLiftRecord(PROGRAM, ID, { weight: 160 }, async (stored) => {
      seen.push(stored);
    });
    expect(seen).toEqual([SET]);
    expect(updated?.weight).toBe(160);
  });

  it('writes nothing when the check throws', async () => {
    await expect(repo.updateLiftRecord(PROGRAM, ID, { weight: 140 }, dropRule(140))).rejects.toThrow('not lighter');
    expect((await repo.getAllLiftRecords(PROGRAM))[0]?.weight).toBe(200);
  });

  it('returns null without running the check when there is no such set', async () => {
    const check = jest.fn(async () => undefined);
    expect(await repo.updateLiftRecord(PROGRAM, `${ID}9`, { weight: 160 }, check)).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it('checks again against an update that landed while its check ran', async () => {
    // Each update alone keeps the drop set valid; together (weight 160, stage 170) they don't.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const lowerWeight = repo.updateLiftRecord(PROGRAM, ID, { weight: 160 }, async (stored) => {
      await held;
      await dropRule(160)(stored);
    });
    await repo.updateLiftRecord(PROGRAM, ID, { stages: [{ weight: 170, reps: 5 }] }, dropRule(undefined, 170));
    release();

    await expect(lowerWeight).rejects.toThrow('stage 170 is not lighter than 160');
    const [stored] = await repo.getAllLiftRecords(PROGRAM);
    expect([stored?.weight, stored?.stages?.[0]?.weight]).toEqual([200, 170]);
  });
});
