import { ImportBatch, PrismaClient } from '@prisma/client';
import { ImportPreImage } from '@lifting-logbook/core';
import { ImportKind } from '@lifting-logbook/types';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  BatchMacrocycles,
  IImportBatchRepository,
  ImportBatchRecord,
  ImportBatchSummaryRecord,
  KeyNumbers,
  PRE_IMAGE_KEY_NUMBER,
} from '../../ports/IImportBatchRepository';
import { batchMacrocyclesJson, parseBatchMacrocycles } from './import-batch-json';

const tracer = trace.getTracer('prisma-import-batch-repository');

interface SummaryRow {
  id: string;
  program: string;
  createdAt: Date;
  macrocycles: ImportBatch['macrocycles'];
  sourceId: string | null;
  sourceProgram: string | null;
  sourceCreatedAt: Date | null;
  createdNums: string[];
  lifts: string[];
}

export class PrismaImportBatchRepository implements IImportBatchRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async save(batch: ImportBatchRecord): Promise<void> {
    await this.prisma.importBatch.create({
      data: {
        id: batch.id,
        userId: this.userId,
        program: batch.program,
        destination: batch.destination,
        preImage: batch.preImage as object,
        groupId: batch.groupId ?? null,
        // The import's own time, taken under its lock, so undo orders batches as they were written.
        createdAt: batch.createdAt,
        ...(batch.macrocycles ? { macrocycles: batchMacrocyclesJson(batch.macrocycles) } : {}),
      },
    });
  }

  async findById(id: string, userId: string): Promise<ImportBatchRecord | null> {
    const row = await this.prisma.importBatch.findFirst({
      where: { id, userId },
    });
    return row ? toRecord(row) : null;
  }

  async listGroup(groupId: string): Promise<ImportBatchRecord[]> {
    const rows = await this.prisma.importBatch.findMany({
      where: { userId: this.userId, groupId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toRecord);
  }

  async listSummaries(program: string, destination: ImportKind): Promise<ImportBatchSummaryRecord[]> {
    // The created keys' numbers are read in the database, as `createdNumberedKeys` and
    // `preImageKeyNumber` read them, so no pre-image is loaded. Raw SQL isn't auto-traced (ADR-024).
    return tracer.startActiveSpan('import_batch.list_summaries', async (span) => {
      try {
        const rows = await this.prisma.$queryRaw<SummaryRow[]>`
          SELECT b."id", b."program", b."createdAt", b."macrocycles",
            s."id" AS "sourceId", s."program" AS "sourceProgram", s."createdAt" AS "sourceCreatedAt",
            COALESCE((
              SELECT array_agg(DISTINCT key.num)::text[]
              FROM jsonb_each(b."preImage") AS e(k, v),
                LATERAL (SELECT substring(e.k from ${PRE_IMAGE_KEY_NUMBER})::numeric AS num) AS key
              WHERE key.num IS NOT NULL AND e.v->>'kind' = 'created'
            ), '{}') AS "createdNums",
            -- A training-maxes batch's keys are its lifts (#3302); a lift-records batch's are sets.
            CASE WHEN b."destination" = 'training-maxes'
              THEN ARRAY(SELECT jsonb_object_keys(b."preImage"))
              ELSE '{}'::text[] END AS "lifts"
          FROM "import_batch" b
            LEFT JOIN "import_batch" s ON s."id" = b."groupId" AND s."userId" = ${this.userId}
          WHERE b."userId" = ${this.userId} AND b."program" = ${program} AND b."destination" = ${destination}
          ORDER BY b."createdAt" DESC, b."id" DESC`;
        span.setAttribute('import_batch.count', rows.length);
        return rows.map((row) => ({
          id: row.id,
          program: row.program,
          createdAt: row.createdAt,
          source:
            row.sourceId && row.sourceProgram && row.sourceCreatedAt
              ? { id: row.sourceId, program: row.sourceProgram, createdAt: row.sourceCreatedAt }
              : null,
          macrocycles: parseBatchMacrocycles(row.macrocycles),
          createdNums: row.createdNums.map(Number),
          // Sorted here, not in SQL, so the order doesn't depend on the database's collation.
          lifts: [...row.lifts].sort(),
        }));
      } catch (err) {
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async deleteById(id: string, userId: string): Promise<void> {
    await this.prisma.importBatch.deleteMany({ where: { id, userId } });
  }

  async listWithKeysOn(program: string, destination: ImportKind, which: KeyNumbers): Promise<ImportBatchRecord[]> {
    if ('on' in which && which.on.length === 0) return [];
    const nums = 'on' in which ? [...which.on] : [...which.except];
    // Raw SQL isn't auto-traced (ADR-024), so the filter gets a span.
    return tracer.startActiveSpan('import_batch.list_with_keys_on', async (span) => {
      try {
        span.setAttribute('import_batch.mode', 'on' in which ? 'on' : 'except');
        span.setAttribute('import_batch.numbers', nums.length);
        // The key's number as `preImageKeyNumber` reads it; numeric, so a long digit run can't
        // overflow the cast. A key with no number matches neither way.
        const rows = await this.prisma.$queryRaw<ImportBatch[]>`
          SELECT b."id", b."userId", b."program", b."destination", b."preImage", b."createdAt", b."groupId", b."macrocycles" FROM "import_batch" b
          WHERE b."userId" = ${this.userId} AND b."program" = ${program} AND b."destination" = ${destination}
            AND EXISTS (
              SELECT 1 FROM jsonb_object_keys(b."preImage") AS k,
                LATERAL (SELECT substring(k from ${PRE_IMAGE_KEY_NUMBER})::numeric AS num) AS key
              WHERE key.num IS NOT NULL
                AND (key.num = ANY(${nums}::numeric[])) = ${'on' in which}
            )`;
        span.setAttribute('import_batch.count', rows.length);
        return rows.map(toRecord);
      } catch (err) {
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async listWithKeys(destination: ImportKind, keys: readonly string[]): Promise<ImportBatchRecord[]> {
    if (keys.length === 0) return [];
    // Raw SQL isn't auto-traced (ADR-024), so the filter gets a span.
    return tracer.startActiveSpan('import_batch.list_with_keys', async (span) => {
      try {
        span.setAttribute('import_batch.keys', keys.length);
        const rows = await this.prisma.$queryRaw<ImportBatch[]>`
          SELECT b."id", b."userId", b."program", b."destination", b."preImage", b."createdAt", b."groupId", b."macrocycles" FROM "import_batch" b
          WHERE b."userId" = ${this.userId} AND b."destination" = ${destination}
            AND EXISTS (SELECT 1 FROM jsonb_object_keys(b."preImage") AS k WHERE k = ANY(${[...keys]}::text[]))`;
        span.setAttribute('import_batch.count', rows.length);
        return rows.map(toRecord);
      } catch (err) {
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async updatePreImages(updates: ReadonlyArray<{ id: string; preImage: ImportPreImage }>): Promise<void> {
    if (updates.length === 0) return;
    const ids = updates.map((u) => u.id);
    const preImages = updates.map((u) => JSON.stringify(u.preImage));
    // One statement rather than one per batch: 50 batches of 400 keys took about 2.4 s one at a
    // time and about 0.1 s together (ADR-042). Raw SQL isn't auto-traced (ADR-024), hence the span.
    await tracer.startActiveSpan('import_batch.update_pre_images', async (span) => {
      try {
        span.setAttribute('import_batch.count', updates.length);
        await this.prisma.$executeRaw`
          UPDATE "import_batch" AS b SET "preImage" = u.pre::jsonb
          FROM unnest(${ids}::text[], ${preImages}::text[]) AS u(id, pre)
          WHERE b."id" = u.id AND b."userId" = ${this.userId}`;
      } catch (err) {
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async listChoosing(macrocycleId: string): Promise<ImportBatchRecord[]> {
    // Raw SQL isn't auto-traced (ADR-024), so the filter gets a span.
    return tracer.startActiveSpan('import_batch.list_choosing', async (span) => {
      try {
        const rows = await this.prisma.$queryRaw<ImportBatch[]>`
          SELECT b."id", b."userId", b."program", b."destination", b."preImage", b."createdAt", b."groupId", b."macrocycles" FROM "import_batch" b
          WHERE b."userId" = ${this.userId}
            AND b."macrocycles"->'chosen' @> ${JSON.stringify([{ id: macrocycleId }])}::jsonb`;
        span.setAttribute('import_batch.count', rows.length);
        return rows.map(toRecord);
      } catch (err) {
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async updateMacrocycles(id: string, macrocycles: BatchMacrocycles): Promise<void> {
    await this.prisma.importBatch.updateMany({
      where: { id, userId: this.userId },
      data: { macrocycles: batchMacrocyclesJson(macrocycles) },
    });
  }

  async listByIds(ids: readonly string[]): Promise<ImportBatchRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.importBatch.findMany({ where: { userId: this.userId, id: { in: [...ids] } } });
    return rows.map(toRecord);
  }

  async listOverwrites(): Promise<Array<{ id: string; createdAt: Date; snapshotId: string }>> {
    // Raw SQL isn't auto-traced (ADR-024), so the filter gets a span.
    return tracer.startActiveSpan('import_batch.list_overwrites', async (span) => {
      try {
        const rows = await this.prisma.$queryRaw<Array<{ id: string; createdAt: Date; snapshotId: string }>>`
          SELECT b."id", b."createdAt", COALESCE(b."macrocycles"->'overwrite'->>'snapshotId', '') AS "snapshotId"
          FROM "import_batch" b
          WHERE b."userId" = ${this.userId} AND jsonb_typeof(b."macrocycles"->'overwrite') = 'object'`;
        span.setAttribute('import_batch.count', rows.length);
        return rows;
      } catch (err) {
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    });
  }
}

function toRecord(row: ImportBatch): ImportBatchRecord {
  return {
    id: row.id,
    userId: row.userId,
    program: row.program,
    destination: row.destination as ImportKind,
    preImage: row.preImage as unknown as ImportPreImage,
    createdAt: row.createdAt,
    groupId: row.groupId,
    macrocycles: parseBatchMacrocycles(row.macrocycles),
  };
}
