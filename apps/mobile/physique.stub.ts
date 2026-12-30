import type { PhysiqueResponse } from '@lifting-logbook/types';

// The Physique screen's test response (#2277), shared by physique.test.tsx and the theme and
// readability tests (#3111).

/**
 * Replaces `global.fetch` with the reads the Physique screen makes, answering with {@link physique}
 * and a lifter in lbs and inches, with no weigh-ins; for the theme and readability tests. Put the
 * real `fetch` back after each test.
 */
export function installPhysiqueApi(): void {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
    if (url.includes('/body-weight?')) return Promise.resolve(json([]));
    if (url.endsWith('/users/me/settings')) return Promise.resolve(json({ unit: 'lbs', lengthUnit: 'in', bodyFatFormula: null, midThighDistanceCm: 15 }));
    return Promise.resolve(json(physique()));
  }) as typeof fetch;
}

const BICEPS_BLOCK = { id: 'block-1', status: 'active' as const, rangeStart: '2026-12-01', rangeEnd: '2026-12-31' };

/** An arm 6.5% apart and a forearm 11.5% apart (or none), a ratio past its band, and two things missing. */
export function physique({ largeGap = true, empty = false } = {}): PhysiqueResponse {
  const gap = (
    kind: string,
    leftCm: number,
    rightCm: number,
    focus: PhysiqueResponse['checks']['leftRight']['findings'][number]['focus'],
  ): PhysiqueResponse['checks']['leftRight']['findings'][number] => ({
    kind,
    date: '2026-12-01',
    leftCm,
    rightCm,
    smallerSide: 'left',
    differencePercent: ((rightCm - leftCm) / rightCm) * 100,
    thresholdPercent: 3,
    focus,
    reference: 'Left and right within 3% of the larger side',
    source: 'Tape study, https://example.org/tape.',
  });
  const on = { status: 'on' as const, unavailableReason: null, findings: [], missing: [] };
  return {
    formula: 'male',
    // The screen never reads the settings back; the checks already apply them.
    settings: {} as PhysiqueResponse['settings'],
    checks: {
      leftRight: {
        ...on,
        findings: empty
          ? []
          : [
              gap('upper_arm', 36, 38.5, [
                { area: 'Biceps', block: BICEPS_BLOCK },
                { area: 'Triceps', block: null },
              ]),
              ...(largeGap ? [gap('forearm', 27, 30.5, [{ area: 'Forearms', block: null }])] : []),
            ],
        missing: [{ kind: 'mid_thigh', side: 'left', reason: 'not_recorded' }],
      },
      frame: { ...on, missing: [{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }] },
      ratio: {
        ...on,
        findings: empty
          ? []
          : [
              {
                ratio: 'shoulders_to_waist',
                numeratorKind: 'shoulders',
                denominatorKind: 'natural_waist',
                numeratorCm: 110,
                denominatorCm: 88,
                date: '2026-12-01',
                value: 1.25,
                outside: 'above',
                bandEnd: 1.2,
                focus: [],
                reference: 'Your band',
                source: 'Your settings.',
              } as unknown as PhysiqueResponse['checks']['ratio']['findings'][number],
            ],
      },
      change: { status: 'off', unavailableReason: null, findings: [], missing: [] },
    },
    areas: [
      {
        kind: 'upper_arm',
        focusAreas: [],
        newest: { date: '2026-12-01', cm: 37.25 },
        left: empty ? null : { date: '2026-12-01', cm: 36 },
        right: null,
        frame: null,
        ratios: [],
      },
      {
        kind: 'back_width',
        focusAreas: [],
        newest: { date: '2026-12-01', cm: 45 },
        left: null,
        right: null,
        frame: null,
        ratios: [],
      },
      { kind: 'neck', focusAreas: [], newest: null, left: null, right: null, frame: null, ratios: [] },
    ],
  };
}
