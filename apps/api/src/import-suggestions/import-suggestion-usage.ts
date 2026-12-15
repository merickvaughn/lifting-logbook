import { Provider } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { trace } from '@opentelemetry/api';
import { PrismaService } from '../adapters/prisma/prisma.service';
import { setRlsUserContext } from '../adapters/prisma/rls-context';
import type { IImportSuggestionUsage } from '../ports/IImportSuggestionUsage';
import { IMPORT_SUGGESTION_USAGE, SUPPLEMENT_SUGGESTION_USAGE } from '../ports/tokens';

const HOUR_MS = 3_600_000;
/** Advisory lock class for the per-user count, apart from the macrocycle lock's (decision 13). */
const USAGE_LOCK_CLASS = 1174;
/** The supplement AI suggestions' count (#1381), apart from the import count's lock. */
const SUPPLEMENT_USAGE_LOCK_CLASS = 1381;

/** The minimal client this needs, so a test can run two against one database as two instances. */
type TransactionalClient = {
  $transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number; maxWait?: number }): Promise<T>;
};

/**
 * How long a count may run, and how long it may wait for a pooled connection to start (#1767).
 * Before #2370 a lifter's requests queued on the per-user lock while each held a connection, so a
 * burst of them left the rest waiting for one. Prisma's default wait (2 s) failed such a burst
 * under load with "Unable to start a transaction in the given time"; the wait now matches the
 * transaction's own budget. Other users' counts and other code still share the pool.
 */
const COUNT_TX_OPTIONS = { timeout: 5_000, maxWait: 5_000 } as const;

/** The three calls the count makes on its table; both usage tables have this shape. */
interface UsageTable {
  deleteMany(args: { where: { userId: string; usedAt: { lte: Date } } }): Promise<unknown>;
  findMany(args: {
    where: { userId: string; usedAt: { gt: Date } };
    orderBy: { usedAt: 'asc' };
    select: { usedAt: true };
  }): Promise<Array<{ usedAt: Date }>>;
  create(args: { data: { userId: string; usedAt: Date } }): Promise<unknown>;
}

/** Which table and advisory lock a count uses. */
export interface UsageCountConfig {
  lockClass: number;
  spanPrefix: string;
  table: (tx: Prisma.TransactionClient) => UsageTable;
}

const IMPORT_COUNT: UsageCountConfig = {
  lockClass: USAGE_LOCK_CLASS,
  spanPrefix: 'import_suggestion_usage',
  table: (tx) => tx.importSuggestionUsage,
};

export const SUPPLEMENT_COUNT: UsageCountConfig = {
  lockClass: SUPPLEMENT_USAGE_LOCK_CLASS,
  spanPrefix: 'supplement_suggestion_usage',
  table: (tx) => tx.supplementSuggestionUsage,
};

/**
 * The hourly count in `import_suggestion_usage` (#1174, decision 12), or with `SUPPLEMENT_COUNT` the one in `supplement_suggestion_usage` (#1381). Each call runs its own short
 * transaction as the user, outside any request transaction, and takes a per-user advisory lock so
 * two instances counting at once can't both take the tenth request.
 *
 * Within one instance, a lifter's counts also wait their turn in memory before their transaction
 * starts (#2370). The transaction's `timeout` runs from its start, so a count that waited on the
 * advisory lock behind its own instance's queue spent its budget waiting. On an idle machine
 * one count's own work takes tens of milliseconds; under load, 20 at once ran past 5 s. Now the
 * lock waits only on other instances' counts, and a queued count holds no pooled connection.
 */
export class PrismaImportSuggestionUsage implements IImportSuggestionUsage {
  private readonly tracer = trace.getTracer('import-suggestion-usage');
  /** Each lifter's last queued count in this instance, removed once it settles with none behind it. */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: TransactionalClient,
    private readonly config: UsageCountConfig = IMPORT_COUNT,
  ) {}

  tryConsume(userId: string, now: Date, limit: number): Promise<{ allowed: true } | { allowed: false; retryAt: Date }> {
    const previous = this.queues.get(userId) ?? Promise.resolve();
    const count = previous.then(
      () => this.count(userId, now, limit),
      () => this.count(userId, now, limit),
    );
    this.queues.set(userId, count);
    const forget = () => {
      if (this.queues.get(userId) === count) this.queues.delete(userId);
    };
    count.then(forget, forget);
    return count;
  }

  private count(userId: string, now: Date, limit: number): Promise<{ allowed: true } | { allowed: false; retryAt: Date }> {
    return this.prisma.$transaction(
      async (tx) => {
        await setRlsUserContext(this.tracer, tx, userId);
        // Raw SQL isn't auto-traced (ADR-024).
        await this.tracer.startActiveSpan(`${this.config.spanPrefix}.lock`, async (span) => {
          try {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(${this.config.lockClass}::int, hashtext(${userId}))`;
          } finally {
            span.end();
          }
        });
        const since = new Date(now.getTime() - HOUR_MS);
        const table = this.config.table(tx);
        await table.deleteMany({ where: { userId, usedAt: { lte: since } } });
        const recent = await table.findMany({
          where: { userId, usedAt: { gt: since } },
          orderBy: { usedAt: 'asc' },
          select: { usedAt: true },
        });
        const blocking = recent[recent.length - limit];
        if (blocking) return { allowed: false as const, retryAt: new Date(blocking.usedAt.getTime() + HOUR_MS) };
        await table.create({ data: { userId, usedAt: now } });
        return { allowed: true as const };
      },
      COUNT_TX_OPTIONS,
    );
  }
}

/** The same count for the in-memory API, held per process. */
export class InMemoryImportSuggestionUsage implements IImportSuggestionUsage {
  private readonly used = new Map<string, Date[]>();

  async tryConsume(userId: string, now: Date, limit: number): Promise<{ allowed: true } | { allowed: false; retryAt: Date }> {
    const since = now.getTime() - HOUR_MS;
    const recent = (this.used.get(userId) ?? []).filter((d) => d.getTime() > since);
    const blocking = recent[recent.length - limit];
    if (blocking) {
      this.used.set(userId, recent);
      return { allowed: false, retryAt: new Date(blocking.getTime() + HOUR_MS) };
    }
    this.used.set(userId, [...recent, now]);
    return { allowed: true };
  }
}

export const importSuggestionUsageProvider: Provider = {
  provide: IMPORT_SUGGESTION_USAGE,
  useFactory: (prisma: PrismaService | null) =>
    prisma ? new PrismaImportSuggestionUsage(prisma) : new InMemoryImportSuggestionUsage(),
  inject: [{ token: PrismaService, optional: true }],
};

export const supplementSuggestionUsageProvider: Provider = {
  provide: SUPPLEMENT_SUGGESTION_USAGE,
  useFactory: (prisma: PrismaService | null) =>
    prisma ? new PrismaImportSuggestionUsage(prisma, SUPPLEMENT_COUNT) : new InMemoryImportSuggestionUsage(),
  inject: [{ token: PrismaService, optional: true }],
};
