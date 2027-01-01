import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn().mockResolvedValue({ macrocycleNum: 1, currentWeekType: 'training' }),
  fetchProgramSpec: jest.fn().mockResolvedValue([
    { week: 1, offset: 0, lift: 'Bench Press', order: 1, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
    { week: 2, offset: 0, lift: 'Bench Press', order: 1, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
  ]),
  fetchAllLiftMetadata: jest.fn(),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
  fetchEquipment: jest.fn().mockResolvedValue({ equipment: null }),
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('leangains'),
}));

jest.mock('@/lib/loadWorkoutPlan', () => ({
  loadComplexes: jest.fn().mockResolvedValue([]),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn(() => {
    throw new Error('REDIRECT');
  }),
  useRouter: () => ({ refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({ patchLiftMetadata: jest.fn() }));

// Not under test; it imports the client API.
jest.mock('./LiftRecordsImportForm', () => ({
  __esModule: true,
  default: () => null,
}));

import { fetchAllLiftMetadata, fetchCustomPrograms, fetchEquipment, fetchProgramSpec } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { loadComplexes } from '@/lib/loadWorkoutPlan';
import MacrocycleProgramPage from './page';

const mockedMetadata = fetchAllLiftMetadata as unknown as jest.Mock;

async function render() {
  const page = await MacrocycleProgramPage({ params: Promise.resolve({ macrocycleNum: '1' }) });
  return renderToStaticMarkup(page as ReactElement);
}

describe('MacrocycleProgramPage — Edit Program link and heading (#976)', () => {
  const CUSTOM_ID = '0b6f1c9e-4a52-4c1e-9d1b-1a2b3c4d5e6f';
  beforeEach(() => mockedMetadata.mockResolvedValue([]));

  it('links a custom program to Edit Custom, headed by its name', async () => {
    jest.mocked(getActiveProgram).mockResolvedValueOnce(CUSTOM_ID);
    jest.mocked(fetchCustomPrograms).mockResolvedValueOnce([
      { id: CUSTOM_ID, name: 'My Strength Block' } as never,
    ]);
    const html = await render();
    expect(html).toContain(`<a class="editLink" href="/programs?edit=${CUSTOM_ID}">Edit Program</a>`);
    expect(html).toMatch(/<h1[^>]*>My Strength Block<\/h1>/);
    expect(html).not.toContain(CUSTOM_ID + '</h1>');
  });

  it('links a built-in program to Clone Template as Customize Program, headed by its catalog name', async () => {
    jest.mocked(getActiveProgram).mockResolvedValueOnce('5-3-1');
    const html = await render();
    expect(html).toContain('<a class="editLink" href="/programs?clone=531">Customize Program</a>');
    expect(html).toMatch(/<h1[^>]*>5\/3\/1<\/h1>/);
  });

  it('drops the Coming soon placeholder', async () => {
    const html = await render();
    expect(html).not.toContain('Coming soon');
    expect(html).not.toContain('aria-disabled');
  });

  it('links an id that is neither to the Programs page', async () => {
    jest.mocked(getActiveProgram).mockResolvedValueOnce('not-a-program');
    const html = await render();
    expect(html).toContain('<a class="editLink" href="/programs">Edit Program</a>');
    expect(html).toMatch(/<h1[^>]*>not-a-program<\/h1>/);
  });

  it("says Custom program when the custom programs can't be read", async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(getActiveProgram).mockResolvedValueOnce(CUSTOM_ID);
    jest.mocked(fetchCustomPrograms).mockRejectedValueOnce(new Error('down'));
    const html = await render();
    expect(html).toMatch(/<h1[^>]*>Custom program<\/h1>/);
    expect(html).toContain(`href="/programs?edit=${CUSTOM_ID}"`);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('custom programs fetch failed'), expect.any(Error));
    error.mockRestore();
  });
});

describe('MacrocycleProgramPage — heading levels (#2230)', () => {
  it('puts its section headings one level below the h1', async () => {
    mockedMetadata.mockResolvedValue([]);
    const html = await render();
    expect(html).toMatch(/<h2[^>]*>\s*Lifts\b/);
    expect(html).toMatch(/<h2[^>]*>Sets per week<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Focus work<\/h2>/);
    expect(html).not.toMatch(/<h3/);
  });
});

describe('MacrocycleProgramPage — equipment (#2288)', () => {
  beforeEach(() => mockedMetadata.mockResolvedValue([]));

  it('marks no lift for a lifter with no saved list', async () => {
    const html = await render();
    expect(html).toMatch(/<li[^>]*>Bench Press<\/li>/);
    expect(html).not.toContain('Needs ');
  });

  // #2534: the page leads to where the list is saved, until one is.
  const equipmentLink = /<a href="\/settings\/equipment">Set your equipment<\/a>/;

  it('links to Settings → Equipment for a lifter with no saved list', async () => {
    expect(await render()).toMatch(equipmentLink);
    // "I have everything" saves no list either, so the note mustn't say nothing is saved (#3515).
    expect(await render()).toContain('Every lift shows as one you can do.');
  });

  it('drops the link once a list is saved, even an empty one', async () => {
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: [] });
    expect(await render()).not.toMatch(equipmentLink);
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: ['dumbbells'] });
    expect(await render()).not.toMatch(equipmentLink);
  });

  it('does not ask for a list when the equipment read fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(fetchEquipment).mockRejectedValueOnce(new Error('API down'));
    expect(await render()).not.toMatch(equipmentLink);
    error.mockRestore();
  });

  it('marks a lift the saved list can’t do, a list with nothing ticked too', async () => {
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: [] });
    expect(await render()).toContain('Needs a barbell, a squat rack and a flat bench.');
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: ['barbell', 'rack', 'flat-bench'] });
    expect(await render()).not.toContain('Needs ');
  });

  it('names the swap that stands in for a lift, with the program still listing the lift', async () => {
    jest.mocked(fetchEquipment).mockResolvedValueOnce({ equipment: [] });
    mockedMetadata.mockResolvedValue([{ lift: 'Bench Press', muscleGroups: [], secondaryMuscleGroups: [], substitutions: ['Push-up'] }]);
    const html = await render();
    expect(html).toContain('Needs a barbell, a squat rack and a flat bench. Your workouts use Push-up instead.');
    expect(html).toContain('Go back to Bench Press');
  });
});

describe('MacrocycleProgramPage — weekly sets (#1018)', () => {
  it("counts the program's weekly sets per muscle", async () => {
    mockedMetadata.mockResolvedValue([]);
    const html = await render();
    expect(html).toContain('Weekly working sets by muscle group');
    expect(html).toMatch(/<th scope="row"[^>]*>Chest<\/th><td[^>]*>3<\/td>/);
    expect(html).not.toContain('muscle settings didn’t load');
  });

  it('still counts, by built-in muscles, and says so, when the muscle settings fail to load', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedMetadata.mockRejectedValue(new Error('API down'));
    const html = await render();
    // A data-level check: the fallback still yields the counts, not an empty table.
    expect(html).toMatch(/<th scope="row"[^>]*>Chest<\/th><td[^>]*>3<\/td>/);
    expect(html).toContain('Your muscle settings didn’t load');
    expect(error).toHaveBeenCalledWith(
      '[MacrocycleProgramPage] lift metadata fetch failed; counting sets by built-in muscle defaults',
      expect.any(Error),
    );
    error.mockRestore();
  });

  it("counts a round of the lifter's own complex as a set of each of its lifts (#2082)", async () => {
    mockedMetadata.mockResolvedValue([]);
    jest.mocked(fetchProgramSpec).mockResolvedValueOnce([
      { week: 1, offset: 0, lift: 'complex:c-bear', order: 1, sets: 4, reps: 1, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
    ] as never);
    jest.mocked(loadComplexes).mockResolvedValueOnce([
      {
        id: 'c-bear',
        name: 'Bear',
        components: [
          { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
          { lift: 'Front Squat', reps: 1, name: 'Front Squat' },
        ],
        interval: null,
        trainingMax: null,
        createdAt: '2026-11-27T00:00:00.000Z',
      },
    ]);
    const html = await render();
    expect(html).not.toContain('complex:');
    expect(html).not.toContain('No muscle assigned, so not in the totals above');
    // Quads: 4 sets of Front Squat (primary) and half credit for 4 of Deadlift (secondary).
    expect(html).toMatch(/<th scope="row"[^>]*>Quads<\/th><td[^>]*>6<\/td>/);
  });
});
