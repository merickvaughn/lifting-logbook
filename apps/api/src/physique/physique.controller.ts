import { Controller, Get, Inject, Logger, Query } from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import {
  analyzePhysique,
  blockRange,
  blockStatus,
  PHYSIQUE_SOURCE_KINDS,
  physiqueAreaTable,
  storedPhysiqueSettings,
  toIsoDate,
  type CheckResult,
} from '@lifting-logbook/core';
import type {
  FocusArea,
  PhysiqueCheckResponse,
  PhysiqueFocusBlockRef,
  PhysiqueFocusOffer,
  PhysiqueResponse,
  StoredFocusBlock,
} from '@lifting-logbook/types';
import { CurrentUser } from '../auth/current-user.decorator';
import { loadFocusBlocks } from '../focus/focus.util';
import { parseToday } from '../iso-date-param';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

/**
 * The physique explorer (#2275): core's four checks over the lifter's measurements, computed on
 * every read, so nothing stored can go stale. Measurements, age and the Physique settings are
 * health data: logs and span attributes carry counts only, and nothing here calls a language model.
 */
@Controller('physique')
export class PhysiqueController {
  private readonly logger = new Logger(PhysiqueController.name);

  constructor(@Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory) {}

  /**
   * Each check's findings, with the focus areas each offers and any active or queued block on
   * them, what each check is missing, and the all-areas table. `today` is the lifter's day, which
   * decides whether a focus block is active or queued.
   */
  @Get()
  async getPhysique(@Query('today') todayParam: string | undefined, @CurrentUser() user: AuthUser): Promise<PhysiqueResponse> {
    const today = parseToday(todayParam);
    const repos = await this.factory.forUser(user);
    const [values, settings, physique] = await Promise.all([
      repos.bodyMeasurement.listMeasurements({ kinds: PHYSIQUE_SOURCE_KINDS }),
      repos.userSettings.getSettings(),
      repos.userSettings.getPhysique(),
    ]);
    const blocks = focusBlocksByArea(await loadFocusBlocks(repos, today), today);

    const readings = values.map((v) => ({ date: toIsoDate(v.date), kind: v.kind, side: v.side, value: v.value, unit: v.unit }));
    const physiqueSettings = storedPhysiqueSettings(physique.settings);
    const formula = settings.bodyFatFormula;
    const analysis = analyzePhysique({ readings, formula, settings: physiqueSettings });
    const response: PhysiqueResponse = {
      formula,
      settings: physiqueSettings,
      checks: {
        leftRight: toCheck(analysis.leftRight, blocks),
        frame: toCheck(analysis.frame, blocks),
        ratio: toCheck(analysis.ratio, blocks),
        change: toCheck(analysis.change, blocks),
      },
      areas: physiqueAreaTable(readings, analysis),
    };

    const checks = Object.values(response.checks);
    const counts = {
      readings: readings.length,
      findings: checks.reduce((n, c) => n + c.findings.length, 0),
      missing: checks.reduce((n, c) => n + c.missing.length, 0),
    };
    trace.getActiveSpan()?.setAttributes({
      'physique.readings': counts.readings,
      'physique.findings': counts.findings,
      'physique.missing': counts.missing,
    });
    this.logger.log(counts, 'Physique read');
    return response;
  }
}

/** Each focus area's active block, else its soonest queued one. */
function focusBlocksByArea(blocks: readonly StoredFocusBlock[], today: string): Map<FocusArea, PhysiqueFocusBlockRef> {
  const byArea = new Map<FocusArea, PhysiqueFocusBlockRef>();
  for (const block of blocks) {
    const status = blockStatus(block, today);
    if (status === 'ended') continue;
    const range = blockRange(block);
    const ref: PhysiqueFocusBlockRef = { id: block.id, status, rangeStart: range.start, rangeEnd: range.end };
    const held = byArea.get(block.area);
    const better =
      held === undefined ||
      (ref.status === 'active' && held.status !== 'active') ||
      (ref.status === held.status && ref.rangeStart < held.rangeStart);
    if (better) byArea.set(block.area, ref);
  }
  return byArea;
}

/** A check's result as the API sends it: findings only, each with its focus offers. */
function toCheck<C extends { flagged: boolean; focusAreas: readonly FocusArea[] }>(
  result: CheckResult<C>,
  blocks: ReadonlyMap<FocusArea, PhysiqueFocusBlockRef>,
): PhysiqueCheckResponse<Omit<C, 'flagged' | 'focusAreas'> & { focus: PhysiqueFocusOffer[] }> {
  return {
    status: result.status,
    unavailableReason: result.unavailableReason,
    findings: result.findings.map(({ flagged: _flagged, focusAreas, ...finding }) => ({
      ...finding,
      focus: focusAreas.map((area) => {
        const block = blocks.get(area);
        return { area, block: block === undefined ? null : block };
      }),
    })),
    missing: result.missing,
  };
}
