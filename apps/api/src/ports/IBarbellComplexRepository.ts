import { BarbellComplex, ComplexComponent, ComplexInterval } from '@lifting-logbook/types';

export interface CreateBarbellComplexInput {
  name: string;
  components: ComplexComponent[];
  interval: ComplexInterval | null;
  trainingMax: number | null;
}

export interface UpdateBarbellComplexPatch {
  name?: string;
  components?: ComplexComponent[];
  /** `null` clears the timing; absent keeps it. */
  interval?: ComplexInterval | null;
  /** `null` clears the complex's own training max; absent keeps it. */
  trainingMax?: number | null;
}

/**
 * Per-user store of barbell complex definitions (#1495). The owning userId is bound to the adapter
 * at construction time (via the repository factory), never passed per call, like the other
 * per-user repositories.
 */
export interface IBarbellComplexRepository {
  /** Every complex of this user, by name. */
  list(): Promise<BarbellComplex[]>;

  /** Throws `BarbellComplexConflictError` if this user has a complex of that name. */
  create(input: CreateBarbellComplexInput): Promise<BarbellComplex>;

  /**
   * Throws `BarbellComplexNotFoundError` for an unknown id, and `BarbellComplexConflictError` if
   * the new name is taken.
   */
  update(id: string, patch: UpdateBarbellComplexPatch): Promise<BarbellComplex>;

  /**
   * Removes a complex. Logged sets name a complex by its name, so none refers to the row. A program
   * row that names it plans nothing for it from then on. Throws `BarbellComplexNotFoundError` for an
   * unknown id.
   */
  delete(id: string): Promise<void>;
}
