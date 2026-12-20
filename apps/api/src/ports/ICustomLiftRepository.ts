import { CustomLift, LiftClassification, MovementProfile } from '@lifting-logbook/types';

export interface CreateCustomLiftInput {
  name: string;
  classification: LiftClassification;
  movementProfile?: MovementProfile;
  isBodyweightComponent?: boolean;
}

export interface UpdateCustomLiftPatch {
  name?: string;
  classification?: LiftClassification;
  movementProfile?: MovementProfile;
  isBodyweightComponent?: boolean;
}

/**
 * Per-user store of user-created lifts. The owning userId is bound to the
 * adapter at construction time (via the repository factory), never passed
 * per call — mirroring the other per-user repositories.
 */
export interface ICustomLiftRepository {
  /**
   * The live lifts. An archived lift is left out, so pickers never offer it, unless
   * `includeArchived` asks for it: naming a lift by its id must still work after a delete (#1293).
   */
  list(options?: { includeArchived?: boolean }): Promise<CustomLift[]>;
  /** One of the user's lifts by id, archived or not, so history can still name it; undefined for another user's. */
  get(id: string): Promise<CustomLift | undefined>;
  /** An archived lift of the same name is restored, with this input applied, rather than refused (#1137). */
  create(input: CreateCustomLiftInput): Promise<CustomLift>;
  update(id: string, patch: UpdateCustomLiftPatch): Promise<CustomLift>;
  /** Archives the lift: the row stays, with `archivedAt` set. */
  delete(id: string): Promise<void>;
}
