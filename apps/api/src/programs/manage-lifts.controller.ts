import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import type { LiftOverrideResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER, rowGroupOptOut } from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import {
  AppliedLiftOverrides,
  LiftOccurrence,
  MAX_LIFT_OCCURRENCE,
  PICKER_LIFT_NAMES,
  addedLiftRows,
  applyLiftOverrides,
  liftIdFor,
  nextAddOccurrence,
  nextReplaceOccurrence,
  restoration,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports/factory';
import { LiftOccurrenceNotListedError, LiftOverrideLimitError, ProgramDayGroupNotFoundError } from '../ports/errors';
import { toLiftOverrideResponse, isValidWorkoutNum } from './mappers';
import { workoutDayRows } from './workout-day.util';
import { storeStandingSwaps } from './standing-swaps.util';
import { LiftOverrideDto } from './lift-override.dto';
import { assertMacrocycleWritable, checkMacrocycleId } from './macrocycle-history.util';
import { macrocycleProgramSpec } from './macrocycle-spec.util';
import { IdempotencyInterceptor } from '../common/idempotency.interceptor';

@Controller('programs/:program')
export class ManageLiftsController {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
  ) {}

  @Get('lifts')
  async getLifts(@CurrentUser() user: AuthUser): Promise<string[]> {
    // Merge the user's custom lift names with every built-in catalog lift
    // (PICKER_LIFT_NAMES, #2117) so they are selectable everywhere lifts are
    // picked. Downstream consumers (training maxes, lift records, workout
    // generation) already accept arbitrary lift
    // strings, so no further wiring is needed. Deduped so a custom lift named
    // after a built-in does not appear twice.
    const { customLift } = await this.factory.forUser(user);
    const customNames = (await customLift.list()).map((c) => c.name);
    return Array.from(new Set([...PICKER_LIFT_NAMES, ...customNames]));
  }

  @Post('macrocycles/:macrocycleNum/workouts/:workoutNum/lift-overrides')
  @HttpCode(HttpStatus.CREATED)
  // A retried add after a lost response sends its key again and gets the first response, so it
  // doesn't list the lift once more (#1662).
  @UseInterceptors(IdempotencyInterceptor)
  async upsertOverride(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @Body() dto: LiftOverrideDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<LiftOverrideResponse> {
    const macrocycleNum = Number.parseInt(macrocycleNumParam, 10);
    const workoutNum = Number.parseInt(workoutNumParam, 10);

    if (!Number.isInteger(macrocycleNum) || macrocycleNum < 1) {
      throw new BadRequestException('macrocycleNum must be a positive integer');
    }
    if (!isValidWorkoutNum(workoutNum)) {
      throw new BadRequestException('workoutNum must be a positive integer');
    }
    if (dto.action === 'replace' && !dto.replacedBy) {
      throw new BadRequestException("replacedBy is required when action is 'replace'");
    }

    const repos = await this.factory.forUser(user);
    const { macrocycleDashboard, workoutLiftOverride } = repos;

    // As this macrocycle runs it, so a workout past the program's own length has its day (#2675).
    const spec = await macrocycleProgramSpec(repos, program, macrocycleNum);
    if (spec.length === 0) {
      throw new NotFoundException(`Program '${program}' not found`);
    }

    await macrocycleDashboard.getMacrocycleDashboard(program);
    const idRow = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'POST lift-overrides');
    assertMacrocycleWritable(program, idRow);

    // An opt-out names one of this program's program-day groups, of this workout's day (#1743),
    // or a row group of this workout's day by `rowGroupOptOut` of its letter (#1846).
    if (dto.action === 'ungroup') {
      const { workoutKey, dayRows } = workoutDayRows(program, workoutNum, spec);
      const rowGroup = dayRows.some((r) => !!r.group && rowGroupOptOut(r.group) === dto.lift);
      const group = rowGroup ? undefined : (await repos.programDayGroup.list(program)).find((g) => g.id === dto.lift);
      if (!rowGroup && !group) throw new ProgramDayGroupNotFoundError(dto.lift);
      if (!workoutKey) throw new BadRequestException(`Workout ${workoutNum} isn't a day of the program`);
      if (group && workoutKey.offset !== group.offset) {
        throw new BadRequestException(`Group '${dto.lift}' is for another day of the program`);
      }
    }

    // An add always lists the lift once more, even one the workout already lists: it stands for
    // the next occurrence, so it doesn't overwrite an earlier add (#1109). A replace or remove
    // acts on the occurrence the client names (#1637); a Combine or Keep answer is for the lift.
    // The occurrence a swapped slot becomes is chosen here and stored, not left to replay. Every
    // override write takes the user's lock, held until the request's transaction commits, so
    // another request can't number or restore from the same stored rows before this one is saved.
    let occurrence = dto.action === 'replace' || dto.action === 'remove' ? (dto.occurrence ?? 0) : 0;
    let replacedByOccurrence: number | undefined;
    await workoutLiftOverride.lockOverrides();
    // The page showed the lifter's standing swaps as the workout's own, so this change is made to
    // them: they are stored first, and it acts on what the page listed (#2288).
    await storeStandingSwaps(repos, program, macrocycleNum, workoutNum);
    if (dto.action === 'add' || dto.action === 'replace' || dto.action === 'remove') {
      const dayLifts = workoutDayRows(program, workoutNum, spec).dayRows.map((r) => r.lift);
      const overrides = await workoutLiftOverride.getOverrides(program, macrocycleNum, workoutNum);
      // A replace or remove acts on an occurrence the workout shows (#1777). One it doesn't came
      // from a page loaded before another change: stored, it would do nothing the lifter sees, and
      // would later move or hide whatever sets are logged at that number.
      if (dto.action !== 'add') {
        const target = { lift: dto.lift, occurrence };
        const applied = applyLiftOverrides(dayLifts, overrides);
        const planned = applied.planned.some((l) => l.lift === target.lift && (l.occurrence ?? 0) === target.occurrence);
        const logged = () => hasLoggedSets(repos, program, macrocycleNum, workoutNum, applied, target);
        if (!planned && !(await logged())) {
          throw new LiftOccurrenceNotListedError(dto.lift);
        }
        // Removing a lift the lifter added, with nothing logged, deletes the rows that added it
        // rather than storing a remove, so its numbers are free for the next add or swap (#1788).
        const added = dto.action === 'remove' && planned ? addedLiftRows(dayLifts, overrides, target) : undefined;
        if (added && !(await logged())) {
          await workoutLiftOverride.dropOverrides(program, macrocycleNum, workoutNum, added);
          return toLiftOverrideResponse({ lift: dto.lift, action: 'remove', ...(occurrence > 0 && { occurrence }) });
        }
      }
      if (dto.action === 'add') {
        // Adding a removed lift back restores the removed occurrence as it was (#1637): a spec or
        // swapped slot by deleting its remove, an added one by storing its add again, which
        // replaces the remove.
        const restored = restoration(dayLifts, overrides, dto.lift);
        if (restored && !restored.storesAdd) {
          await workoutLiftOverride.restoreOccurrence(program, macrocycleNum, workoutNum, dto.lift, restored.occurrence);
          return toLiftOverrideResponse({ lift: dto.lift, action: 'add' });
        }
        occurrence = restored ? restored.occurrence : nextAddOccurrence(dayLifts, overrides, dto.lift);
      } else if (dto.replacedBy) {
        replacedByOccurrence = nextReplaceOccurrence(dayLifts, overrides, { lift: dto.lift, occurrence }, dto.replacedBy);
      }
      // Only the number this override gives a lift: the target of a replace is already stored.
      const given = dto.action === 'add' ? occurrence : (replacedByOccurrence ?? 0);
      if (given > MAX_LIFT_OCCURRENCE) {
        throw new LiftOverrideLimitError(dto.replacedBy ?? dto.lift);
      }
    }
    const override = {
      lift: dto.lift,
      action: dto.action,
      ...(dto.replacedBy !== undefined && { replacedBy: dto.replacedBy }),
      ...(occurrence > 0 && { occurrence }),
      ...(replacedByOccurrence !== undefined && { replacedByOccurrence }),
    };
    await workoutLiftOverride.upsertOverride(program, macrocycleNum, workoutNum, override);
    return toLiftOverrideResponse(override);
  }

  @Delete('macrocycles/:macrocycleNum/workouts/:workoutNum/lift-overrides/:lift')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteOverride(
    @Param('program') program: string,
    @Param('macrocycleNum') macrocycleNumParam: string,
    @Param('workoutNum') workoutNumParam: string,
    @Param('lift') lift: string,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
    // Which occurrence of the lift, as POST names it: absent is the first (#1778).
    @Query('occurrence') occurrenceParam?: string,
  ): Promise<void> {
    const macrocycleNum = Number.parseInt(macrocycleNumParam, 10);
    const workoutNum = Number.parseInt(workoutNumParam, 10);
    // Digits only: Number() would read '', ' ' and '0x1' as numbers.
    const occurrence = occurrenceParam === undefined ? 0 : /^\d+$/.test(occurrenceParam) ? Number(occurrenceParam) : NaN;

    if (!Number.isInteger(macrocycleNum) || macrocycleNum < 1) {
      throw new BadRequestException('macrocycleNum must be a positive integer');
    }
    if (!isValidWorkoutNum(workoutNum)) {
      throw new BadRequestException('workoutNum must be a positive integer');
    }
    if (!Number.isInteger(occurrence) || occurrence < 0 || occurrence > MAX_LIFT_OCCURRENCE) {
      throw new BadRequestException(`occurrence must be a whole number from 0 to ${MAX_LIFT_OCCURRENCE}`);
    }

    const repos = await this.factory.forUser(user);
    const idRow = await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'DELETE lift-overrides');
    assertMacrocycleWritable(program, idRow);
    await repos.workoutLiftOverride.lockOverrides();
    await repos.workoutLiftOverride.deleteOverride(program, macrocycleNum, workoutNum, decodeURIComponent(lift), occurrence);
  }
}

/**
 * Whether the workout shows `target` for its logged sets though the plan doesn't list it: an
 * unplanned (ad hoc) lift. Its sets are stored under it, by name or catalog id (#1118), or under
 * a lift an earlier replace regrouped into it. A set logged in a complex is the complex's (#1496).
 */
async function hasLoggedSets(
  repos: RepositoryBundle,
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  applied: AppliedLiftOverrides,
  target: LiftOccurrence,
): Promise<boolean> {
  const records = await repos.liftRecord.getLiftRecords(program, macrocycleNum, workoutNum);
  const storedAs = (r: { lift: string; occurrence?: number }, { lift, occurrence }: LiftOccurrence) =>
    (r.occurrence ?? 0) === occurrence && (r.lift === lift || r.lift === liftIdFor(lift));
  // Each lift occurrence whose sets the workout groups under the target: the target, and every
  // stored one a replace regrouped into it.
  const sources = [
    target,
    ...[...applied.renamed.values()]
      .filter(({ to }) => to.lift === target.lift && to.occurrence === target.occurrence)
      .map(({ from }) => from),
  ];
  return records.some((r) => !(r.complex && r.complexRound != null) && sources.some((s) => storedAs(r, s)));
}
