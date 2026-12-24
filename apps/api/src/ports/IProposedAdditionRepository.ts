import { ProposedAddition } from '@lifting-logbook/types';

export interface CreateProposedAdditionInput {
  lift: string;
  programId: string | null;
  day: number | null;
  note: string | null;
}

/** A field left out keeps its value. */
export type UpdateProposedAdditionPatch = Partial<CreateProposedAdditionInput>;

/**
 * Per-user store of proposed additions (#2853): lifts the lifter might add to a program, kept apart
 * from any program's plan. The owning userId is bound to the adapter at construction time (via the
 * repository factory), like the other per-user repositories. Nothing that plans, logs or counts
 * training reads it.
 *
 * An entry whose program has been deleted comes back with `programId` and `day` null. A program
 * deleted between the caller's check and a write is refused with `InvalidRequestError`.
 */
export interface IProposedAdditionRepository {
  /** Every proposed addition of this user, oldest first. */
  list(): Promise<ProposedAddition[]>;

  /** Throws `ProposedAdditionNotFoundError` for an unknown id. */
  get(id: string): Promise<ProposedAddition>;

  /** How many entries this user has. */
  count(): Promise<number>;

  create(input: CreateProposedAdditionInput): Promise<ProposedAddition>;

  /** Throws `ProposedAdditionNotFoundError` for an unknown id. */
  update(id: string, patch: UpdateProposedAdditionPatch): Promise<ProposedAddition>;

  /** Throws `ProposedAdditionNotFoundError` for an unknown id. */
  delete(id: string): Promise<void>;
}
