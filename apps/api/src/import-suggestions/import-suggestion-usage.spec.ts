// The in-instance queue in front of the hourly count's transaction (#2370). The count itself, and
// the advisory lock across instances, are covered against Postgres in
// import-suggestion-usage.db.e2e.spec.ts.
import { Prisma } from '@prisma/client';
import { PrismaImportSuggestionUsage } from './import-suggestion-usage';

/** A client whose transactions run until released, recording how many of each user's are open. */
function fakeClient() {
  const open = new Map<string, number>();
  const maxOpen = new Map<string, number>();
  const pending: Array<{ release: () => void; fail: (error: Error) => void }> = [];
  let userOfNext: string[] = [];

  const tx = {
    $executeRaw: jest.fn(async () => 0),
    importSuggestionUsage: {
      deleteMany: jest.fn(async () => undefined),
      findMany: jest.fn(async () => []),
      create: jest.fn(async () => undefined),
    },
  };

  const client = {
    $transaction: jest.fn(<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => {
      const user = userOfNext.shift() ?? '?';
      open.set(user, (open.get(user) ?? 0) + 1);
      maxOpen.set(user, Math.max(maxOpen.get(user) ?? 0, open.get(user) ?? 0));
      return new Promise<T>((resolve, reject) => {
        const close = () => open.set(user, (open.get(user) ?? 1) - 1);
        pending.push({
          release: () => {
            close();
            fn(tx as unknown as Prisma.TransactionClient).then(resolve, reject);
          },
          fail: (error) => {
            close();
            reject(error);
          },
        });
      });
    }),
  };

  return {
    client,
    maxOpen,
    pending,
    expectUsers: (users: string[]) => {
      userOfNext = users;
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const NOW = new Date('2026-12-14T10:00:00Z');

describe('PrismaImportSuggestionUsage queue (#2370)', () => {
  it('starts a lifter’s next count only once the one before it has finished', async () => {
    const fake = fakeClient();
    fake.expectUsers(['a', 'a', 'a']);
    const usage = new PrismaImportSuggestionUsage(fake.client);

    const results = [usage.tryConsume('a', NOW, 10), usage.tryConsume('a', NOW, 10), usage.tryConsume('a', NOW, 10)];
    await flush();
    expect(fake.client.$transaction).toHaveBeenCalledTimes(1);

    for (let started = 1; started <= 3; started++) {
      fake.pending[started - 1]?.release();
      await flush();
      expect(fake.client.$transaction).toHaveBeenCalledTimes(Math.min(started + 1, 3));
    }
    await expect(Promise.all(results)).resolves.toEqual([{ allowed: true }, { allowed: true }, { allowed: true }]);
    expect(fake.maxOpen.get('a')).toBe(1);
  });

  it('counts two lifters at the same time', async () => {
    const fake = fakeClient();
    fake.expectUsers(['a', 'b']);
    const usage = new PrismaImportSuggestionUsage(fake.client);

    const results = [usage.tryConsume('a', NOW, 10), usage.tryConsume('b', NOW, 10)];
    await flush();
    expect(fake.client.$transaction).toHaveBeenCalledTimes(2);

    fake.pending.forEach((p) => p.release());
    await expect(Promise.all(results)).resolves.toEqual([{ allowed: true }, { allowed: true }]);
  });

  it('runs a lifter’s next count after one that failed, and still reports the failure', async () => {
    const fake = fakeClient();
    fake.expectUsers(['a', 'a']);
    const usage = new PrismaImportSuggestionUsage(fake.client);

    const failed = usage.tryConsume('a', NOW, 10);
    const next = usage.tryConsume('a', NOW, 10);
    await flush();
    fake.pending[0]?.fail(new Error('Transaction already closed'));
    await expect(failed).rejects.toThrow('Transaction already closed');
    await flush();

    expect(fake.client.$transaction).toHaveBeenCalledTimes(2);
    fake.pending[1]?.release();
    await expect(next).resolves.toEqual({ allowed: true });
  });
});
