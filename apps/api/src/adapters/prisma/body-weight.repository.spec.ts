import { PrismaClient } from '@prisma/client';
import { BodyWeightEntry } from '@lifting-logbook/types';
import { PrismaBodyWeightRepository } from './body-weight.repository';

const USER = 'user-1';
const day = (i: number) => new Date(Date.UTC(2023, 0, 1 + i));
const batch: BodyWeightEntry[] = Array.from({ length: 1_000 }, (_, i) => ({ date: day(i), weight: 170 + (i % 20), unit: 'lbs' }));

function delegate() {
  // Each call stands for one statement sent to Postgres.
  return {
    deleteMany: jest.fn((args: unknown) => ({ op: 'deleteMany', args })),
    createMany: jest.fn((args: unknown) => ({ op: 'createMany', args })),
    upsert: jest.fn((args: unknown) => ({ op: 'upsert', args })),
  };
}

describe('PrismaBodyWeightRepository.recordBodyWeights (#2365)', () => {
  it('saves a batch in two statements whatever its size: the dates’ weigh-ins deleted, then the batch inserted', async () => {
    const bodyMeasurement = delegate();
    const $transaction = jest.fn().mockResolvedValue([]);
    const repo = new PrismaBodyWeightRepository({ bodyMeasurement, $transaction } as unknown as PrismaClient, USER);

    await repo.recordBodyWeights(batch);

    expect(bodyMeasurement.upsert).not.toHaveBeenCalled();
    expect(bodyMeasurement.deleteMany).toHaveBeenCalledTimes(1);
    expect(bodyMeasurement.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER, kind: 'weight', side: 'none', method: 'none', date: { in: batch.map((e) => e.date) } },
    });
    expect(bodyMeasurement.createMany).toHaveBeenCalledTimes(1);
    expect(bodyMeasurement.createMany).toHaveBeenCalledWith({
      data: batch.map(({ date, weight, unit }) => ({ userId: USER, date, kind: 'weight', side: 'none', value: weight, unit })),
      // A weigh-in another request saved between the two statements is kept, not a unique-key 500.
      skipDuplicates: true,
    });
    // On the base client both run in one transaction, the delete first, so all or none are saved.
    expect($transaction).toHaveBeenCalledTimes(1);
    expect($transaction.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ op: 'deleteMany' }),
      expect.objectContaining({ op: 'createMany' }),
    ]);
  });

  it('runs the same two statements in order on the request’s transaction client', async () => {
    const order: string[] = [];
    const bodyMeasurement = {
      deleteMany: jest.fn(async () => void order.push('deleteMany')),
      createMany: jest.fn(async () => void order.push('createMany')),
      upsert: jest.fn(),
    };
    // A transaction client has no $transaction (canStartTransaction).
    const repo = new PrismaBodyWeightRepository({ bodyMeasurement } as unknown as PrismaClient, USER);

    await repo.recordBodyWeights(batch);

    expect(order).toEqual(['deleteMany', 'createMany']);
    expect(bodyMeasurement.upsert).not.toHaveBeenCalled();
  });
});
