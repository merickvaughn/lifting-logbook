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
import { COMPLEX_CATALOG, NamedLift, maxComplexRounds } from '@lifting-logbook/core';
import {
  BarbellComplex,
  BarbellComplexResponse,
  ComplexComponent,
  ComplexInterval,
  SavedGroup,
} from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { BarbellComplexConflictError, BarbellComplexNotFoundError, SavedGroupConflictError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import {
  ListedComplex,
  complexComponentLift,
  isBuiltIn,
  isLiftName,
  isNameTaken,
  storedLiftName,
  withBuiltInComplexes,
} from './barbell-complex.util';
import { CreateBarbellComplexDto } from './create-barbell-complex.dto';
import { UpdateBarbellComplexDto } from './update-barbell-complex.dto';

/**
 * When the built-in complexes were added (#1818): the `createdAt` the response reports for one,
 * which the response format requires. A built-in in the API's own lists has none (#2095).
 */
const BUILT_IN_COMPLEXES_ADDED = '2026-12-10T00:00:00.000Z';

function toBarbellComplexResponse(complex: ListedComplex, customLifts: readonly NamedLift[]): BarbellComplexResponse {
  const components = complex.components.map(({ lift, reps }) => ({ lift, reps, name: storedLiftName(lift, customLifts) }));
  if (isBuiltIn(complex)) {
    // A built-in has no timing or max of its own.
    return { id: complex.id, name: complex.name, components, interval: null, trainingMax: null, createdAt: BUILT_IN_COMPLEXES_ADDED, builtIn: true };
  }
  return {
    id: complex.id,
    name: complex.name,
    components,
    interval: complex.interval,
    trainingMax: complex.trainingMax,
    createdAt: complex.createdAt.toISOString(),
  };
}

/**
 * The components, each checked to name a catalog or custom lift and stored as
 * {@link complexComponentLift} says.
 *
 * A lift already in `stored` (the complex's current components) is kept unchecked, so a complex
 * whose custom lift was deleted can still be renamed or have its other components edited.
 */
function checkedComponents(
  customLifts: readonly NamedLift[],
  components: readonly ComplexComponent[],
  stored: readonly ComplexComponent[] = [],
): ComplexComponent[] {
  return components.map(({ lift, reps }) => {
    const name = lift.trim();
    if (stored.some((c) => c.lift === name)) return { lift: name, reps };
    const resolved = complexComponentLift(name, customLifts);
    if (resolved === undefined) {
      throw new BadRequestException(`'${name}' is not a lift`);
    }
    return { lift: resolved, reps };
  });
}

/**
 * The timing, refused when it plans more rounds than a complex of these lifts can log: each round
 * takes a set number per lift ({@link maxComplexRounds}).
 */
function checkedInterval(
  interval: ComplexInterval | null,
  components: readonly ComplexComponent[],
): ComplexInterval | null {
  const most = maxComplexRounds(components.length);
  if (interval !== null && interval.rounds > most) {
    throw new BadRequestException(`A complex of ${components.length} lifts can log at most ${most} rounds`);
  }
  return interval;
}

/**
 * A complex's name, trimmed. A lift's name is refused ({@link isLiftName}), and so is the name of
 * another of the account's complexes, `exceptId` aside, ignoring case (#1532): `Bear` and `bear`
 * would read as one complex in the editor, on the workout page and in a program row. A saved
 * superset or circuit's name is refused the same way (#1742), since Settings → Groups lists both
 * together. This check gives the clear error; two concurrent saves that both pass it are held by
 * the database's case-blind index and the repositories' group-name lock (#1813).
 */
function checkedName(
  name: string,
  customLifts: readonly NamedLift[],
  complexes: readonly BarbellComplex[],
  groups: readonly SavedGroup[],
  exceptId?: string,
): string {
  const trimmed = name.trim();
  if (isLiftName(trimmed, customLifts)) {
    throw new BadRequestException(`'${trimmed}' is a lift's name; give the complex another`);
  }
  if (isNameTaken(trimmed, complexes, exceptId)) throw new BarbellComplexConflictError(trimmed);
  // A built-in complex's name is taken too (#1818), except by the complex that already held it.
  const keepsOwnName = complexes.some((c) => c.id === exceptId && c.name.toLowerCase() === trimmed.toLowerCase());
  if (!keepsOwnName && isNameTaken(trimmed, COMPLEX_CATALOG)) throw new BarbellComplexConflictError(trimmed);
  if (isNameTaken(trimmed, groups)) throw new SavedGroupConflictError(trimmed);
  return trimmed;
}

/**
 * A lifter's barbell complex definitions (#1495), listed with the built-in ones (#1818), which are
 * read-only. A program row plans one as `complex:<id>`.
 */
@Controller('lifts/complexes')
export class BarbellComplexController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<BarbellComplexResponse[]> {
    const { barbellComplex, customLift } = await this.factory.forUser(user);
    // Deleted lifts too, to name a component deleted since (#1293). They match by id, and by a
    // name no catalog lift has, so checks never read this list.
    const [complexes, customLifts] = await Promise.all([barbellComplex.list(), customLift.list({ includeArchived: true })]);
    return withBuiltInComplexes(complexes).map((c) => toBarbellComplexResponse(c, customLifts));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateBarbellComplexDto, @CurrentUser() user: AuthUser): Promise<BarbellComplexResponse> {
    const repos = await this.factory.forUser(user);
    const [allCustomLifts, complexes, groups] = await Promise.all([
      repos.customLift.list({ includeArchived: true }),
      repos.barbellComplex.list(),
      repos.savedGroup.list(),
    ]);
    // Checks resolve against live lifts; the reply names a member deleted since too (#1293).
    const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
    const name = checkedName(dto.name, customLifts, complexes, groups);
    const components = checkedComponents(customLifts, dto.components);
    const interval = checkedInterval(dto.interval === undefined ? null : dto.interval, components);
    const trainingMax = dto.trainingMax === undefined ? null : dto.trainingMax;
    return toBarbellComplexResponse(
      await repos.barbellComplex.create({ name, components, interval, trainingMax }),
      allCustomLifts,
    );
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateBarbellComplexDto,
    @CurrentUser() user: AuthUser,
  ): Promise<BarbellComplexResponse> {
    const repos = await this.factory.forUser(user);
    const [allCustomLifts, complexes, groups] = await Promise.all([
      repos.customLift.list({ includeArchived: true }),
      repos.barbellComplex.list(),
      repos.savedGroup.list(),
    ]);
    // Checks resolve against live lifts; the reply names a member deleted since too (#1293).
    const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
    const stored = complexes.find((c) => c.id === id);
    // Before the name check, which compares against every complex, so an unknown id is a 404.
    if (stored === undefined) throw new BarbellComplexNotFoundError(id);
    // The editor sends the name on every save, so an unchanged one is kept unchecked: a complex
    // named before the checks ignored case (#1506, #1532) stays editable.
    const name =
      dto.name === undefined
        ? undefined
        : dto.name.trim() === stored.name
          ? stored.name
          : checkedName(dto.name, customLifts, complexes, groups, id);
    let components: ComplexComponent[] | undefined;
    if (dto.components !== undefined) {
      components = checkedComponents(customLifts, dto.components, stored.components);
    }
    // Checked when the timing or the lifts change: more lifts leave room for fewer rounds.
    if (dto.interval !== undefined || components !== undefined) {
      checkedInterval(dto.interval === undefined ? stored.interval : dto.interval, components ?? stored.components);
    }
    const updated = await repos.barbellComplex.update(id, {
      ...(name !== undefined ? { name } : {}),
      ...(components !== undefined ? { components } : {}),
      ...(dto.interval !== undefined ? { interval: dto.interval } : {}),
      ...(dto.trainingMax !== undefined ? { trainingMax: dto.trainingMax } : {}),
    });
    return toBarbellComplexResponse(updated, allCustomLifts);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { barbellComplex } = await this.factory.forUser(user);
    await barbellComplex.delete(id);
  }
}
