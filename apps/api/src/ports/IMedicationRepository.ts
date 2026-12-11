import { Medication, MedicationInput } from '@lifting-logbook/types';

/**
 * Per-user store of the lifter's private medications (#1382). The owning userId is bound at
 * construction by the repository factory, like the other per-user repositories.
 */
export interface IMedicationRepository {
  /** Every medication of this user, oldest first. */
  list(): Promise<Medication[]>;
  create(input: MedicationInput): Promise<Medication>;
  /** Undefined for an id that isn't this user's. */
  update(id: string, input: MedicationInput): Promise<Medication | undefined>;
  /** False for an id that isn't this user's. */
  delete(id: string): Promise<boolean>;
}
