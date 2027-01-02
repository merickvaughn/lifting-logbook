import { randomUUID } from 'crypto';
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
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  blockRange,
  blockStatus,
  buildMuscleTargetResolver,
  expandRollovers,
  nextStart,
  parseIsoDate,
  planFocusDay,
  prescribe,
  summarizeBlock,
  withStyleShape,
  withWaveStarts,
  type FocusGroup,
} from '@lifting-logbook/core';
import type {
  FocusBlock,
  FocusBlockResponse,
  FocusBlockSummaryResponse,
  FocusDayPlanResponse,
  FocusDayState,
  FocusPlanGroupResponse,
  FocusSettingsResponse,
  StoredFocusBlock,
} from '@lifting-logbook/types';
import {
  DEFAULT_FOCUS_DELOAD,
  emptyFocusDayState,
  isStrengthQuality,
} from '@lifting-logbook/types/values';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../ports/auth';
import { IdempotencyInterceptor } from '../common/idempotency.interceptor';
import { FocusBlockNotFoundError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { FocusBlockPatch } from '../ports/IFocusRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { ParseProgramPipe } from '../programs/program.pipe';
import {
  CreateFocusBlockDto,
  FocusSettingsDto,
  ReorderFocusBlocksDto,
  UpdateFocusBlockDto,
} from './focus-block.dto';
import { FocusDayStateDto } from './focus-day-state.dto';
import { currentMacrocycleOrFirst } from '../programs/workout-day.util';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { checkMacrocycleId, lockForMacrocycleWrite } from '../programs/macrocycle-history.util';
import {
  loadFocusBlocks,
  loadFocusWorkoutContext,
  parseIsoDateParam,
  parseToday,
  parseWorkoutNum,
  plannedByProgramLookup,
  recordFocusSessions,
  saveBlockEdit,
  toFocusBlockResponse,
  waveDay,
} from './focus.util';

/** Focus blocks, their summaries, and the daily focus guide (#1056). */
@Controller('focus')
export class FocusController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /** Every focus block, highest priority first, with auto-roll successors created as due. */
  @Get('blocks')
  async list(@Query('today') todayParam: string | undefined, @CurrentUser() user: AuthUser): Promise<FocusBlockResponse[]> {
    const today = parseToday(todayParam);
    const blocks = await loadFocusBlocks(await this.factory.forUser(user), today);
    return blocks.map((block) => toFocusBlockResponse(block, today));
  }

  @Post('blocks')
  @HttpCode(HttpStatus.CREATED)
  // A create sent twice with one Idempotency-Key stores one block, and both get that block's answer
  // (#2404, ADR-051 Amendment 3). `today` isn't in the fingerprint, so a retry after midnight matches.
  @UseInterceptors(IdempotencyInterceptor)
  async create(
    @Body() dto: CreateFocusBlockDto,
    @Query('today') todayParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<FocusBlockResponse> {
    const today = parseToday(todayParam);
    parseIsoDateParam('start', dto.start);
    const macrocycleDates = macrocycleBlockDates(dto);
    const { focus } = await this.factory.forUser(user);
    const id = randomUUID();
    // Below every block that still matters: ended blocks keep their last priority, which
    // nothing reads again, so they must not push new priorities up forever.
    const blocks = await focus.listBlocks();
    // A macrocycle block's end moves with its macrocycle, so nothing is queued after it until it
    // has ended, and it never follows another block (#2672): a follow-on placed after it would
    // overlap it, or leave a gap, once the end moved.
    if (dto.series !== undefined) {
      if (dto.period === 'macrocycle') throw new BadRequestException("a block with period 'macrocycle' starts its own series");
      if (blocks.some((b) => b.series === dto.series && b.period === 'macrocycle' && blockStatus(b, today) !== 'ended')) {
        throw new BadRequestException("a block can't be queued after a 'macrocycle' block until that block has ended");
      }
    }
    const priority = dto.priority ?? notEnded(blocks, today).reduce((max, b) => Math.max(max, b.priority), 0) + 1;
    // A block queued to follow another in its series keeps the wave of each lift on one there.
    const followed = blocks
      .filter((b) => dto.series !== undefined && b.series === dto.series && b.start < dto.start)
      .reduce<FocusBlock | undefined>((latest, b) => (latest && latest.start > b.start ? latest : b), undefined);
    const created = await focus.createBlock({
      id,
      series: dto.series ?? id,
      area: dto.area,
      period: dto.period,
      align: dto.align,
      start: dto.start,
      ...macrocycleDates,
      selection: dto.selection,
      overlap: dto.overlap,
      deload: dto.deload ?? DEFAULT_FOCUS_DELOAD,
      progression: dto.progression,
      priority,
      timer: { ...dto.timer },
      onEnd: dto.onEnd,
      nextArea: dto.nextArea,
      pool: withWaveStarts(
        followed?.pool ?? [],
        dto.pool.map((entry) => withStyleShape({ ...entry })),
        waveDay(dto.start, today),
      ),
    });
    return toFocusBlockResponse(created, today);
  }

  /**
   * Sets priorities from positions in `ids`, which must list every focus block that is not
   * ended on `today` exactly once. Ended blocks are left alone: priority only orders the
   * blocks a workout can still use, and the ended ones accumulate without bound.
   */
  @Put('blocks/order')
  async reorder(
    @Body() dto: ReorderFocusBlocksDto,
    @Query('today') todayParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<FocusBlockResponse[]> {
    const today = parseToday(todayParam);
    const repos = await this.factory.forUser(user);
    const { focus } = repos;
    // Materialized first, so a successor due today is one of the blocks to order.
    const current = new Set(notEnded(await loadFocusBlocks(repos, today), today).map((block) => block.id));
    const listed = new Set(dto.ids);
    if (listed.size !== dto.ids.length || listed.size !== current.size || dto.ids.some((id) => !current.has(id))) {
      throw new BadRequestException('ids must list every focus block that has not ended, exactly once');
    }
    await focus.setPriorities(dto.ids.map((id, index) => ({ id, priority: index + 1 })));
    const blocks = await focus.listBlocks();
    return blocks.map((block) => toFocusBlockResponse(block, today));
  }

  @Patch('blocks/:id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateFocusBlockDto,
    @Query('today') todayParam: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<FocusBlockResponse> {
    const today = parseToday(todayParam);
    if (dto.start !== undefined) parseIsoDateParam('start', dto.start);
    const { focus } = await this.factory.forUser(user);
    const patch: FocusBlockPatch = {};
    if (dto.area !== undefined) patch.area = dto.area;
    if (dto.period !== undefined) patch.period = dto.period;
    if (dto.align !== undefined) patch.align = dto.align;
    if (dto.start !== undefined) patch.start = dto.start;
    if (dto.selection !== undefined) patch.selection = dto.selection;
    if (dto.overlap !== undefined) patch.overlap = dto.overlap;
    if (dto.deload !== undefined) patch.deload = dto.deload;
    if (dto.progression !== undefined) patch.progression = dto.progression;
    if (dto.timer !== undefined) patch.timer = { ...dto.timer };
    if (dto.onEnd !== undefined) patch.onEnd = dto.onEnd;
    if (dto.nextArea !== undefined) patch.nextArea = dto.nextArea;
    if (dto.pool !== undefined) patch.pool = dto.pool.map((entry) => withStyleShape({ ...entry }));
    return toFocusBlockResponse(await saveBlockEdit(focus, id, patch, today, dto.version), today);
  }

  /**
   * Deletes a focus block. Any predecessor in its series that the block was keeping from
   * auto-rolling is set to prompt, so cancelling a queued block declines the roll rather
   * than letting the next read create a successor in its place — the prototype's Cancel.
   */
  @Delete('blocks/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    const { focus } = await this.factory.forUser(user);
    const block = await focus.getBlock(id);
    if (!block) throw new FocusBlockNotFoundError(id);
    const series = (await focus.listBlocks()).filter((other) => other.series === block.series);
    const remaining = series.filter((other) => other.id !== block.id);
    // Ask core's own rule which rolls the block was covering: owed without it, not with it.
    const covered = (predecessor: FocusBlock) =>
      owesRoll(predecessor, remaining) && !owesRoll(predecessor, series);
    for (const predecessor of remaining.filter(covered)) {
      await focus.updateBlock(predecessor.id, { onEnd: 'prompt' });
    }
    await focus.deleteBlock(id);
  }

  /** Sessions, sets, volume and PRs on the block's pool lifts within its date range. */
  @Get('blocks/:id/summary')
  async summary(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<FocusBlockSummaryResponse> {
    const repos = await this.factory.forUser(user);
    const { focus, customLift, liftRecord } = repos;
    const block = await focus.getBlock(id);
    if (!block) throw new FocusBlockNotFoundError(id);
    const range = blockRange(block);

    // Records can store a custom lift by its uuid; summarizeBlock matches by name.
    const poolLifts = new Set(block.pool.map((entry) => entry.lift));
    const customs = await customLift.list();
    const nameById = new Map(customs.filter((lift) => poolLifts.has(lift.name)).map((lift) => [lift.id, lift.name] as const));
    const records = await liftRecord.getRecordsForLifts(
      [...poolLifts, ...nameById.keys()],
      parseIsoDate(range.end),
    );
    // Only a set in the range can be the block's, so earlier workouts aren't looked up.
    const inRange = records.filter((record) => record.date >= parseIsoDate(range.start));
    // Only a quality's totals leave out the program's own work.
    const plannedByProgram = isStrengthQuality(block.area)
      ? await plannedByProgramLookup(repos, [block], inRange, customs)
      : () => false;
    const totals = summarizeBlock(
      records.map((record) => ({ ...record, lift: nameById.get(record.lift) ?? record.lift })),
      block,
      plannedByProgram,
    );
    return { blockId: block.id, rangeStart: range.start, rangeEnd: range.end, ...totals };
  }

  @Get('settings')
  async getSettings(@CurrentUser() user: AuthUser): Promise<FocusSettingsResponse> {
    const { focus } = await this.factory.forUser(user);
    return focus.getBudget();
  }

  @Put('settings')
  async putSettings(@Body() dto: FocusSettingsDto, @CurrentUser() user: AuthUser): Promise<FocusSettingsResponse> {
    const { focus } = await this.factory.forUser(user);
    return focus.setBudget({ sets: dto.sets, minutes: dto.minutes });
  }
}

/** A workout's focus plan and its saved focus choices (#1056). */
@Controller('programs/:program/workouts/:workoutNum')
export class FocusWorkoutController {
  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  @Get('focus-state')
  async getState(
    @Param('program', ParseProgramPipe) program: string,
    @Param('workoutNum') workoutNumParam: string,
    @CurrentUser() user: AuthUser,
  ): Promise<FocusDayState> {
    const workoutNum = parseWorkoutNum(workoutNumParam);
    const repos = await this.factory.forUser(user);
    const { macrocycleNum } = await currentMacrocycleOrFirst(repos, program);
    return (await repos.focus.getDayState(program, macrocycleNum, workoutNum)) ?? emptyFocusDayState();
  }

  @Put('focus-state')
  async putState(
    @Param('program', ParseProgramPipe) program: string,
    @Param('workoutNum') workoutNumParam: string,
    @Body() dto: FocusDayStateDto,
    @CurrentUser() user: AuthUser,
    @Headers(MACROCYCLE_ID_HEADER) macrocycleId?: string,
  ): Promise<FocusDayState> {
    const workoutNum = parseWorkoutNum(workoutNumParam);
    const repos = await this.factory.forUser(user);
    // The lock comes before the current number is read, so an import can't renumber between.
    await lockForMacrocycleWrite(repos);
    const current = await currentMacrocycleOrFirst(repos, program);
    const { macrocycleNum } = current;
    // The route has no number; the page's id must still name the current macrocycle. Before the
    // program is initialized there's no macrocycle, so the page has no id to send (#1200).
    if (macrocycleId !== undefined || 'program' in current) {
      await checkMacrocycleId(repos, program, macrocycleNum, macrocycleId, 'PUT focus-state', {
        current: true,
        locked: true,
      });
    }
    return repos.focus.saveDayState(program, macrocycleNum, workoutNum, {
      modes: { ...dto.modes },
      picks: { ...dto.picks },
      trims: { ...dto.trims },
      placement: dto.placement,
      order: dto.order,
      dismissed: dto.dismissed,
    });
  }

  /**
   * The workout's focus work: every focus block active on `today`, highest priority first,
   * each with its selection, overlap response and prescriptions, plus totals against the
   * daily guide and the trim suggestion when over it.
   *
   * `date` is the workout's own date, which its sets are logged at. A 5/3/1 wave lift plans the
   * week of the wave that date falls in, the week its sets count in, rather than `today`'s
   * (#2581, ADR-039 Amendment 17). Without it, `today`.
   *
   * `blocksOn` plans the blocks running on that day instead of today's: the focus page's This week
   * preview sends each workout's own date, so a block that ends mid-week leaves the later workouts
   * and one queued to start mid-week joins them (#3446). A workout's own screen doesn't send it.
   * Stored blocks and recorded sessions still follow `today`, so a preview never rolls a block over.
   * So a later day plans only stored blocks: a macrocycle block's auto-roll successor, stored once
   * the block has ended, isn't planned on the days after a mid-week end yet (#3602).
   */
  @Get('focus')
  async plan(
    @Param('program', ParseProgramPipe) program: string,
    @Param('workoutNum') workoutNumParam: string,
    @Query('today') todayParam: string | undefined,
    @CurrentUser() user: AuthUser,
    @Query('date') dateParam?: string,
    @Query('blocksOn') blocksOnParam?: string,
  ): Promise<FocusDayPlanResponse> {
    const today = parseToday(todayParam);
    const date = dateParam === undefined ? today : parseIsoDateParam('date', dateParam);
    const blocksOn = blocksOnParam === undefined ? today : parseIsoDateParam('blocksOn', blocksOnParam);
    const workoutNum = parseWorkoutNum(workoutNumParam);
    const repos = await this.factory.forUser(user);
    const context = await loadFocusWorkoutContext(repos, program, workoutNum);
    const workout = { program, macrocycleNum: context.macrocycleNum, workoutNum };
    const [blocks, budget, savedState, metadata] = await Promise.all([
      loadFocusBlocks(repos, today).then((loaded) => recordFocusSessions(repos, loaded, today, workout)),
      repos.focus.getBudget(),
      repos.focus.getDayState(program, context.macrocycleNum, workoutNum),
      // All of the user's rows, as buildMuscleTargetResolver requires: it maps legacy
      // URL-encoded rows onto their real names (#1017).
      repos.liftMetadata.listMetadata(),
    ]);
    const dayState = savedState ?? emptyFocusDayState();
    const plan = planFocusDay({
      blocks,
      plannedLifts: context.plannedLifts,
      // Keeps counting across weeks, so a pool larger than a week's workouts still reaches
      // every lift; an index within the week would repeat (ADR-039).
      rotationIndex: workoutNum - 1,
      workoutsPerWeek: context.workoutsPerWeek,
      dayState,
      budget,
      today: blocksOn,
      resolveMuscles: buildMuscleTargetResolver(metadata),
      deloadWeek: context.deloadWeek,
    });

    return {
      program,
      macrocycleNum: context.macrocycleNum,
      workoutNum,
      today,
      plannedLifts: context.plannedLifts,
      budget,
      dayState,
      groups: plan.groups.map((group) => toGroupResponse(group, today, date, context.increment)),
      sets: plan.sets,
      seconds: plan.seconds,
      over: plan.over,
      suggestion: plan.suggestion,
    };
  }
}

/** A date after every block's range, so a block not started yet counts as started. */
const AFTER_EVERY_BLOCK = '9999-12-31';

/**
 * True when core's `expandRollovers` gives `predecessor` a successor, among `blocks`. Only
 * whether one is owed matters, so its pool and increment are placeholders.
 */
function owesRoll(predecessor: FocusBlock, blocks: readonly FocusBlock[]): boolean {
  const start = nextStart(predecessor);
  return expandRollovers([predecessor, ...blocks.filter((b) => b.id !== predecessor.id)], AFTER_EVERY_BLOCK, () => [], 0)
    .some((successor) => successor.series === predecessor.series && successor.start === start);
}

function notEnded(blocks: readonly FocusBlock[], today: string): FocusBlock[] {
  return blocks.filter((block) => blockStatus(block, today) !== 'ended');
}

function toGroupResponse(
  group: FocusGroup<StoredFocusBlock>,
  today: string,
  date: string,
  increment: number,
): FocusPlanGroupResponse {
  const { block, selection, trimmed, deload } = group;
  return {
    block: toFocusBlockResponse(block, today),
    mode: selection.mode,
    items: selection.items.map((item) => ({
      lift: item.lift,
      sets: item.sets,
      ...(item.reducedFrom !== undefined ? { reducedFrom: item.reducedFrom } : {}),
      ...(item.swappedFrom !== undefined ? { swappedFrom: item.swappedFrom } : {}),
      ...(item.insteadOf !== undefined ? { insteadOf: item.insteadOf } : {}),
      ...(item.deloadFrom !== undefined ? { deloadFrom: item.deloadFrom } : {}),
      ...(item.offTarget ? { offTarget: true } : {}),
      entry: item.entry,
      // The workout's date, so a wave lift shows the week its sets count in (#2581).
      prescription: prescribe(block, item.entry, item.sets, increment, date),
    })),
    skipped: selection.skipped,
    suggestions: selection.suggestions,
    overlap: selection.overlap,
    trimmed,
    deload,
  };
}

/**
 * A new block's macrocycle dates (#2672): both, valid and in order, with period 'macrocycle';
 * neither with any other period. Throws a 400 otherwise.
 */
function macrocycleBlockDates(dto: CreateFocusBlockDto): Pick<FocusBlock, 'macrocycleStart' | 'end'> {
  if (dto.period !== 'macrocycle') {
    if (dto.macrocycleStart !== undefined || dto.end !== undefined) {
      throw new BadRequestException("macrocycleStart and end are only sent with period 'macrocycle'");
    }
    return {};
  }
  // The DTO already requires both with this period; this narrows them.
  const { macrocycleStart, end } = dto;
  if (macrocycleStart === undefined || end === undefined) {
    throw new BadRequestException("period 'macrocycle' needs macrocycleStart and end");
  }
  parseIsoDateParam('macrocycleStart', macrocycleStart);
  parseIsoDateParam('end', end);
  // ISO dates compare correctly as strings.
  if (end < dto.start) throw new BadRequestException('end must be on or after start');
  return { macrocycleStart, end };
}
