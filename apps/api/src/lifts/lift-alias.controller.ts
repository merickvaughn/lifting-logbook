import { Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param } from '@nestjs/common';
import { liftAliasTargets } from '@lifting-logbook/core';
import { LiftAliasResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { liftNamesOf } from '../programs/effective-slot-map.util';

/**
 * The lifter's lift aliases (#1574), which Settings lists. The import commit saves them from its
 * `rememberLifts` field (see ImportController), so there is no create here.
 */
@Controller('lifts/aliases')
export class LiftAliasController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  /**
   * Every alias that resolves, by name, with its lift's name. A catalog per-entry alias, which an
   * alias may mean, is shown as itself, since that is how import stores it.
   */
  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<LiftAliasResponse[]> {
    const { customLift, liftAlias } = await this.factory.forUser(user);
    const customLifts = await customLift.list();
    const targets = liftAliasTargets(customLifts);
    const names = liftNamesOf(customLifts);
    return (await liftAlias.list()).flatMap((alias) =>
      targets[alias.liftId] === undefined
        ? []
        : [{ id: alias.id, name: alias.name, liftId: alias.liftId, lift: names.get(alias.liftId) ?? alias.liftId }],
    );
  }

  /** Later imports stop resolving the name. Rows already imported keep the lift they were stored as. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { liftAlias } = await this.factory.forUser(user);
    await liftAlias.delete(id);
  }
}
