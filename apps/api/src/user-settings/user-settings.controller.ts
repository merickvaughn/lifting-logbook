import { BadRequestException, Body, Controller, Get, Inject, Patch, Put } from '@nestjs/common';
import { normalizeTimerSettings } from '@lifting-logbook/core';
import type {
  TimerSettingsResponse,
  UserSettingsResponse,
} from '@lifting-logbook/types';
import {
  MAX_TIMER_SETTINGS_BYTES,
} from '@lifting-logbook/types/values';
import { PutTimerSettingsDto } from './put-timer-settings.dto';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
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

// The normalized settings as the plain JSON object the wire type describes.
function toBlob(settings: object): Record<string, unknown> {
  return { ...settings };
}
