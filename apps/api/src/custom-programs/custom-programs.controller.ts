import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  CustomProgramResponse,
  CustomProgramSummaryResponse,
} from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { ICustomProgramRepository } from '../ports/ICustomProgramRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { CreateCustomProgramDto } from './create-custom-program.dto';
import { UpdateCustomProgramDto } from './update-custom-program.dto';

@Controller('programs/custom')
export class CustomProgramsController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  private async repo(user: AuthUser): Promise<ICustomProgramRepository> {
    return (await this.factory.forUser(user)).customProgram;
  }

  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<CustomProgramSummaryResponse[]> {
    return (await this.repo(user)).list();
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCustomProgramDto,
  ): Promise<CustomProgramResponse> {
    return (await this.repo(user)).create(dto);
  }

  @Get(':id')
  async get(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<CustomProgramResponse> {
    return (await this.repo(user)).get(id);
  }

  @Put(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCustomProgramDto,
  ): Promise<CustomProgramResponse> {
    return (await this.repo(user)).update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<void> {
    await (await this.repo(user)).delete(id);
  }
}
