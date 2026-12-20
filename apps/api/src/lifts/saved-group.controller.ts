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
import { NamedLift, savedGroupLiftsProblem } from '@lifting-logbook/core';
import { SavedGroup, SavedGroupResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { BarbellComplexConflictError, SavedGroupConflictError, SavedGroupNotFoundError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { ListedComplex, complexComponentLift, isNameTaken, storedLiftName, withBuiltInComplexes } from './barbell-complex.util';
import { CreateSavedGroupDto, UpdateSavedGroupDto } from './saved-group.dto';

function toSavedGroupResponse(group: SavedGroup, customLifts: readonly NamedLift[]): SavedGroupResponse {
  return {
    id: group.id,
    name: group.name,
    lifts: group.lifts.map((lift) => ({ lift, name: storedLiftName(lift, customLifts) })),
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
  const problem = savedGroupLiftsProblem(resolved, (lift) => storedLiftName(lift, customLifts));
  if (problem !== undefined) throw new BadRequestException(problem);
  return resolved;
}

/**
 * A saved group's name, trimmed. Refused, ignoring case, when another of the account's saved
 * groups (`exceptId` aside) or one of its complexes has it (#1742): Settings → Groups lists both
 * and the logger's **+ Group** offers both by name, so two of one name would read as one. This
 * check gives the clear error; two concurrent saves that both pass it are held by the database's
 * case-blind index and the repositories' group-name lock (#1813).
 */
function checkedName(
  name: string,
  groups: readonly SavedGroup[],
  complexes: readonly ListedComplex[],
  exceptId?: string,
): string {
  const trimmed = name.trim();
  if (isNameTaken(trimmed, groups, exceptId)) throw new SavedGroupConflictError(trimmed);
  if (isNameTaken(trimmed, complexes)) throw new BarbellComplexConflictError(trimmed);
  return trimmed;
}

/** A lifter's saved supersets and circuits (#1742), beside their complexes in Settings → Groups. */
@Controller('lifts/groups')
export class SavedGroupController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<SavedGroupResponse[]> {
    const { savedGroup, customLift } = await this.factory.forUser(user);
    // Deleted lifts too, to name a group's member deleted since (#1293). They match by id, and by a
    // name no catalog lift has, so checks never read this list.
    const [groups, customLifts] = await Promise.all([savedGroup.list(), customLift.list({ includeArchived: true })]);
    return groups.map((g) => toSavedGroupResponse(g, customLifts));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateSavedGroupDto, @CurrentUser() user: AuthUser): Promise<SavedGroupResponse> {
    const repos = await this.factory.forUser(user);
    const [allCustomLifts, groups, complexes] = await Promise.all([
      repos.customLift.list({ includeArchived: true }),
      repos.savedGroup.list(),
      repos.barbellComplex.list().then(withBuiltInComplexes),
    ]);
    // Checks resolve against live lifts; the reply names a member deleted since too (#1293).
    const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
    const name = checkedName(dto.name, groups, complexes);
    const lifts = checkedLifts(customLifts, dto.lifts);
    return toSavedGroupResponse(await repos.savedGroup.create({ name, lifts }), allCustomLifts);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateSavedGroupDto,
    @CurrentUser() user: AuthUser,
  ): Promise<SavedGroupResponse> {
    const repos = await this.factory.forUser(user);
    const [allCustomLifts, groups, complexes] = await Promise.all([
      repos.customLift.list({ includeArchived: true }),
      repos.savedGroup.list(),
      repos.barbellComplex.list().then(withBuiltInComplexes),
    ]);
    // Checks resolve against live lifts; the reply names a member deleted since too (#1293).
    const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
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
    return toSavedGroupResponse(updated, allCustomLifts);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { savedGroup } = await this.factory.forUser(user);
    await savedGroup.delete(id);
  }
}
