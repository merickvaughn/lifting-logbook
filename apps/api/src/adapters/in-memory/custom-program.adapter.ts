import { randomUUID } from 'crypto';
import { CustomProgramResponse, CustomProgramSummaryResponse } from '@lifting-logbook/types';
import {
  LiftingProgramSpec,
  knownProgramFromSpec,
  normalizeAmrap,
  withLengthWeeks,
  type KnownProgram,
} from '@lifting-logbook/core';
import { RecordNotFoundError } from '../../ports/errors';
import {
  CreateCustomProgramInput,
  ICustomProgramRepository,
  UpdateCustomProgramPatch,
} from '../../ports/ICustomProgramRepository';
import {
  StoredSpecRow,
  assertGroupsHaveMembers,
  assertOneWarmUpBasis,
  programWarmUpBasis,
  assertLengthCoversBlock,
  specKey,
  storedRow,
  toLiftingSpec,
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

const byWeekThenOrder = (a: StoredSpecRow, b: StoredSpecRow): number => a.week - b.week || a.order - b.order;

/** A spec row the workout code wrote back (a spec import), as stored. */
function fromLiftingSpec(r: LiftingProgramSpec): StoredSpecRow {
  return {
    week: r.week,
    offset: r.offset,
    lift: r.lift,
    increment: r.increment,
    order: r.order,
    sets: r.sets,
    reps: r.reps,
    amrap: normalizeAmrap(r.amrap),
    warmUpPct: r.warmUpPct,
    wtDecrementPct: r.wtDecrementPct,
    activation: r.activation,
    weekType: r.weekType ?? null,
    progression: r.progression ?? null,
    repsLow: r.repsLow ?? null,
    loadPct: r.loadPct ?? null,
    holdsMax: r.holdsMax === true ? true : null,
    group: r.group ?? null,
    groupTiming: r.groupTiming ?? null,
    lastSet: r.lastSet ?? null,
    modifications: [...(r.modifications ?? [])],
    ascending: r.ascending === true ? true : null,
    setReps: [...(r.setReps ?? [])],
    warmUpBasis: r.warmUpBasis === 'training_max' ? 'training_max' : null,
  };
}

/**
 * Custom programs for local development and the in-memory e2e specs (#1667). It refuses a length
 * shorter than the block, as the Prisma adapter does, but not a change that would end the current
 * macrocycle before a logged workout: that check reads the dashboard, sets and skips, which live
 * in other in-memory repositories.
 *
 * Its spec rows are also what the bundle's `InMemoryLiftingProgramSpecRepository` serves and
 * imports for a custom program, as the Prisma adapters share the `CustomProgramSpec` table, so a
 * program created here can be switched to and trained.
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
    const specs = input.specs.map((s) => storedRow(s));
    assertGroupsHaveMembers(specs);
    assertOneWarmUpBasis(specs);
    const program: StoredProgram = {
      id: randomUUID(),
      name: input.name,
      description: input.description ?? null,
      baseTemplate: input.baseTemplate ?? null,
      lengthWeeks: input.lengthWeeks ?? null,
      createdAt: new Date(),
      specs,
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
    const basis = programWarmUpBasis(stored.values());
    const specs = patch.specs?.map((s) => storedRow(s, stored.get(specKey(s)), basis));
    if (specs) assertGroupsHaveMembers(specs);
    if (specs) assertOneWarmUpBasis(specs);
    const updated: StoredProgram = {
      ...existing,
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.description !== undefined && { description: patch.description ?? null }),
      lengthWeeks,
      ...(specs !== undefined && { specs }),
    };
    this.store.set(id, updated);
    return toResponse(updated);
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw notFound(id);
  }

  /** {@link exists}, for the spec repository's synchronous lookups. */
  has(id: string): boolean {
    return this.store.has(id);
  }

  /** The program's rows as the workout code reads them, without its length, or none for an unknown id. */
  storedSpec(id: string): LiftingProgramSpec[] {
    return [...(this.store.get(id)?.specs ?? [])].sort(byWeekThenOrder).map(toLiftingSpec);
  }

  /** {@link storedSpec} with the program's length on each row, as `getProgramSpec` returns it (#1552). */
  programSpec(id: string): LiftingProgramSpec[] {
    const program = this.store.get(id);
    return program ? withLengthWeeks(this.storedSpec(id), program.lengthWeeks) : [];
  }

  /** Replaces the program's rows with a spec import's result. The caller has checked the id exists. */
  replaceSpec(id: string, rows: LiftingProgramSpec[]): void {
    const program = this.find(id);
    this.store.set(id, { ...program, specs: rows.map(fromLiftingSpec) });
  }

  /** Every program with its name and rows, for the data export (#1547). */
  exportRows(): { id: string; name: string; specs: LiftingProgramSpec[] }[] {
    return [...this.store.values()].map((p) => ({ id: p.id, name: p.name, specs: this.storedSpec(p.id) }));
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
