import { LiftAlias } from '@lifting-logbook/types';

/**
 * Per-user store of lift aliases (#1574): a sheet's spelling and the lift it means. The owning userId
 * is bound to the adapter at construction time (via the repository factory), never passed per call,
 * like the other per-user repositories. Callers check a name and lift before saving (lift-alias.util).
 */
export interface ILiftAliasRepository {
  /** Every alias of this user, by name. */
  list(): Promise<LiftAlias[]>;

  /** Saves each alias, pointing a name this user already has at the new lift. */
  save(aliases: readonly { name: string; liftId: string }[]): Promise<void>;

  /**
   * Removes the aliases a custom lift ends: those meaning it, when it is deleted (`liftId`), and the
   * one named like it, when it takes that name (`name`), since a custom lift outranks an alias.
   */
  deleteFor(lift: { liftId?: string; name?: string }): Promise<void>;

  /**
   * Removes an alias. Rows already imported through it keep the lift they were stored as. Throws
   * `LiftAliasNotFoundError` for an unknown id.
   */
  delete(id: string): Promise<void>;
}
