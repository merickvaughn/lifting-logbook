import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, NotFoundException, Param, Post, Put } from '@nestjs/common';
import type { Medication, MedicationsResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { MedicationDto } from './medications.dto';

/**
 * The lifter's private medications (#1382). Nothing here reaches the sheet mirror or an AI
 * suggestion request; interactions are worked out in the browser from this list.
 */
@Controller('medications')
export class MedicationsController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<MedicationsResponse> {
    const { medication } = await this.factory.forUser(user);
    return { medications: await medication.list() };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: MedicationDto, @CurrentUser() user: AuthUser): Promise<Medication> {
    const { medication } = await this.factory.forUser(user);
    return medication.create({ name: dto.name, drugClass: dto.drugClass });
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: MedicationDto, @CurrentUser() user: AuthUser): Promise<Medication> {
    const { medication } = await this.factory.forUser(user);
    const updated = await medication.update(id, { name: dto.name, drugClass: dto.drugClass });
    if (!updated) throw new NotFoundException(`Medication '${id}' not found`);
    return updated;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { medication } = await this.factory.forUser(user);
    if (!(await medication.delete(id))) throw new NotFoundException(`Medication '${id}' not found`);
  }
}
