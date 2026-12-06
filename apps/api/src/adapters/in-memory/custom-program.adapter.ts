import { randomUUID } from 'crypto';
import { CustomProgramResponse, CustomProgramSpecRow, CustomProgramSummaryResponse } from '@lifting-logbook/types';
import { knownProgramFromSpec, withLengthWeeks, type KnownProgram } from '@lifting-logbook/core';
import { RecordNotFoundError } from '../../ports/errors';
import {
  CreateCustomProgramInput,
  ICustomProgramRepository,
  UpdateCustomProgramPatch,
} from '../../ports/ICustomProgramRepository';
import {
  StoredColumns,
  StoredSpecRow,
  assertLengthCoversBlock,
  holdsMaxColumn,
  loadPctColumn,
  progressionColumns,
  specKey,
  toSpecRow,
} from '../../custom-programs/custom-program-rows';

interface StoredProgram {
  id: string;
  name: string;
  description: string | null;
  baseTemplate: string | null;
  lengthWeeks: number | null;
  createdAt: Date;
  specs: StoredSpecRow[];
}

/** A spec row as the Prisma adapter writes it, keeping `stored`'s values for the fields it leaves out. */
function storedRow(s: CustomProgramSpecRow, stored?: StoredColumns): StoredSpecRow {
  return {
    week: s.week,
    offset: s.offset,
    lift: s.lift,
    increment: s.increment,
    order: s.order,
    sets: s.sets,
    reps: s.reps,
    amrap: s.amrap,
    warmUpPct: s.warmUpPct,
    wtDecrementPct: s.wtDecrementPct,
    activation: s.activation,
    weekType: s.weekType ?? null,
    loadPct: loadPctColumn(s, stored),
    holdsMax: holdsMaxColumn(s, stored),
    ...progressionColumns(s, stored),
  };
}

const byWeekThenOrder = (a: StoredSpecRow, b: StoredSpecRow): number => a.week - b.week || a.order - b.order;

/**
 * Custom programs for local development and the in-memory e2e specs (#1667). It refuses a length
 * shorter than the block, as the Prisma adapter does, but not a change that would end the current
 * macrocycle before a logged workout: that check reads the dashboard, sets and skips, which live
 * in other in-memory repositories.
 */
export class InMemoryCustomProgramRepository implements ICustomProgramRepository {
  private readonly store = new Map<string, StoredProgram>();

  async list(): Promise<CustomProgramSummaryResponse[]> {
    return this.newestFirst().map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      baseTemplate: p.baseTemplate,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  async listKnownPrograms(): Promise<KnownProgram[]> {
    return this.newestFirst().map((p) => {
      const specs = [...p.specs].sort((a, b) => a.week - b.week || a.offset - b.offset || a.order - b.order);
      return { ...knownProgramFromSpec(p.id, withLengthWeeks(specs, p.lengthWeeks)), name: p.name };
    });
  }

  async get(id: string): Promise<CustomProgramResponse> {
    return toResponse(this.find(id));
  }

  async exists(id: string): Promise<boolean> {
    return this.store.has(id);
  }

  async create(input: CreateCustomProgramInput): Promise<CustomProgramResponse> {
    assertLengthCoversBlock(input.lengthWeeks ?? null, input.specs);
    const program: StoredProgram = {
      id: randomUUID(),
      name: input.name,
      description: input.description ?? null,
      baseTemplate: input.baseTemplate ?? null,
      lengthWeeks: input.lengthWeeks ?? null,
      createdAt: new Date(),
      specs: input.specs.map((s) => storedRow(s)),
    };
    this.store.set(program.id, program);
    return toResponse(program);
  }

  async update(id: string, patch: UpdateCustomProgramPatch): Promise<CustomProgramResponse> {
    const existing = this.find(id);
    const lengthWeeks = patch.lengthWeeks !== undefined ? patch.lengthWeeks : existing.lengthWeeks;
    if (patch.lengthWeeks !== undefined || patch.specs !== undefined) {
      assertLengthCoversBlock(lengthWeeks, patch.specs ?? existing.specs);
    }
    const stored = new Map(existing.specs.map((s) => [specKey(s), s]));
    const updated: StoredProgram = {
      ...existing,
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.description !== undefined && { description: patch.description ?? null }),
      lengthWeeks,
      ...(patch.specs !== undefined && { specs: patch.specs.map((s) => storedRow(s, stored.get(specKey(s)))) }),
    };
    this.store.set(id, updated);
    return toResponse(updated);
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw notFound(id);
  }

  private find(id: string): StoredProgram {
    const program = this.store.get(id);
    if (!program) throw notFound(id);
    return program;
  }

  private newestFirst(): StoredProgram[] {
    return [...this.store.values()].reverse();
  }
}

function notFound(id: string): RecordNotFoundError {
  return new RecordNotFoundError(`Custom program ${id} not found`);
}

function toResponse(p: StoredProgram): CustomProgramResponse {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    baseTemplate: p.baseTemplate,
    lengthWeeks: p.lengthWeeks,
    createdAt: p.createdAt.toISOString(),
    specs: [...p.specs].sort(byWeekThenOrder).map(toSpecRow),
  };
}
