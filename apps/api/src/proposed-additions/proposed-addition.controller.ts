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
import { NamedLift, lookupLift } from '@lifting-logbook/core';
import { ProposedAddition, ProposedAdditionResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { ProposedAdditionNotFoundError } from '../ports/errors';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { storedLiftName } from '../lifts/barbell-complex.util';
import { CreateProposedAdditionDto, UpdateProposedAdditionDto } from './proposed-addition.dto';

function toResponse(entry: ProposedAddition, customLifts: readonly NamedLift[]): ProposedAdditionResponse {
  return {
    id: entry.id,
    lift: entry.lift,
    liftName: storedLiftName(entry.lift, customLifts),
    programId: entry.programId,
    day: entry.day,
    note: entry.note,
    createdAt: entry.createdAt.toISOString(),
  };
}

/**
 * The lift as stored: a custom lift by its id, a catalog lift by its catalog name (so an alias
 * such as `OHP` is kept as `Overhead Press`). A lift already stored on the entry is kept
 * unchecked, so an entry whose custom lift was deleted can still have its note edited.
 */
function checkedLift(name: string, customLifts: readonly NamedLift[], stored?: string): string {
  if (name === stored) return name;
  const { builtIn, custom } = lookupLift(name, customLifts);
  const lift = custom?.id ?? builtIn?.name;
  if (lift === undefined) throw new BadRequestException(`'${name}' is not a lift`);
  return lift;
}

/** The program and day as stored: a day needs a program, and the program must be the caller's. */
async function checkedPlace(
  repos: RepositoryBundle,
  programId: string | null,
  day: number | null,
): Promise<{ programId: string | null; day: number | null }> {
  if (programId === null) {
    if (day !== null) throw new BadRequestException('A day needs a program');
    return { programId: null, day: null };
  }
  // `exists` reads the caller's own programs, so another lifter's id is refused like an unknown one.
  if (!(await repos.customProgram.exists(programId))) {
    throw new BadRequestException(`'${programId}' is not one of your programs`);
  }
  return { programId, day };
}

/** An empty note is no note. */
const noteOf = (note: string | null | undefined): string | null => (note ? note : null);

/**
 * A lifter's proposed additions (#2846, #2853): lifts they might add to a program, kept apart from
 * any program's plan. Nothing that plans, logs or counts training reads them.
 */
@Controller('proposed-additions')
export class ProposedAdditionController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<ProposedAdditionResponse[]> {
    const { proposedAddition, customLift } = await this.factory.forUser(user);
    // Deleted lifts too, to name an entry's lift deleted since (#1293).
    const [entries, customLifts] = await Promise.all([proposedAddition.list(), customLift.list({ includeArchived: true })]);
    return entries.map((e) => toResponse(e, customLifts));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateProposedAdditionDto, @CurrentUser() user: AuthUser): Promise<ProposedAdditionResponse> {
    const repos = await this.factory.forUser(user);
    const allCustomLifts = await repos.customLift.list({ includeArchived: true });
    const lift = checkedLift(dto.lift, allCustomLifts.filter((l) => !l.archivedAt));
    const place = await checkedPlace(repos, dto.programId ?? null, dto.day ?? null);
    const created = await repos.proposedAddition.create({ lift, ...place, note: noteOf(dto.note) });
    return toResponse(created, allCustomLifts);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateProposedAdditionDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ProposedAdditionResponse> {
    const repos = await this.factory.forUser(user);
    const [entries, allCustomLifts] = await Promise.all([
      repos.proposedAddition.list(),
      repos.customLift.list({ includeArchived: true }),
    ]);
    const stored = entries.find((e) => e.id === id);
    if (stored === undefined) throw new ProposedAdditionNotFoundError(id);
    const lift =
      dto.lift === undefined ? undefined : checkedLift(dto.lift, allCustomLifts.filter((l) => !l.archivedAt), stored.lift);
    // The place is checked whole: clearing the program clears the day, and a new day needs one.
    const placeChanged = dto.programId !== undefined || dto.day !== undefined;
    const programId = dto.programId === undefined ? stored.programId : dto.programId;
    const day = dto.day !== undefined ? dto.day : dto.programId === null ? null : stored.day;
    const place = placeChanged ? await checkedPlace(repos, programId, day) : undefined;
    const updated = await repos.proposedAddition.update(id, {
      ...(lift !== undefined ? { lift } : {}),
      ...(place ?? {}),
      ...(dto.note !== undefined ? { note: noteOf(dto.note) } : {}),
    });
    return toResponse(updated, allCustomLifts);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { proposedAddition } = await this.factory.forUser(user);
    await proposedAddition.delete(id);
  }
}
