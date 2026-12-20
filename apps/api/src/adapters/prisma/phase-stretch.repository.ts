import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { parseIsoDate, settingPhase, toIsoDate } from '@lifting-logbook/core';
import { PhaseSetting, PhaseStretch } from '@lifting-logbook/types';
import { CreatePhaseStretchInput, IPhaseStretchRepository, UpdatePhaseStretchPatch } from '../../ports/IPhaseStretchRepository';
import { PhaseStretchNotFoundError } from '../../ports/errors';
import { canStartTransaction, runBatch } from './prisma-tx.util';

/**
 * Seeds the phase-stretch lock's hash, so it is a different lock from the user's other advisory
 * locks (see MACROCYCLE_LOCK_NAMESPACE). Arbitrary, but fixed.
 */
export const PHASE_STRETCH_LOCK_NAMESPACE = 1562;

const tracer = trace.getTracer('prisma-phase-stretch-repository');

interface PhaseStretchRow {
  id: string;
  userId: string;
  setting: string;
  phase: string;
  startDate: Date;
  endDate: Date | null;
  focusSuggestionDismissed: boolean;
  createdAt: Date;
}

// A `DATE` column is written and read by Prisma as midnight UTC on the day.
const toDbDate = parseIsoDate;
const fromDbDate = toIsoDate;

export class PrismaPhaseStretchRepository implements IPhaseStretchRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  /**
   * A transaction-scoped advisory lock on this user's setting, held until the request's RLS
   * transaction ends. Raw SQL emits no span of its own (ADR-024), hence the manual one. With the
   * base client, outside a request, the statement is its own transaction and the lock is released
   * at once: only the request path, where every write runs, needs it.
   */
  async lockSetting(setting: PhaseSetting): Promise<void> {
    await tracer.startActiveSpan('phase_stretch.lock', async (span) => {
      try {
        span.setAttribute('lock.in_transaction', !canStartTransaction(this.prisma));
        span.setAttribute('phase.setting', setting);
        // void doesn't deserialize, hence the cast to text.
        await this.prisma.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${this.userId} || ':' || ${setting}, ${PHASE_STRETCH_LOCK_NAMESPACE}))::text`;
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async list(): Promise<PhaseStretch[]> {
    const rows = await this.prisma.phaseStretch.findMany({
      where: { userId: this.userId },
      orderBy: [{ setting: 'asc' }, { startDate: 'asc' }],
    });
    return rows.map(toPhaseStretch);
  }

  async create(input: CreatePhaseStretchInput, endOpen?: { id: string; endDate: string }): Promise<PhaseStretch> {
    const id = randomUUID();
    // One batch, so the open stretch is ended only if the new one is stored: inside the request's
    // transaction it already is one, and with the base client runBatch opens one.
    await runBatch(this.prisma, (db) => [
      ...(endOpen === undefined
        ? []
        : [
            db.phaseStretch.updateMany({
              where: { id: endOpen.id, userId: this.userId },
              data: { endDate: toDbDate(endOpen.endDate) },
            }),
          ]),
      db.phaseStretch.create({
        data: {
          id,
          userId: this.userId,
          setting: input.setting,
          phase: input.phase,
          startDate: toDbDate(input.startDate),
          endDate: input.endDate === null ? null : toDbDate(input.endDate),
        },
      }),
    ]);
    return toPhaseStretch(await this.prisma.phaseStretch.findUniqueOrThrow({ where: { id } }));
  }

  async update(id: string, patch: UpdatePhaseStretchPatch): Promise<PhaseStretch> {
    // The PK is `id` alone, so guard on userId, as PrismaSavedGroupRepository does.
    const owned = await this.prisma.phaseStretch.findFirst({ where: { id, userId: this.userId } });
    if (!owned) throw new PhaseStretchNotFoundError(id);
    try {
      const row = await this.prisma.phaseStretch.update({
        where: { id },
        data: {
          ...(patch.phase !== undefined ? { phase: patch.phase } : {}),
          ...(patch.startDate !== undefined ? { startDate: toDbDate(patch.startDate) } : {}),
          ...(patch.endDate !== undefined ? { endDate: patch.endDate === null ? null : toDbDate(patch.endDate) } : {}),
          ...(patch.focusSuggestionDismissed !== undefined ? { focusSuggestionDismissed: patch.focusSuggestionDismissed } : {}),
        },
      });
      return toPhaseStretch(row);
    } catch (e) {
      // A row can go between the ownership read and the write; P2025 is the documented not found.
      if (e instanceof PrismaClientKnownRequestError && e.code === 'P2025') throw new PhaseStretchNotFoundError(id);
      throw e;
    }
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.phaseStretch.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new PhaseStretchNotFoundError(id);
  }
}

function toPhaseStretch(row: PhaseStretchRow): PhaseStretch {
  // The table's CHECK constraint holds the setting, and the API checks the phase against it.
  const checked = settingPhase(row.setting, row.phase);
  if (checked === undefined) throw new Error(`phase_stretch ${row.id} holds ${row.setting} phase '${row.phase}'`);
  return {
    id: row.id,
    userId: row.userId,
    ...checked,
    startDate: fromDbDate(row.startDate),
    endDate: row.endDate === null ? null : fromDbDate(row.endDate),
    focusSuggestionDismissed: row.focusSuggestionDismissed,
    createdAt: row.createdAt,
  };
}
