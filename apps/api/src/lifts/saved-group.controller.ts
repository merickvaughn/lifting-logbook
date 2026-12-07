import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { NamedLift, lookupLift, savedGroupLiftsProblem } from '@lifting-logbook/core';
import { BarbellComplex, SavedGroup, SavedGroupResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { BarbellComplexConflictError, SavedGroupConflictError, SavedGroupNotFoundError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { complexComponentLift, takesName } from './barbell-complex.util';
import { CreateSavedGroupDto, UpdateSavedGroupDto } from './saved-group.dto';

/** The name a lift shows when its custom lift has been deleted, as a complex component's does. */
const DELETED_LIFT_NAME = 'Deleted lift';

/** The name to show for a stored lift: a custom lift's current name, or a catalog lift as stored. */
function liftName(lift: string, customLifts: readonly NamedLift[]): string {
  const { builtIn, custom } = lookupLift(lift, customLifts);
  return custom?.name ?? (builtIn ? lift : DELETED_LIFT_NAME);
}

function toSavedGroupResponse(group: SavedGroup, customLifts: readonly NamedLift[]): SavedGroupResponse {
  return {
    id: group.id,
    name: group.name,
    lifts: group.lifts.map((lift) => ({ lift, name: liftName(lift, customLifts) })),
    createdAt: group.createdAt.toISOString(),
  };
}

/**
 * The lifts, each checked to name a catalog or custom lift and stored as a complex component's
 * lift is ({@link complexComponentLift}), then checked as stored by `savedGroupLiftsProblem`: a
 * custom lift given by its name and by its id is one lift.
 *
 * A lift already in `stored` (the group's current lifts) is kept unchecked, so a group whose custom
 * lift was deleted can still be renamed or have its other lifts edited.
 */
function checkedLifts(customLifts: readonly NamedLift[], lifts: readonly string[], stored: readonly string[] = []): string[] {
  const resolved = lifts.map((lift) => {
    const name = lift.trim();
    if (stored.includes(name)) return name;
    const as = complexComponentLift(name, customLifts);
    if (as === undefined) throw new BadRequestException(`'${name}' is not a lift`);
    return as;
  });
  const problem = savedGroupLiftsProblem(resolved, (lift) => liftName(lift, customLifts));
  if (problem !== undefined) throw new BadRequestException(problem);
  return resolved;
}

/**
 * A saved group's name, trimmed. Refused, ignoring case, when another of the account's saved
 * groups (`exceptId` aside) or one of its complexes has it (#1742): Settings → Groups lists both
 * and the logger's **+ Group** offers both by name, so two of one name would read as one. As for a
 * complex's name (#1532), the database index is case-sensitive, so the case-blind check is made
 * here, and two concurrent saves of `Arms` and `arms` can both pass.
 */
function checkedName(
  name: string,
  groups: readonly SavedGroup[],
  complexes: readonly BarbellComplex[],
  exceptId?: string,
): string {
  const trimmed = name.trim();
  if (takesName(trimmed, groups, exceptId)) throw new SavedGroupConflictError(trimmed);
  if (takesName(trimmed, complexes)) throw new BarbellComplexConflictError(trimmed);
  return trimmed;
}

/** A lifter's saved supersets and circuits (#1742), beside their complexes in Settings → Groups. */
@Controller('lifts/groups')
export class SavedGroupController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<SavedGroupResponse[]> {
    const { savedGroup, customLift } = await this.factory.forUser(user);
    const [groups, customLifts] = await Promise.all([savedGroup.list(), customLift.list()]);
    return groups.map((g) => toSavedGroupResponse(g, customLifts));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateSavedGroupDto, @CurrentUser() user: AuthUser): Promise<SavedGroupResponse> {
    const repos = await this.factory.forUser(user);
    const [customLifts, groups, complexes] = await Promise.all([
      repos.customLift.list(),
      repos.savedGroup.list(),
      repos.barbellComplex.list(),
    ]);
    const name = checkedName(dto.name, groups, complexes);
    const lifts = checkedLifts(customLifts, dto.lifts);
    return toSavedGroupResponse(await repos.savedGroup.create({ name, lifts }), customLifts);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateSavedGroupDto,
    @CurrentUser() user: AuthUser,
  ): Promise<SavedGroupResponse> {
    const repos = await this.factory.forUser(user);
    const [customLifts, groups, complexes] = await Promise.all([
      repos.customLift.list(),
      repos.savedGroup.list(),
      repos.barbellComplex.list(),
    ]);
    const stored = groups.find((g) => g.id === id);
    // Before the name check, which compares against every group, so an unknown id is a 404.
    if (stored === undefined) throw new SavedGroupNotFoundError(id);
    // The editor sends the name on every save, so an unchanged one is kept unchecked.
    const name =
      dto.name === undefined ? undefined
      : dto.name.trim() === stored.name ? stored.name
      : checkedName(dto.name, groups, complexes, id);
    const lifts = dto.lifts === undefined ? undefined : checkedLifts(customLifts, dto.lifts, stored.lifts);
    const updated = await repos.savedGroup.update(id, {
      ...(name !== undefined ? { name } : {}),
      ...(lifts !== undefined ? { lifts } : {}),
    });
    return toSavedGroupResponse(updated, customLifts);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { savedGroup } = await this.factory.forUser(user);
    await savedGroup.delete(id);
  }
}
