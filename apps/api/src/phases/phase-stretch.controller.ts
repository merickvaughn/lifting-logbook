import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Patch, Post } from '@nestjs/common';
import { planStretch, settingPhase, stretchHolds } from '@lifting-logbook/core';
import type {
  PhaseSetting,
  PhaseStretch,
  PhaseStretchResponse,
  PhasesOnDateResponse,
  SettingPhase,
} from '@lifting-logbook/types';
import {
  PHASES_BY_SETTING,
} from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseIsoDateParam } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import {
  InvalidRequestError,
  PhaseStretchChangedError,
  PhaseStretchNotFoundError,
  PhaseStretchOverlapError,
} from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { CreatePhaseStretchDto, UpdatePhaseStretchDto } from './phase-stretch.dto';

function toResponse({ userId: _userId, createdAt, ...rest }: PhaseStretch): PhaseStretchResponse {
  return { ...rest, createdAt: createdAt.toISOString() };
}

function checkedPhase(setting: PhaseSetting, phase: string): SettingPhase {
  const checked = settingPhase(setting, phase);
  if (checked === undefined) {
    throw new InvalidRequestError(`${phase} is not a ${setting} phase; it must be one of ${PHASES_BY_SETTING[setting].join(', ')}`);
  }
  return checked;
}

const checkedEnd = (endDate: string | null | undefined): string | null =>
  endDate === undefined || endDate === null ? null : parseIsoDateParam('endDate', endDate);

/**
 * Plans a write against the other stretches of its setting (`planStretch` in core): refuses an end
 * before the start and an overlap, and returns the open stretch a new one ends, if any.
 */
function planned(
  stretches: readonly PhaseStretch[],
  setting: PhaseSetting,
  candidate: { startDate: string; endDate: string | null },
  changingId?: string,
): { id: string; endDate: string } | undefined {
  const plan = planStretch(
    stretches.filter((s) => s.setting === setting),
    candidate,
    changingId,
  );
  if (plan.kind === 'end-before-start') {
    throw new InvalidRequestError(`endDate (${candidate.endDate}) is before startDate (${candidate.startDate})`);
  }
  if (plan.kind === 'overlap') {
    throw new PhaseStretchOverlapError(plan.with.phase, plan.with.startDate, plan.with.endDate);
  }
  return plan.endOpen;
}

/**
 * A lifter's diet and training phases (#1562): dated stretches, each of one setting. Stretches of a
 * setting never share a date; gaps are allowed. They belong to the lifter, not to a program.
 */
@Controller('phases')
export class PhaseStretchController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /** Every stretch, by setting, then start date. */
  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<PhaseStretchResponse[]> {
    const { phaseStretch } = await this.factory.forUser(user);
    return (await phaseStretch.list()).map(toResponse);
  }

  /** The stretch of each setting that holds the date, or null for a setting with none. */
  @Get('on/:date')
  async on(@Param('date') date: string, @CurrentUser() user: AuthUser): Promise<PhasesOnDateResponse> {
    const day = parseIsoDateParam('date', date);
    const { phaseStretch } = await this.factory.forUser(user);
    const stretches = await phaseStretch.list();
    const holding = (setting: PhaseSetting): PhaseStretchResponse | null => {
      const found = stretches.find((s) => s.setting === setting && stretchHolds(s, day));
      return found === undefined ? null : toResponse(found);
    };
    return { date: day, diet: holding('diet'), training: holding('training') };
  }

  /**
   * Adds a stretch. One that starts after an open stretch of its setting began ends that stretch
   * the day before. Refused with a 409 naming the stretch it would overlap.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreatePhaseStretchDto, @CurrentUser() user: AuthUser): Promise<PhaseStretchResponse> {
    const checked = checkedPhase(dto.setting, dto.phase);
    const candidate = { startDate: parseIsoDateParam('startDate', dto.startDate), endDate: checkedEnd(dto.endDate) };
    const { phaseStretch } = await this.factory.forUser(user);
    // Before the read the check uses, so a concurrent write to this setting waits for this one.
    await phaseStretch.lockSetting(dto.setting);
    const endOpen = planned(await phaseStretch.list(), dto.setting, candidate);
    return toResponse(await phaseStretch.create({ ...checked, ...candidate }, endOpen));
  }

  /**
   * Changes a stretch's phase or dates, or stores that its focus block suggestion was turned down
   * (#2478). Ends no other stretch: a change that would overlap is a 409. Another phase suggests
   * another block, so changing the phase clears the dismissal unless the request sets it. With
   * `ifPhase`, a stretch that holds another phase by now is a 409 and nothing changes.
   */
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdatePhaseStretchDto,
    @CurrentUser() user: AuthUser,
  ): Promise<PhaseStretchResponse> {
    const { phaseStretch } = await this.factory.forUser(user);
    const found = (await phaseStretch.list()).find((s) => s.id === id);
    if (found === undefined) throw new PhaseStretchNotFoundError(id);
    // The setting never changes, so lock it, then read again for the check.
    await phaseStretch.lockSetting(found.setting);
    const stretches = await phaseStretch.list();
    const stored = stretches.find((s) => s.id === id);
    if (stored === undefined) throw new PhaseStretchNotFoundError(id);
    if (dto.ifPhase !== undefined && dto.ifPhase !== stored.phase) throw new PhaseStretchChangedError(stored.phase);
    const phase = dto.phase === undefined ? undefined : checkedPhase(stored.setting, dto.phase).phase;
    const startDate = dto.startDate === undefined ? stored.startDate : parseIsoDateParam('startDate', dto.startDate);
    const endDate = dto.endDate === undefined ? stored.endDate : checkedEnd(dto.endDate);
    planned(stretches, stored.setting, { startDate, endDate }, id);
    const focusSuggestionDismissed =
      dto.focusSuggestionDismissed ?? (phase !== undefined && phase !== stored.phase ? false : undefined);
    const updated = await phaseStretch.update(id, {
      ...(phase !== undefined ? { phase } : {}),
      ...(dto.startDate !== undefined ? { startDate } : {}),
      ...(dto.endDate !== undefined ? { endDate } : {}),
      ...(focusSuggestionDismissed !== undefined ? { focusSuggestionDismissed } : {}),
    });
    return toResponse(updated);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { phaseStretch } = await this.factory.forUser(user);
    await phaseStretch.delete(id);
  }
}
