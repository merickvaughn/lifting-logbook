import { Controller, Get, Inject, Logger, Query } from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import {
  analyzePhysique,
  blockRange,
  blockStatus,
  changeWeightRange,
  PHYSIQUE_SOURCE_KINDS,
  physiqueAreaTable,
  toIsoDate,
  type CheckResult,
  type PhysiqueReading,
} from '@lifting-logbook/core';
import type {
  FocusArea,
  FocusTarget,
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
import { BodyMeasurementEntry, WEIGHT } from '../ports/IBodyMeasurementRepository';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { readStoredPhysiqueSettings } from './stored-physique-settings';

/** The kinds read in full; weight is read for the change check's windows only. */
const SOURCE_KINDS_BUT_WEIGHT = PHYSIQUE_SOURCE_KINDS.filter((kind) => kind !== WEIGHT.kind);

const toReading = (v: BodyMeasurementEntry): PhysiqueReading => ({
  date: toIsoDate(v.date),
  kind: v.kind,
  side: v.side,
  value: v.value,
  unit: v.unit,
});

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
    const [values, { settings, physique }] = await Promise.all([
      repos.bodyMeasurement.listMeasurements({ kinds: SOURCE_KINDS_BUT_WEIGHT }),
      repos.userSettings.getSettingsWithPhysique(),
    ]);
    const physiqueSettings = readStoredPhysiqueSettings(physique.settings, this.logger);
    const tape = values.map(toReading);
    // Only the change check reads weight, and only the weigh-ins it can use, so a lifter's whole
    // weigh-in history isn't read on every request (#2275): those from the earliest window start
    // to the latest window end, and the newest on or before that start.
    const range = changeWeightRange(tape, physiqueSettings.change);
    const [weights, focusBlocks] = await Promise.all([
      range === null
        ? Promise.resolve([])
        : Promise.all([
            repos.bodyMeasurement.listMeasurements({ kind: WEIGHT.kind, from: range.from, to: range.to }),
            repos.bodyWeight.getLatestBodyWeight(range.from),
          ]).then(([inRange, before]) => [
            // The range read already includes a weigh-in dated `from`, so skip it here. A weigh-in's
            // `date` is a UTC-midnight `Date`, so compare its calendar date.
            ...(before === null || before.date.toISOString().slice(0, 10) === range.from
              ? []
              : [toReading({ ...WEIGHT, date: before.date, value: before.weight, unit: before.unit })]),
            ...inRange.map(toReading),
          ]),
      loadFocusBlocks(repos, today),
    ]);
    const blocks = focusBlocksByArea(focusBlocks, today);

    const readings = [...tape, ...weights];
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
    // `readings` counts the readings the analysis received: every non-weight measurement plus only
    // the weigh-ins the change check reads, not the lifter's whole weigh-in history.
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
function focusBlocksByArea(blocks: readonly StoredFocusBlock[], today: string): Map<FocusTarget, PhysiqueFocusBlockRef> {
  const byArea = new Map<FocusTarget, PhysiqueFocusBlockRef>();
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
function toCheck<C extends { flagged: boolean; focusAreas: readonly FocusArea[] }, F extends C>(
  result: CheckResult<C, F>,
  blocks: ReadonlyMap<FocusTarget, PhysiqueFocusBlockRef>,
): PhysiqueCheckResponse<Omit<F, 'flagged' | 'focusAreas'> & { focus: PhysiqueFocusOffer[] }> {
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
