import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { EnrichedRecord } from './page';

jest.mock('@/lib/api', () => ({
  fetchLiftRecords: jest.fn(),
  fetchTrainingMaxHistory: jest.fn(),
  fetchMacrocycles: jest.fn().mockResolvedValue([]),
  fetchNonCycleRecords: jest.fn().mockResolvedValue([]),
  fetchImportBatches: jest.fn().mockResolvedValue([]),
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
  fetchRecordedPrograms: jest.fn().mockResolvedValue([]),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
  fetchBodyWeights: jest.fn().mockResolvedValue([]),
  fetchMeasurements: jest.fn().mockResolvedValue([]),
  fetchPhaseStretches: jest.fn().mockResolvedValue([]),
  // Read through the real lib/active-program, so these tests hold whichever of its reads the page uses.
  fetchUserSettings: jest.fn().mockResolvedValue({ activeProgram: '5-3-1' }),
  fetchCompliance: jest.fn().mockResolvedValue({
    windowStart: '2026-10-02',
    windowEnd: '2026-12-31',
    due: 0,
    done: 0,
    missed: 0,
    legitimateMisses: 0,
    percent: null,
    goal: 90,
    reasons: [],
  }),
}));
jest.mock('@/lib/userToday', () => ({ getUserToday: jest.fn().mockResolvedValue('2026-12-31') }));
jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('lbs'),
  getPreferredLengthUnit: jest.fn().mockResolvedValue('cm'),
  getMidThighDistanceCm: jest.fn().mockResolvedValue(15),
}));
jest.mock('./HistoryTabs', () => ({
  __esModule: true,
  default: ({
    records,
    macrocycles,
    imports,
    measurements,
    measurementsFailed,
    lengthUnit,
    phaseStretches,
    initialTab,
  }: {
    records: unknown;
    macrocycles: unknown;
    imports: unknown;
    measurements: unknown;
    measurementsFailed: boolean;
    lengthUnit: string;
    phaseStretches: unknown;
    initialTab?: string;
  }) => (
    <div
      data-records={JSON.stringify(records)}
      data-macrocycles={JSON.stringify(macrocycles)}
      data-imports={JSON.stringify(imports)}
      data-measurements={JSON.stringify(measurements)}
      data-measurements-failed={String(measurementsFailed)}
      data-length-unit={lengthUnit}
      data-phase-stretches={JSON.stringify(phaseStretches)}
      data-initial-tab={initialTab ?? 'default'}
    />
  ),
}));

import {
  fetchBodyWeights,
  fetchCompliance,
  fetchCustomPrograms,
  fetchImportBatches,
  fetchLiftRecords,
  fetchMacrocycles,
  fetchMeasurements,
  fetchNonCycleRecords,
  fetchPhaseStretches,
  fetchRecordedPrograms,
  fetchTrainingMaxHistory,
  fetchUserSettings,
} from '@/lib/api';
import HistoryPage from './page';

const historyPage = (params: { program?: string; tab?: string } = {}) => HistoryPage({ searchParams: Promise.resolve(params) });

const record = (id: string, lift: string, date: string, weight: number) => ({
  id,
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date,
  lift,
  setNum: 1,
  weight,
  reps: 5,
  notes: '',
});

async function renderRecords(): Promise<EnrichedRecord[]> {
  const html = renderToStaticMarkup((await historyPage()) as ReactElement);
  const encoded = html.match(/data-records="([^"]*)"/)?.[1];
  if (encoded === undefined) throw new Error('data-records attribute not found in rendered output');
  return JSON.parse(encoded.replace(/&quot;/g, '"')) as EnrichedRecord[];
}

// #1135: a record stored by catalog id is the same lift as one under its name.
describe('HistoryPage across stored spellings', () => {
  it('shares one PR between Bench Press and bench-press, and reads a bench-press training max', async () => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([
      record('name-row', 'Bench Press', '2026-02-01', 200),
      record('id-row', 'bench-press', '2026-03-01', 180),
    ]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({
      entries: [
        { id: 't', lift: 'bench-press', weight: 250, unit: 'lbs', date: '2026-01-01', isPR: false, source: 'program', goalMet: false },
      ],
    });

    const records = await renderRecords();
    const byId = new Map(records.map((r) => [r.id, r]));

    expect(byId.get('name-row')?.isPR).toBe(true);
    expect(byId.get('id-row')?.isPR).toBe(false);
    expect(byId.get('name-row')?.tmAtTime).toBe(250);
  });

  // #2976: a bodyweight lift's max is total load, so its sets are read as totals.
  it('works out % of TM and the PR from a bodyweight set’s total load', async () => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([
      { ...record('light', 'Chin-up', '2026-02-01', 30), loggedBodyWeight: 170 },
      { ...record('heavy', 'Chin-up', '2026-03-01', 25), loggedBodyWeight: 180 },
      record('imported', 'Chin-up', '2026-01-01', 190),
    ]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({
      entries: [
        { id: 't', lift: 'Chin-up', weight: 205, unit: 'lbs', date: '2025-12-01', isPR: false, source: 'program', goalMet: false },
      ],
    });

    const byId = new Map((await renderRecords()).map((r) => [r.id, r]));

    expect(byId.get('heavy')).toMatchObject({ tmPercent: 100, isPR: true });
    expect(byId.get('light')).toMatchObject({ tmPercent: 97.6, isPR: false });
    // Stored as its whole load: read as it is.
    expect(byId.get('imported')).toMatchObject({ tmPercent: 92.7, isPR: false });
  });

  it('gives the PR to the earlier of two sets at the same best weight on one day (#1897)', async () => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([
      record('set-1', 'Bench Press', '2026-02-01', 185),
      record('set-2', 'Bench Press', '2026-02-01', 185),
    ]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });

    const records = await renderRecords();
    const byId = new Map(records.map((r) => [r.id, r]));

    expect(byId.get('set-1')?.isPR).toBe(true);
    expect(byId.get('set-2')?.isPR).toBe(false);
  });

  it('keeps a PR apiece for two names a program can plan separately', async () => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([
      record('cable', 'Lateral Raises', '2026-02-01', 20),
      record('dumbbell', 'Lateral Raise', '2026-02-01', 40),
    ]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });

    const records = await renderRecords();

    expect(records.every((r) => r.isPR)).toBe(true);
  });
});

// #1184: non-cycle workouts are listed whichever program is active, with no training max.
describe('HistoryPage non-cycle workouts', () => {
  const nonCycle = { ...record('nc', 'Squat', '2026-03-01', 405), program: 'non-cycle', workoutNum: 4 };

  beforeEach(() => {
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchLiftRecords as jest.Mock).mockResolvedValue([record('program-row', 'Squat', '2026-02-01', 315)]);
    // The active program has a Squat max that covers the non-cycle set's date.
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({
      entries: [
        { id: 't', lift: 'Squat', weight: 350, unit: 'lbs', date: '2026-01-01', isPR: false, source: 'program', goalMet: false },
      ],
    });
  });

  it('lists one beside the program’s records, counts it for PRs, and shows no TM or %', async () => {
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([nonCycle]);
    const byId = new Map((await renderRecords()).map((r) => [r.id, r]));

    expect(byId.get('nc')).toMatchObject({ program: 'non-cycle', tmAtTime: null, tmUnit: null, tmPercent: null, isPR: true });
    expect(byId.get('program-row')).toMatchObject({ tmAtTime: 350, isPR: false });
  });

  it('shows the load notice when they can’t be fetched, and still lists the program’s records', async () => {
    (fetchNonCycleRecords as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(html).toContain('role="status"');
    expect((await renderRecords()).map((r) => r.id)).toEqual(['program-row']);
  });

  it('links to recording one', async () => {
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(html).toContain('href="/non-cycle/new"');
  });

  // #2198: Finish workout arrives with ?finished=<workoutNum>.
  it('says the workout Finish workout just finished, and nothing for a flag that isn’t a workout number', async () => {
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([nonCycle]);
    const finished = (value: string) =>
      HistoryPage({ searchParams: Promise.resolve({ finished: value }) }).then((page) => renderToStaticMarkup(page as ReactElement));

    expect(await finished('4')).toContain('Non-cycle workout 4 finished.');
    const bad = await finished('4<script>');
    expect(bad).not.toContain('finished.');
    expect(bad).not.toContain('role="status"');
  });
});

// #1197: the Macrocycles tab's list, and the notice when it can't be loaded.
describe('HistoryPage macrocycles', () => {
  const MACROCYCLE = {
    id: 'm-1',
    macrocycleNum: 1,
    startDate: '2026-01-05',
    endDate: '2026-02-01',
    status: 'completed',
    origin: 'imported',
    current: false,
    unmatched: false,
  };

  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
  });

  it('passes the program\'s macrocycles to the tabs, with no notice', async () => {
    (fetchMacrocycles as jest.Mock).mockResolvedValue([MACROCYCLE]);
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(fetchMacrocycles).toHaveBeenCalledWith('5-3-1');
    const encoded = html.match(/data-macrocycles="([^"]*)"/)?.[1] ?? '';
    expect(JSON.parse(encoded.replace(/&quot;/g, '"'))).toEqual([MACROCYCLE]);
    expect(html).not.toContain('role="status"');
  });

  it('shows the load notice when the macrocycles can\'t be fetched', async () => {
    (fetchMacrocycles as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(html).toContain('role="status"');
    expect(html).toContain('data-macrocycles="[]"');
  });
});

// #1257: the imports Undo is offered for, and the notice when they can't be loaded.
describe('HistoryPage imports', () => {
  const BATCH = { id: 'b-1', program: '5-3-1', createdAt: '2026-11-01T12:00:00.000Z', macrocycleIds: ['m-1'] };

  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
  });

  it('passes the program\'s imports to the tabs, with no notice', async () => {
    (fetchImportBatches as jest.Mock).mockResolvedValue([BATCH]);
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(fetchImportBatches).toHaveBeenCalledWith('5-3-1');
    const encoded = html.match(/data-imports="([^"]*)"/)?.[1] ?? '';
    expect(JSON.parse(encoded.replace(/&quot;/g, '"'))).toEqual([BATCH]);
    expect(html).not.toContain('role="status"');
  });

  it('says only that Undo is unavailable, and offers none, when they can\'t be fetched', async () => {
    (fetchImportBatches as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(html).toContain('Undoing an import isn’t available right now.');
    // The history itself loaded, so its notice isn't shown.
    expect(html).not.toContain('latest history');
    expect(html).toContain('data-imports="[]"');
  });
});

// #1564: the diet and training phases each Lift History row is tagged with.
describe('HistoryPage phase stretches', () => {
  const CUT = { id: 'c', setting: 'diet', phase: 'cut', startDate: '2026-01-05', endDate: null, createdAt: '' };

  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchImportBatches as jest.Mock).mockResolvedValue([]);
  });

  it('passes them to the tabs', async () => {
    (fetchPhaseStretches as jest.Mock).mockResolvedValueOnce([CUT]);
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    const encoded = html.match(/data-phase-stretches="([^"]*)"/)?.[1] ?? '';
    expect(JSON.parse(encoded.replace(/&quot;/g, '"'))).toEqual([CUT]);
  });

  it('passes none, with no notice, when they can’t be loaded', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    (fetchPhaseStretches as jest.Mock).mockRejectedValueOnce(new Error('API unavailable'));
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(html).toContain('data-phase-stretches="[]"');
    expect(html).not.toContain('role="status"');
    expect(errSpy).toHaveBeenCalledWith(
      '[HistoryPage] phase stretches fetch failed, showing no phase tags',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

// #1629: the lifter's weigh-ins for the Measurements tab, and whether they could be loaded.
describe('HistoryPage weigh-ins', () => {
  const WEIGH_IN = { date: '2026-11-30', weight: 181.4, unit: 'lbs' };

  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchImportBatches as jest.Mock).mockResolvedValue([]);
  });

  // The page opens on Lift History, so it doesn't wait on every weigh-in the lifter has: the
  // Measurements tab reads them when it first opens (#1681).
  it('leaves them for the Measurements tab to read', async () => {
    (fetchBodyWeights as jest.Mock).mockResolvedValue([WEIGH_IN]);
    renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(fetchBodyWeights).not.toHaveBeenCalled();
  });
});

// #1866: the lifter's other body measurements and length unit for the Measurements tab.
describe('HistoryPage measurements', () => {
  const CHEST = { date: '2026-11-30', kind: 'chest', side: 'none', value: 104, unit: 'cm' };

  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchImportBatches as jest.Mock).mockResolvedValue([]);
  });

  const attr = (html: string, name: string) =>
    JSON.parse((html.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? '').replace(/&quot;/g, '"'));

  it('asks for them without the weigh-ins, which have their own list, and passes them on with the length unit', async () => {
    // The API leaves the weigh-ins out (#1928), so the page passes on whatever it gets.
    const WEIGHT = { date: '2026-11-30', kind: 'weight', side: 'none', value: 181.4, unit: 'lbs' };
    (fetchMeasurements as jest.Mock).mockResolvedValueOnce([CHEST, WEIGHT]);
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(fetchMeasurements).toHaveBeenCalledWith({ excludeKind: 'weight' });
    expect(attr(html, 'data-measurements')).toEqual([CHEST, WEIGHT]);
    expect(html).toContain('data-measurements-failed="false"');
    expect(html).toContain('data-length-unit="cm"');
  });

  it('tells the tab they couldn’t be loaded, and leaves the rest of the history without a notice', async () => {
    (fetchMeasurements as jest.Mock).mockRejectedValueOnce(new Error('API unavailable'));
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);
    expect(html).toContain('data-measurements="[]"');
    expect(html).toContain('data-measurements-failed="true"');
    expect(html).not.toContain('role="status"');
  });
});

// #1300: an import can go into any of the lifter's programs, and History can show each of them.
describe('HistoryPage program', () => {
  const CUSTOM = {
    id: '0b5c1f3e-8a2d-4c6b-9e7f-1a2b3c4d5e6f',
    name: 'Sheets import',
    description: null,
    baseTemplate: null,
    createdAt: '2026-11-13',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    // Like the API: a program the account doesn't have is a 404.
    (fetchLiftRecords as jest.Mock).mockImplementation(async (program: string) => {
      if (program !== CUSTOM.id && program !== '5-3-1') throw new Error('404');
      return [];
    });
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchImportBatches as jest.Mock).mockResolvedValue([]);
    (fetchCustomPrograms as jest.Mock).mockResolvedValue([CUSTOM]);
    (fetchRecordedPrograms as jest.Mock).mockResolvedValue([]);
    (fetchUserSettings as jest.Mock).mockResolvedValue({ activeProgram: '5-3-1' });
  });

  // #1454: an import can go into a template the lifter can't pick on the Programs page.
  it('offers a template that holds the lifter’s sets, though it’s neither active nor available', async () => {
    (fetchUserSettings as jest.Mock).mockResolvedValue({ activeProgram: 'rpt' });
    (fetchRecordedPrograms as jest.Mock).mockResolvedValue(['531', 'rpt']);
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);

    const html = renderToStaticMarkup((await historyPage({ program: '531' })) as ReactElement);

    expect(html).toContain('<option value="531" selected="">5/3/1</option>');
    expect(fetchMacrocycles).toHaveBeenCalledWith('531');
    expect(fetchImportBatches).toHaveBeenCalledWith('531');
    expect(html).not.toContain('role="status"');
  });

  // #1304, #1355: the lifter switched from 5-3-1 to a custom program, and only templates holding
  // their history are offered: 5-3-1, never the catalog's others.
  it('offers a template the lifter switched away from, and no template they never used', async () => {
    (fetchUserSettings as jest.Mock).mockResolvedValue({ activeProgram: CUSTOM.id });
    (fetchCustomPrograms as jest.Mock).mockResolvedValue([CUSTOM]);
    (fetchRecordedPrograms as jest.Mock).mockResolvedValue(['5-3-1', CUSTOM.id]);
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);

    const html = renderToStaticMarkup((await historyPage({ program: '5-3-1' })) as ReactElement);

    const select = html.match(/id="history-program"[^>]*>(.*?)<\/select>/)?.[1] ?? '';
    expect([...select.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual([CUSTOM.id, '5-3-1']);
    expect(select).toContain('<option value="5-3-1" selected="">');
    expect(fetchMacrocycles).toHaveBeenCalledWith('5-3-1');
    expect(fetchImportBatches).toHaveBeenCalledWith('5-3-1');
    // An imported macrocycle with no sets still makes its template pickable (#1304).
    expect(fetchRecordedPrograms).toHaveBeenCalledWith({ macrocycles: true });
  });

  it('shows the load notice, and the other programs, when the recorded programs can’t be fetched', async () => {
    (fetchRecordedPrograms as jest.Mock).mockRejectedValue(new Error('API unavailable'));

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(html).toContain(`<option value="${CUSTOM.id}">Sheets import</option>`);
    expect(fetchMacrocycles).toHaveBeenCalledWith('5-3-1');
    expect(html).toContain('role="status"');
  });

  it('shows the lifter’s only program, with no notice, when none is active', async () => {
    (fetchUserSettings as jest.Mock).mockResolvedValue({ activeProgram: null });
    (fetchCustomPrograms as jest.Mock).mockResolvedValue([CUSTOM]);

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(fetchLiftRecords).toHaveBeenCalledWith(CUSTOM.id);
    expect(fetchMacrocycles).toHaveBeenCalledWith(CUSTOM.id);
    expect(fetchImportBatches).toHaveBeenCalledWith(CUSTOM.id);
    expect(html).not.toContain('role="status"');
    // One program, so there's nothing to choose.
    expect(html).not.toContain('id="history-program"');
  });

  // The API answers lift-records with no sets for a program with no current macrocycle.
  it('lists an imported-only program’s macrocycles and imports, with no notice', async () => {
    const imported = {
      id: 'm-imported',
      macrocycleNum: 1,
      startDate: '2024-01-01',
      endDate: '2024-01-26',
      status: 'completed',
      origin: 'imported',
      current: false,
      unmatched: false,
    };
    const batch = { id: 'b-imported', program: CUSTOM.id, createdAt: '2026-11-14T12:00:00.000Z', macrocycleIds: ['m-imported'] };
    (fetchMacrocycles as jest.Mock).mockResolvedValue([imported]);
    (fetchImportBatches as jest.Mock).mockResolvedValue([batch]);

    const html = renderToStaticMarkup((await historyPage({ program: CUSTOM.id })) as ReactElement);

    expect(fetchLiftRecords).toHaveBeenCalledWith(CUSTOM.id);
    expect(html).not.toContain('role="status"');
    const attr = (name: string) => JSON.parse((html.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? '').replace(/&quot;/g, '"'));
    expect(attr('data-macrocycles')).toEqual([imported]);
    expect(attr('data-imports')).toEqual([batch]);
  });

  it('offers no picker when the active program isn’t among the lifter’s programs', async () => {
    (fetchUserSettings as jest.Mock).mockResolvedValue({ activeProgram: '9f0e1d2c-3b4a-4596-8a7b-6c5d4e3f2a1b' });
    (fetchCustomPrograms as jest.Mock).mockResolvedValue([CUSTOM, { ...CUSTOM, id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'Other' }]);

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(html).not.toContain('id="history-program"');
  });

  it('shows the active program by default, and offers the others', async () => {
    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(fetchMacrocycles).toHaveBeenCalledWith('5-3-1');
    expect(html).toContain('<label for="history-program">Program</label>');
    expect(html).toContain(`<option value="${CUSTOM.id}">Sheets import</option>`);
    expect(html).toMatch(/<option value="5-3-1" selected="">[^<]* \(active\)<\/option>/);
  });

  it('shows the program asked for when it’s one of the lifter’s', async () => {
    const html = renderToStaticMarkup((await historyPage({ program: CUSTOM.id })) as ReactElement);

    expect(fetchMacrocycles).toHaveBeenCalledWith(CUSTOM.id);
    expect(fetchMacrocycles).not.toHaveBeenCalledWith('5-3-1');
    expect(html).toContain(`<option value="${CUSTOM.id}" selected="">Sheets import</option>`);
  });

  it('shows the active program when the one asked for isn’t the lifter’s', async () => {
    await historyPage({ program: 'someone-elses' });

    expect(fetchMacrocycles).toHaveBeenCalledWith('5-3-1');
    expect(fetchMacrocycles).not.toHaveBeenCalledWith('someone-elses');
  });

  it('loads only non-cycle workouts, with no notice, for an account with no program', async () => {
    (fetchUserSettings as jest.Mock).mockResolvedValue({ activeProgram: null });
    (fetchCustomPrograms as jest.Mock).mockResolvedValue([]);

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(fetchLiftRecords).not.toHaveBeenCalled();
    expect(fetchMacrocycles).not.toHaveBeenCalled();
    expect(fetchNonCycleRecords).toHaveBeenCalled();
    expect(html).not.toContain('role="status"');
  });

  it('shows the load notice, and the active program, when the custom programs can’t be fetched', async () => {
    (fetchCustomPrograms as jest.Mock).mockRejectedValue(new Error('API unavailable'));

    const html = renderToStaticMarkup((await historyPage({ program: CUSTOM.id })) as ReactElement);

    expect(fetchMacrocycles).toHaveBeenCalledWith('5-3-1');
    expect(html).toContain('role="status"');
  });

  it('shows the load notice, and the lifter’s first program, when their settings can’t be fetched', async () => {
    (fetchUserSettings as jest.Mock).mockRejectedValue(new Error('API unavailable'));

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(fetchMacrocycles).toHaveBeenCalledWith(CUSTOM.id);
    expect(html).toContain('role="status"');
  });
});

// The Physique page links to the Measurements tab (#2276).
describe('HistoryPage ?tab=', () => {
  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchImportBatches as jest.Mock).mockResolvedValue([]);
  });

  const initialTab = async (tab?: string) =>
    renderToStaticMarkup((await historyPage(tab === undefined ? {} : { tab })) as ReactElement).match(/data-initial-tab="([^"]*)"/)?.[1];

  it('opens on the tab the address names, and Lift History otherwise (#2276, #2987)', async () => {
    expect(await initialTab('measurements')).toBe('measurements');
    expect(await initialTab('timeline')).toBe('timeline');
    expect(await initialTab('macrocycles')).toBe('macrocycles');
    expect(await initialTab()).toBe('history');
    expect(await initialTab('nope')).toBe('history');
  });
});

// Program compliance across every program (#3339).
describe('HistoryPage compliance', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    (fetchLiftRecords as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxHistory as jest.Mock).mockResolvedValue({ entries: [] });
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => errorSpy.mockRestore());

  // spec: requirement-323, requirement-324
  it('shows the figure against the goal, the misses, and each skip reason with a note on one that recurs', async () => {
    (fetchCompliance as jest.Mock).mockResolvedValueOnce({
      windowStart: '2026-10-02',
      windowEnd: '2026-12-31',
      due: 14,
      done: 12,
      missed: 2,
      legitimateMisses: 1,
      percent: 86,
      goal: 90,
      reasons: [
        { reason: 'illness', count: 2, macrocycles: 2, recurring: true },
        { reason: 'travel', count: 1, macrocycles: 1, recurring: false },
      ],
    });

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(fetchCompliance).toHaveBeenCalledWith('2026-12-31');
    expect(html).toContain('id="compliance"');
    expect(html).toContain('86% of workouts done · goal 90%');
    expect(html).toContain('Below your goal');
    expect(html).toContain('12 of 14 due workouts done in the last 91 days, in all your programs. 2 workouts missed, 1 of them for injury, excessive fatigue or illness.');
    expect(html).toContain('Illness has come up in 2 macrocycles. This can point at nutrition and recovery.');
    expect(html).toContain('Travel');
    expect(html).not.toContain('couldn’t load your compliance');
  });

  it('says compliance couldn’t be loaded, and still shows the history, when the read fails', async () => {
    (fetchCompliance as jest.Mock).mockRejectedValueOnce(new Error('API down'));

    const html = renderToStaticMarkup((await historyPage()) as ReactElement);

    expect(html).toContain('We couldn’t load your compliance just now.');
    expect(html).toContain('data-records=');
    expect(errorSpy).toHaveBeenCalledWith('[HistoryPage] compliance fetch failed, saying so in its section', expect.any(Error));
  });
});
