// Test data for the Physique page's tests (#2276): a `GET /physique` response that applies the
// left/right and change settings to fixed comparisons, as the API's checks do. Not imported by
// any page.

import { DEFAULT_PHYSIQUE_SETTINGS, PHYSIQUE_TABLE_AREAS } from '@lifting-logbook/core';
import type {
  PhysiqueAreaResponse,
  PhysiqueFocusBlockRef,
  PhysiqueLeftRightFinding,
  PhysiqueResponse,
  PhysiqueSettings,
} from '@lifting-logbook/types';

export const BICEPS_BLOCK: PhysiqueFocusBlockRef = {
  id: 'block-biceps',
  status: 'active',
  rangeStart: '2026-12-01',
  rangeEnd: '2026-12-31',
};

/** Left and right sizes, cm: the arm 6.5% apart, the forearm 11.5%, the calf 1.6%. */
const SIDES = [
  { kind: 'upper_arm', leftCm: 36, rightCm: 38.5, focus: ['Biceps', 'Triceps'] as const },
  { kind: 'forearm', leftCm: 27, rightCm: 30.5, focus: ['Forearms'] as const },
  { kind: 'calf', leftCm: 38, rightCm: 38.6, focus: ['Calves'] as const },
];

export interface FixtureOptions {
  settings?: PhysiqueSettings;
  /** The Biceps block the arm finding links to; none by default. */
  bicepsBlock?: PhysiqueFocusBlockRef | null;
  /** Leave out the 11.5% forearm gap, so no gap is above 10%. */
  noLargeGap?: boolean;
  /** No measurements at all: no findings, every check missing what it needs. */
  empty?: boolean;
}

export function physiqueFixture({
  settings = DEFAULT_PHYSIQUE_SETTINGS,
  bicepsBlock = null,
  noLargeGap = false,
  empty = false,
}: FixtureOptions = {}): PhysiqueResponse {
  const sides = empty ? [] : SIDES.filter((s) => !(noLargeGap && s.kind === 'forearm'));
  const leftRightFindings: PhysiqueLeftRightFinding[] = sides
    .map((s) => ({ ...s, differencePercent: Math.round(((s.rightCm - s.leftCm) / s.rightCm) * 10000) / 100 }))
    .filter((s) => s.differencePercent > settings.leftRight.thresholdPercent)
    .map((s) => ({
      kind: s.kind,
      date: '2026-12-01',
      leftCm: s.leftCm,
      rightCm: s.rightCm,
      smallerSide: 'left',
      differencePercent: s.differencePercent,
      thresholdPercent: settings.leftRight.thresholdPercent,
      focus: s.focus.map((area) => ({ area, block: area === 'Biceps' ? bicepsBlock : null })),
      reference: `Left and right within ${settings.leftRight.thresholdPercent}% of the larger side`,
      source: 'Tape repeats to within about 1 to 2%.',
    }));
  const areas: PhysiqueAreaResponse[] = PHYSIQUE_TABLE_AREAS.map((kind) => {
    const measured = sides.find((s) => s.kind === kind);
    return {
      kind,
      focusAreas: [],
      newest: measured ? { date: '2026-12-01', cm: (measured.leftCm + measured.rightCm) / 2 } : null,
      left: measured ? { date: '2026-12-01', cm: measured.leftCm } : null,
      right: measured ? { date: '2026-12-01', cm: measured.rightCm } : null,
      frame: null,
      ratios: [],
    };
  });
  const off = { status: 'off' as const, unavailableReason: null, findings: [], missing: [] };
  return {
    formula: 'male',
    settings,
    checks: {
      leftRight: settings.leftRight.enabled ?
        {
          status: 'on',
          unavailableReason: null,
          findings: leftRightFindings,
          missing: [
            { kind: 'mid_thigh', side: 'left', reason: 'not_recorded' },
            { kind: 'mid_thigh', side: 'right', reason: 'not_recorded' },
          ],
        }
      : off,
      frame: { status: 'on', unavailableReason: null, findings: [], missing: [{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }] },
      ratio: {
        status: 'on',
        unavailableReason: null,
        findings: [],
        missing: [{ kind: 'mid_thigh', side: 'none', reason: 'not_recorded' }],
      },
      change: settings.change.enabled ?
        {
          status: 'on',
          unavailableReason: null,
          // The thigh grew 0.34%: a finding only under a higher threshold.
          findings: empty || 0.34 >= settings.change.thresholdPercent ? [] : [
            {
              kind: 'thigh',
              side: 'none',
              startDate: '2026-09-01',
              endDate: '2026-12-01',
              startCm: 58,
              endCm: 58.2,
              changePercent: 0.34,
              thresholdPercent: settings.change.thresholdPercent,
              windowMonths: settings.change.windowMonths,
              fatCorrection: 'none',
              startWeightKg: 82,
              endWeightKg: 83,
              bodyWeightHeldOrRose: true,
              focus: [
                { area: 'Quads', block: null },
                { area: 'Hamstrings', block: null },
              ],
              reference: `Grows at least ${settings.change.thresholdPercent}% over ${settings.change.windowMonths} months`,
              source: 'Tape repeats to within about 1 to 2%.',
            },
          ],
          missing: empty ? [{ kind: 'weight', side: 'none', reason: 'not_recorded' }] : [],
        }
      : off,
    },
    areas,
  };
}
