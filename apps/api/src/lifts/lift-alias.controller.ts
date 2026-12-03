import { Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param } from '@nestjs/common';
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

  /** Every alias whose lift still exists, by name. One whose custom lift was deleted resolves nothing. */
  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<LiftAliasResponse[]> {
    const { customLift, liftAlias } = await this.factory.forUser(user);
    const names = liftNamesOf(await customLift.list());
    return (await liftAlias.list()).flatMap((alias) => {
      const lift = names.get(alias.liftId);
      return lift === undefined
        ? []
        : [{ id: alias.id, name: alias.name, liftId: alias.liftId, lift, createdAt: alias.createdAt.toISOString() }];
    });
  }

  /** Later imports stop resolving the name. Rows already imported keep the lift they were stored as. */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { liftAlias } = await this.factory.forUser(user);
    await liftAlias.delete(id);
  }
}
