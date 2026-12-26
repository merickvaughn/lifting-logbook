import { BadRequestException, Body, Controller, Get, Inject, Logger, Patch, Put, Query } from '@nestjs/common';
import { findMaintenanceRangeProblem, normalizeTimerSettings, parsePhysiqueSettings } from '@lifting-logbook/core';
import type {
  EquipmentResponse,
  PhysiqueSettingsResponse,
  TimerSettingsResponse,
  UserSettingsResponse,
} from '@lifting-logbook/types';
import {
  MAX_TIMER_SETTINGS_BYTES,
  readStoredEquipment,
} from '@lifting-logbook/types/values';
import { PutEquipmentDto } from './put-equipment.dto';
import { PutTimerSettingsDto } from './put-timer-settings.dto';
import { CurrentUser } from '../auth/current-user.decorator';
import { parseWriteToday } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { InvalidRequestError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { PhysiquePatch, StoredPhysique } from '../ports/IUserSettingsRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { readStoredPhysiqueSettings } from '../physique/stored-physique-settings';
import { UpdatePhysiqueSettingsDto } from './update-physique-settings.dto';
import { UpdateSettingsDto } from './update-settings.dto';

@Controller('users/me/settings')
export class UserSettingsController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async getSettings(@CurrentUser() user: AuthUser): Promise<UserSettingsResponse> {
    const { userSettings } = await this.factory.forUser(user);
    return userSettings.getSettings();
  }

  @Patch()
  async updateSettings(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateSettingsDto,
  ): Promise<UserSettingsResponse> {
    const { userSettings } = await this.factory.forUser(user);
    return userSettings.upsertSettings(dto);
  }

  /** The rest timer's settings (#962), normalized on the way out too, in case a stored row predates a rule. */
  @Get('timer')
  async getTimerSettings(@CurrentUser() user: AuthUser): Promise<TimerSettingsResponse> {
    const { userSettings } = await this.factory.forUser(user);
    const stored = await userSettings.getTimerSettings();
    return { settings: stored == null ? null : toBlob(normalizeTimerSettings(stored)) };
  }

  @Put('timer')
  async putTimerSettings(
    @CurrentUser() user: AuthUser,
    @Body() dto: PutTimerSettingsDto,
  ): Promise<TimerSettingsResponse> {
    const settings = toBlob(normalizeTimerSettings(dto.settings));
    if (Buffer.byteLength(JSON.stringify(settings)) > MAX_TIMER_SETTINGS_BYTES) {
      throw new BadRequestException(`Timer settings are larger than ${MAX_TIMER_SETTINGS_BYTES} bytes`);
    }
    const { userSettings } = await this.factory.forUser(user);
    await userSettings.setTimerSettings(settings);
    return { settings };
  }
}

/**
 * The lifter's age and Physique settings (#2275), health data kept apart from the settings most
 * pages read. Logs count the fields changed, never name or show them.
 */
@Controller('users/me/settings/physique')
export class PhysiqueSettingsController {
  private readonly logger = new Logger(PhysiqueSettingsController.name);

  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async getPhysiqueSettings(@CurrentUser() user: AuthUser): Promise<PhysiqueSettingsResponse> {
    const { userSettings } = await this.factory.forUser(user);
    return this.toResponse(await userSettings.getPhysique());
  }

  /**
   * An age needs `today`, stored as the day it was set; `settings` replaces the whole of them. A
   * body with neither is refused, since it would save nothing.
   */
  @Patch()
  async updatePhysiqueSettings(
    @Body() dto: UpdatePhysiqueSettingsDto,
    @Query('today') todayParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<PhysiqueSettingsResponse> {
    if (dto.age === undefined && dto.settings === undefined && dto.maintenanceRange === undefined) {
      throw new InvalidRequestError('Send age, settings, maintenanceRange or a mix of them');
    }
    const patch: PhysiquePatch = {};
    if (dto.maintenanceRange !== undefined && dto.maintenanceRange !== null) {
      const problem = findMaintenanceRangeProblem(dto.maintenanceRange);
      if (problem !== null) throw new InvalidRequestError(problem.message);
      const { bottom, top, unit } = dto.maintenanceRange;
      // Stored as entered, never converted or rounded (docs/standards/training-max-precision.md).
      patch.maintenanceRange = { bottom, top, unit };
    } else if (dto.maintenanceRange === null) {
      patch.maintenanceRange = null;
    }
    if (dto.age !== undefined) patch.age = dto.age === null ? null : { age: dto.age, setOn: parseWriteToday(todayParam) };
    if (dto.settings !== undefined && dto.settings !== null) {
      const parsed = parsePhysiqueSettings(dto.settings);
      if (parsed.problem !== null) throw new InvalidRequestError(parsed.problem);
      // Stored as sent, so a setting the lifter never chose keeps following its default.
      patch.settings = dto.settings;
    } else if (dto.settings === null) {
      patch.settings = null;
    }
    const { userSettings } = await this.factory.forUser(user);
    const stored = await userSettings.updatePhysique(patch);
    this.logger.log({ changed: Object.keys(patch).length }, 'Physique settings saved');
    return this.toResponse(stored);
  }

  private toResponse(stored: StoredPhysique): PhysiqueSettingsResponse {
    return {
      age: stored.age,
      ageSetOn: stored.ageSetOn,
      settings: readStoredPhysiqueSettings(stored.settings, this.logger),
      maintenanceRange: stored.maintenanceRange,
    };
  }
}

/** The equipment the lifter has (#2287). No saved list, null, counts as having everything. */
@Controller('equipment')
export class EquipmentController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async getEquipment(@CurrentUser() user: AuthUser): Promise<EquipmentResponse> {
    const { userSettings } = await this.factory.forUser(user);
    return { equipment: await userSettings.getEquipment() };
  }

  @Put()
  async putEquipment(@CurrentUser() user: AuthUser, @Body() dto: PutEquipmentDto): Promise<EquipmentResponse> {
    const { userSettings } = await this.factory.forUser(user);
    await userSettings.setEquipment(dto.equipment);
    return { equipment: readStoredEquipment(dto.equipment) };
  }
}

// The normalized settings as the plain JSON object the wire type describes.
function toBlob(settings: object): Record<string, unknown> {
  return { ...settings };
}
