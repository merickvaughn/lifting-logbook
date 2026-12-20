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
  Query,
} from '@nestjs/common';
import { builtInNameFor, isComplexName, isReservedLiftName } from './custom-lift-name';
import { CustomLift, CustomLiftResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { UpdateCustomLiftPatch } from '../ports/ICustomLiftRepository';
import { CustomLiftNotFoundError, ReservedLiftNameConflictError } from '../ports/errors';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { withBuiltInComplexes } from './barbell-complex.util';
import { CreateCustomLiftDto } from './create-custom-lift.dto';
import { UpdateCustomLiftDto } from './update-custom-lift.dto';

/** Refuses a custom lift name a complex already has, ignoring case (#1506). */
async function assertNotComplexName(name: string, repos: Pick<RepositoryBundle, 'barbellComplex'>): Promise<void> {
  if (isComplexName(name.trim(), withBuiltInComplexes(await repos.barbellComplex.list()))) {
    throw new BadRequestException(`'${name.trim()}' is a complex's name; give the lift another`);
  }
}

function toCustomLiftResponse(lift: CustomLift): CustomLiftResponse {
  return {
    id: lift.id,
    name: lift.name,
    classification: lift.classification,
    movementProfile: lift.movementProfile,
    isBodyweightComponent: lift.isBodyweightComponent ?? false,
    isCustom: true,
    createdAt: lift.createdAt.toISOString(),
    ...(lift.archivedAt ? { archivedAt: lift.archivedAt.toISOString() } : {}),
  };
}

@Controller('lifts')
export class CustomLiftController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  /**
   * The live lifts, for the pickers. `?includeArchived=true` adds the deleted ones, for pages that
   * only name the lifts sets store by id, such as History (#1293).
   */
  @Get('custom')
  async list(
    @CurrentUser() user: AuthUser,
    @Query('includeArchived') includeArchived?: string,
  ): Promise<CustomLiftResponse[]> {
    const { customLift } = await this.factory.forUser(user);
    const lifts = await customLift.list({ includeArchived: includeArchived === 'true' });
    return lifts.map(toCustomLiftResponse);
  }

  /** A lift by id, archived or not, so a name stored by id keeps resolving after a delete (#1137). */
  @Get('custom/:id')
  async get(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<CustomLiftResponse> {
    const { customLift } = await this.factory.forUser(user);
    const lift = await customLift.get(id);
    if (!lift) throw new CustomLiftNotFoundError(id);
    return toCustomLiftResponse(lift);
  }

  @Post('custom')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateCustomLiftDto,
    @CurrentUser() user: AuthUser,
  ): Promise<CustomLiftResponse> {
    // A custom lift name that case-insensitively matches a built-in canonical
    // alias (e.g. "squat" vs. "Squat") must never be allowed to register: it
    // would create successfully (custom-lift name uniqueness is scoped to
    // this user and is itself exact-case), but buildEffectiveSlotMap always
    // lets DEFAULT_SLOT_MAP win on an exact-case collision, so a case-variant
    // custom lift is never actually reachable by that name at import time —
    // silently fragmenting that lift's history across two ids the moment a
    // user (or a future caller of this API that isn't this PR's own UI, which
    // has its own client-side guard) creates one. Reject up front, distinctly
    // from a same-user duplicate custom-lift name (which 409s too, but as a
    // real conflict against a lift that actually exists) — see
    // ReservedLiftNameConflictError's own comment (issue #911 review).
    // dto.name is already trimmed by the DTO's own @Transform before this
    // runs — see create-custom-lift.dto.ts for why leading/trailing
    // whitespace must not be allowed to slip past this guard.
    // `complex:` is how a program row names a complex (#1495), so a lift by such a name would plan
    // as one and could not be logged.
    if (isReservedLiftName(dto.name)) {
      throw new ReservedLiftNameConflictError(dto.name, builtInNameFor(dto.name));
    }

    const repos = await this.factory.forUser(user);
    await assertNotComplexName(dto.name, repos);
    const created = await repos.customLift.create({
      name: dto.name,
      classification: dto.classification,
      ...(dto.movementProfile !== undefined ? { movementProfile: dto.movementProfile } : {}),
      ...(dto.isBodyweightComponent !== undefined
        ? { isBodyweightComponent: dto.isBodyweightComponent }
        : {}),
    });
    // The lift outranks an alias of its name at import, so that alias no longer applies (#1574).
    await repos.liftAlias.deleteFor({ name: created.name });
    return toCustomLiftResponse(created);
  }

  @Patch('custom/:id')
  @HttpCode(HttpStatus.OK)
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateCustomLiftDto,
    @CurrentUser() user: AuthUser,
  ): Promise<CustomLiftResponse> {
    // Same guard as create() — a rename to a name that case-insensitively
    // shadows a canonical alias has the identical fragmentation risk (#911
    // review). Safe to check dto.name !== undefined alone (not also
    // typeof === 'string') — UpdateCustomLiftDto's @ValidateIf means a
    // request carrying `name: null` already 400ed before reaching here; see
    // that DTO's own comment for why @IsOptional() alone wasn't sufficient.
    const repos = await this.factory.forUser(user);
    const { customLift } = repos;
    // An unchanged name is kept unchecked, so a lift named before these checks (#1506, and #1555's
    // catalog names) stays editable.
    if (dto.name !== undefined && (await customLift.list()).find((l) => l.id === id)?.name !== dto.name) {
      if (isReservedLiftName(dto.name)) {
        throw new ReservedLiftNameConflictError(dto.name, builtInNameFor(dto.name));
      }
      await assertNotComplexName(dto.name, repos);
    }
    const patch: UpdateCustomLiftPatch = {};
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.classification !== undefined) patch.classification = dto.classification;
    if (dto.movementProfile !== undefined) patch.movementProfile = dto.movementProfile;
    if (dto.isBodyweightComponent !== undefined) {
      patch.isBodyweightComponent = dto.isBodyweightComponent;
    }
    const updated = await customLift.update(id, patch);
    if (dto.name !== undefined) await repos.liftAlias.deleteFor({ name: updated.name });
    return toCustomLiftResponse(updated);
  }

  @Delete('custom/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { customLift, liftAlias } = await this.factory.forUser(user);
    await customLift.delete(id);
    // An alias meaning the lift would resolve nothing, and Settings couldn't list it to remove (#1574).
    await liftAlias.deleteFor({ liftId: id });
  }
}
