import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn().mockResolvedValue(null),
  fetchProgramSpec: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchEquipment: jest.fn().mockResolvedValue({ equipment: null }),
}));
jest.mock('@/lib/volumeResolvers', () => ({
  loadVolumeResolvers: jest.fn().mockResolvedValue({ overrides: [], customLifts: [], overridesFailed: false, customLiftsFailed: false }),
}));
jest.mock('@/lib/active-program', () => ({ getActiveProgram: jest.fn().mockResolvedValue('custom-1') }));
jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('lbs'),
  getPhaseSuggestionDays: jest.fn().mockResolvedValue(14),
  getDefaultWeightIncrement: jest.fn().mockResolvedValue(2.5),
}));

// Echo the lifts the page offers focus rules.
jest.mock('./FocusSetup', () => ({
  __esModule: true,
  default: ({
    programLifts,
    prefillArea,
    phaseSuggestionDays,
    owned,
    waveIncrements,
    muscleOverrides,
  }: {
    programLifts: string[];
    prefillArea?: string;
    phaseSuggestionDays?: number;
    owned?: string[];
    waveIncrements: { plate: number; plateVaries: boolean };
    muscleOverrides?: { lift: string }[];
  }) => (
    <div
      data-muscles={(muscleOverrides ?? []).map((row) => row.lift).join(' ')}
      data-lifts={JSON.stringify(programLifts)}
      data-wave={JSON.stringify(waveIncrements)}
      data-prefill={prefillArea ?? 'none'}
      data-days={phaseSuggestionDays}
      data-owned={owned === undefined ? 'none' : owned.join(' ')}
    />
  ),
}));

import { fetchCustomLifts, fetchEquipment, fetchProgramSpec } from '@/lib/api';
import { getPhaseSuggestionDays } from '@/lib/preferences';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import FocusPage from './page';

const row = (lift: string) => ({ week: 1, offset: 0, lift, order: 1, increment: 5, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' });

describe('FocusPage — program lifts', () => {
  it('names a custom lift by its name and leaves a complex row out (#1495)', async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([row('Squat'), row('custom-uuid'), row('complex:c-bear')]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([
      {
        id: 'custom-uuid',
        name: 'Belt Squat',
        classification: 'accessory',
        movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
        isBodyweightComponent: false,
        isCustom: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const html = renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    const encoded = html.match(/data-lifts="([^"]*)"/)?.[1];
    if (encoded === undefined) throw new Error('data-lifts attribute not found');

    expect(JSON.parse(encoded.replace(/&quot;/g, '"'))).toEqual(['Squat', 'Belt Squat']);
  });
});

describe('FocusPage — a new block from a physique finding (#2276)', () => {
  beforeEach(() => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
  });
  const prefill = async (area?: string | string[]) =>
    renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({ area }) })) as ReactElement).match(/data-prefill="([^"]*)"/)?.[1];

  it('fills in the focus area `?area=` names', async () => {
    expect(await prefill('Quads')).toBe('Quads');
  });

  it('fills in nothing for no area, an unknown one, or a repeated one', async () => {
    expect(await prefill()).toBe('none');
    expect(await prefill('Ankles')).toBe('none');
    expect(await prefill(['Quads', 'Calves'])).toBe('none');
  });
});

describe('FocusPage — the equipment new pools are picked from (#2289)', () => {
  beforeEach(() => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
  });
  const owned = async () =>
    renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement).match(/data-owned="([^"]*)"/)?.[1];

  it('passes on the saved list, and none for no saved list', async () => {
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: ['barbell', 'rack'] });
    expect(await owned()).toBe('barbell rack');
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: null });
    expect(await owned()).toBe('none');
  });

  it('passes on none, and logs it, when the read fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(fetchEquipment).mockRejectedValueOnce(new Error('API down'));
    expect(await owned()).toBe('none');
    expect(error).toHaveBeenCalledWith('[FocusPage] equipment read failed, using every lift', expect.any(Error));
    error.mockRestore();
  });
});

describe('FocusPage — the lifter’s muscles (#2702)', () => {
  it('passes the lifter’s muscle settings, so the pool judges a lift as the workout does', async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
    jest.mocked(loadVolumeResolvers).mockResolvedValueOnce({
      overrides: [
        {
          lift: 'Bench Press',
          muscleGroups: ['Biceps'],
          secondaryMuscleGroups: [],
          substitutions: [],
          foundational: false,
          progression: null,
          progressionIncrement: null,
          repsLow: null,
          repsHigh: null,
          demoUrl: null,
        },
      ],
      customLifts: [],
      overridesFailed: false,
      customLiftsFailed: false,
    });
    const html = renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('data-muscles="Bench Press"');
    expect(loadVolumeResolvers).toHaveBeenCalledWith('FocusPage');
  });
});

describe('FocusPage — the phase suggestion look-ahead (#2478)', () => {
  it('passes the lifter’s saved days to the setup', async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
    jest.mocked(getPhaseSuggestionDays).mockResolvedValueOnce(45);
    const html = renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('data-days="45"');
  });
});

describe('FocusPage — what a wave lift works out with (#2582)', () => {
  it("rounds to the program's increment", async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([row('Squat')]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
    const html = renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain(`data-wave="${JSON.stringify({ plate: 5, plateVaries: false }).replace(/"/g, '&quot;')}"`);
  });

  it('says when the program rounds its rows to different increments', async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([row('Squat'), { ...row('Curl'), increment: 2.5 }]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
    const html = renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain(`data-wave="${JSON.stringify({ plate: 5, plateVaries: true }).replace(/"/g, '&quot;')}"`);
  });

  it("rounds to the lifter's default with no program rows", async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
    const html = renderToStaticMarkup((await FocusPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain(`data-wave="${JSON.stringify({ plate: 2.5, plateVaries: false }).replace(/"/g, '&quot;')}"`);
  });
});
