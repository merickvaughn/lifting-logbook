import { Controller, ForbiddenException, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { SwitchProgramResponse } from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { MacrocycleGenerationService } from './macrocycle-generation.service';
import { ParseProgramPipe } from './program.pipe';
import { ProgramNotFoundError } from '../ports/errors';

// Matches a standard UUID — used to detect custom program IDs vs catalog slugs.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('programs/:program')
export class SwitchProgramController {
  constructor(
    private readonly macrocycleGenerationService: MacrocycleGenerationService,
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  @Post('switch')
  @HttpCode(HttpStatus.OK)
  async switchProgram(
    @Param('program', ParseProgramPipe) program: string,
    @CurrentUser() user: AuthUser,
  ): Promise<SwitchProgramResponse> {
    const repos = await this.factory.forUser(user);

    // Custom program IDs are UUIDs. Verify ownership before using the spec —
    // HybridLiftingProgramSpecRepository queries CustomProgramSpec by programId
    // without a userId filter, so we must gate here. Use ForbiddenException
    // rather than NotFoundException to avoid confirming UUID existence. Under the Prisma factory
    // the repository is RLS-scoped under lifting_app, as all of that factory's repositories are (#511).
    if (UUID_PATTERN.test(program) && !(await repos.customProgram.exists(program))) {
      throw new ForbiddenException('Program not found');
    }

    // Ensure a MacrocycleDashboard exists for this program; create if not.
    // Order is intentional: macrocycle init runs first so that if the settings write
    // fails the dashboard exists but is not yet referenced — a retry will skip
    // init and succeed at the settings write. The inverse (settings written,
    // init failed) would leave the user's active program pointing at a macrocycle
    // that doesn't exist yet, which is a harder state to recover from.
    let macrocycleNum = 1;
    try {
      const existing = await repos.macrocycleDashboard.getMacrocycleDashboard(program);
      macrocycleNum = existing.macrocycleNum;
    } catch (e) {
      if (e instanceof ProgramNotFoundError) {
        const { dashboard } = await this.macrocycleGenerationService.initializeFirstMacrocycle(repos, program);
        macrocycleNum = dashboard.macrocycleNum;
      } else {
        throw e;
      }
    }

    await repos.userSettings.upsertSettings({ activeProgram: program });

    return { activeProgram: program, macrocycleNum };
  }
}
