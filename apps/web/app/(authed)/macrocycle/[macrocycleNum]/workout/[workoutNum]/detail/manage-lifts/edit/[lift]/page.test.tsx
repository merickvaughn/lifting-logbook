import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchWorkout: jest.fn(),
  fetchAllLiftMetadata: jest.fn(),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

jest.mock('@/components/LiftEditor', () => ({
  __esModule: true,
  default: ({
    program,
    initialMetadata,
    muscles,
    defaultMuscles,
    otherLinks,
    workoutHref,
  }: {
    workoutHref?: string;
    program: string;
    initialMetadata: { lift: string; foundational: boolean; progression: string | null; demoUrl: string | null };
    otherLinks: string[];
    muscles: { primary: string[]; secondary: string[]; source: string };
    defaultMuscles: { primary: string[] } | null;
  }) => (
    <div>
      lift-editor:{program}:{initialMetadata.lift}:{String(initialMetadata.foundational)}|muscles:
      {muscles.source}:{muscles.primary.join(',')}/{muscles.secondary.join(',')}|defaults:
      {defaultMuscles ? defaultMuscles.primary.join(',') : 'none'}|returns:{workoutHref ?? 'manage-lifts'}
      |progression:{initialMetadata.progression ?? 'none'}|link:{initialMetadata.demoUrl ?? 'none'}|others:
      {otherLinks.join(',') || 'none'}|
    </div>
  ),
}));

import { notFound } from 'next/navigation';
import { fetchAllLiftMetadata, fetchCustomLifts, fetchWorkout } from '@/lib/api';
import EditLiftPage from './page';

const mockedCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedWorkout = fetchWorkout as unknown as jest.Mock;
const mockedMetadata = fetchAllLiftMetadata as unknown as jest.Mock;
const mockedNotFound = notFound as unknown as jest.Mock;

const workout = (...lifts: string[]) => ({
  macrocycleNum: 1,
  week: 1,
  lifts: lifts.map((lift) => ({ lift, planned: true, sets: [] })),
});

const row = (lift: string, muscleGroups: string[], foundational = true) => ({
  lift,
  muscleGroups,
  secondaryMuscleGroups: [],
  substitutions: [],
  foundational,
  progression: null,
  progressionIncrement: null,
  repsLow: null,
  repsHigh: null,
});

async function renderEdit(lift: string, query: { from?: string | string[] } = {}): Promise<string> {
  const element = (await EditLiftPage({
    params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1', lift: encodeURIComponent(lift) }),
    searchParams: Promise.resolve(query),
  })) as ReactElement;
  // renderToStaticMarkup separates adjacent text nodes with comments; drop them.
  return renderToStaticMarkup(element).replace(/<!-- -->/g, '');
}

describe('EditLiftPage (#1190)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedWorkout.mockResolvedValue(workout('squat', 'deadlift'));
    mockedMetadata.mockResolvedValue([row('squat', ['quads']), row('deadlift', [])]);
  });

  it('opens the editor with the lift’s stored metadata', async () => {
    const html = await renderEdit('squat');

    expect(html).toContain('Edit Lift: squat');
    // The program too, whose own maxes the editor's modifications section edits (#1153).
    expect(html).toContain('lift-editor:5-3-1:squat:true');
    // Resolved over the list, so a legacy lowercase tag reads as the vocabulary's muscle.
    expect(html).toContain('muscles:custom:Quads/');
    expect(mockedWorkout).toHaveBeenCalledWith('5-3-1', 1);
  });

  it('gives a lift with no stored muscles its built-in defaults (#1017)', async () => {
    const html = await renderEdit('deadlift');
    expect(html).toContain('muscles:default:Glutes,Hamstrings,Lower Back/Quads,Traps,Upper Back,Forearms');
    expect(html).toContain('defaults:Glutes,Hamstrings,Lower Back');
  });

  it('decodes the lift segment before looking it up', async () => {
    mockedWorkout.mockResolvedValue(workout('Front Squat'));
    mockedMetadata.mockResolvedValue([row('Front Squat', ['Core'], false)]);

    const html = await renderEdit('Front Squat');
    expect(html).toContain('lift-editor:5-3-1:Front Squat:false');
    expect(html).toContain('muscles:custom:Core/');
  });

  // Before #1017 this page saved a multi-word lift under its URL-encoded name.
  it('fills the editor from a legacy URL-encoded row, under the real name', async () => {
    mockedWorkout.mockResolvedValue(workout('Front Squat'));
    mockedMetadata.mockResolvedValue([row('Front%20Squat', ['Core'])]);

    const html = await renderEdit('Front Squat');
    expect(html).toContain('lift-editor:5-3-1:Front Squat:true');
    expect(html).toContain('muscles:custom:Core/');
  });

  it('prefers the real-name row to a legacy one', async () => {
    mockedWorkout.mockResolvedValue(workout('Front Squat'));
    mockedMetadata.mockResolvedValue([row('Front%20Squat', ['Core']), row('Front Squat', ['Quads'], false)]);

    const html = await renderEdit('Front Squat');
    expect(html).toContain('lift-editor:5-3-1:Front Squat:false');
    expect(html).toContain('muscles:custom:Quads/');
  });

  it('gives a lift without built-in defaults none', async () => {
    mockedWorkout.mockResolvedValue(workout('Zercher Carry'));
    mockedMetadata.mockResolvedValue([]);

    const html = await renderEdit('Zercher Carry');
    expect(html).toContain('lift-editor:5-3-1:Zercher Carry:false');
    expect(html).toContain('muscles:none:/');
    expect(html).toContain('defaults:none');
  });

  it('matches a lift the workout stores under another spelling', async () => {
    mockedWorkout.mockResolvedValue(workout('Bench Press'));

    const html = await renderEdit('bench-press');
    expect(html).toContain('lift-editor:5-3-1:bench-press:false');
    expect(html).toContain('muscles:default:Chest/Triceps,Front Delts');
  });

  // A save gives the lift a row of its own, which outranks the other spelling's, so the form
  // starts from what applies now (#2293).
  it('fills a lift with no row of its own from the one under its other spelling', async () => {
    mockedWorkout.mockResolvedValue(workout('Bench Press'));
    mockedMetadata.mockResolvedValue([{ ...row('Bench Press', ['Triceps']), progression: 'double' }]);

    const html = await renderEdit('bench-press');
    expect(html).toContain('lift-editor:5-3-1:bench-press:true');
    expect(html).toContain('muscles:custom:Triceps/');
    expect(html).toContain('|progression:double|');
  });

  it('fills the form from the lift’s own row ahead of another spelling’s', async () => {
    mockedWorkout.mockResolvedValue(workout('Back Squat'));
    mockedMetadata.mockResolvedValue([
      { ...row('Squat', ['Core']), progression: 'double' },
      { ...row('Back Squat', ['Glutes'], false), progression: 'linear' },
    ]);

    const html = await renderEdit('Back Squat');
    expect(html).toContain('lift-editor:5-3-1:Back Squat:false');
    expect(html).toContain('muscles:custom:Glutes/');
    expect(html).toContain('|progression:linear|');
  });

  // Set counts keep two names of one lift apart (`lookupByStoredId`, #1135), so Squat's muscles
  // don't count for Back Squat, and a save of Back Squat mustn't start counting them.
  it('shows the muscles the set counts use, when only another name of the lift has its own', async () => {
    mockedWorkout.mockResolvedValue(workout('Back Squat'));
    mockedMetadata.mockResolvedValue([{ ...row('Squat', ['Core']), progression: 'double' }]);

    const html = await renderEdit('Back Squat');
    expect(html).toContain('|progression:double|');
    expect(html).toContain('muscles:default:');
  });

  it('ignores a row whose name only looks encoded', async () => {
    mockedWorkout.mockResolvedValue(workout('Front Squat'));
    // Decodes to "Front Squat", but encodeURIComponent writes "Front%20Squat".
    mockedMetadata.mockResolvedValue([row('Front%20Squa%74', ['Core'])]);

    const html = await renderEdit('Front Squat');
    expect(html).toContain('lift-editor:5-3-1:Front Squat:false');
    expect(html).toContain('muscles:default:');
  });

  it('404s a lift that is not in the workout, without fetching its metadata', async () => {
    await expect(renderEdit('not-a-lift')).rejects.toThrow('NOT_FOUND');
    expect(mockedMetadata).not.toHaveBeenCalled();
  });

  it('404s a complex slot the workout plans, which has no lift metadata (#1495)', async () => {
    mockedWorkout.mockResolvedValue(workout('complex:c-bear'));
    await expect(renderEdit('complex:c-bear')).rejects.toThrow('NOT_FOUND');
    expect(mockedMetadata).not.toHaveBeenCalled();
  });

  it('404s when the workout does not exist', async () => {
    mockedWorkout.mockResolvedValue(null);

    await expect(renderEdit('squat')).rejects.toThrow('NOT_FOUND');
  });

  // Only a missing workout or lift is a 404. fetchWorkout returns null for the API's 404 and
  // throws for anything else, which must reach the error boundary, not the not-found page.
  it('lets a failed workout fetch reach the error boundary', async () => {
    mockedWorkout.mockRejectedValue(new Error('API 503 Service Unavailable for /programs/5-3-1/workouts/1'));

    await expect(renderEdit('squat')).rejects.toThrow('API 503');
    expect(mockedNotFound).not.toHaveBeenCalled();
  });

  it('lets a failed metadata fetch reach the error boundary', async () => {
    mockedMetadata.mockRejectedValue(new Error('API 500 Internal Server Error for /lifts/metadata'));

    await expect(renderEdit('squat')).rejects.toThrow('API 500');
    expect(mockedNotFound).not.toHaveBeenCalled();
  });

  it('redirects an old URL to the number the workout was read from (#1198)', async () => {
    mockedWorkout.mockResolvedValue({ ...workout('squat'), macrocycleNum: 2 });
    await expect(renderEdit('squat')).rejects.toThrow('REDIRECT:/macrocycle/2/workout/1/detail/manage-lifts/edit/squat');
  });
});

describe('EditLiftPage — a lift stored under an id (#1807)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedWorkout.mockResolvedValue(workout('custom-lift-zc', 'barbell-row'));
    mockedMetadata.mockResolvedValue([]);
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-zc', name: 'Zercher Carry' }]);
  });

  it('heads a custom lift’s id with its name, editing the stored lift', async () => {
    const html = await renderEdit('custom-lift-zc');

    expect(html).toContain('Edit Lift: Zercher Carry<');
    expect(html).toContain('lift-editor:5-3-1:custom-lift-zc:');
  });

  it('heads a catalog id with the catalog name, editing the stored lift', async () => {
    const html = await renderEdit('barbell-row');

    expect(html).toContain('Edit Lift: Barbell Row<');
    expect(html).toContain('lift-editor:5-3-1:barbell-row:');
  });

  it('heads a custom lift by its id, and says why, when the custom-lift read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));

    expect(await renderEdit('custom-lift-zc')).toContain('Edit Lift: custom-lift-zc<');
    expect(errSpy).toHaveBeenCalledWith('[EditLiftPage] custom lifts fetch failed, showing custom lifts by id', expect.any(Error));
    errSpy.mockRestore();
  });
});

describe('EditLiftPage — the how-to link the workout shows (#2293)', () => {
  const LINK = 'https://example.com/form';
  const linked = (lift: string, demoUrl: string | null = LINK) => ({ ...row(lift, []), demoUrl });
  const NAMESAKE = { id: 'custom-lift-fp', name: 'Face Pull' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCustomLifts.mockResolvedValue([]);
  });

  it('shows a link stored under another spelling, and names the row to clear it from', async () => {
    mockedWorkout.mockResolvedValue(workout('Back Squat'));
    mockedMetadata.mockResolvedValue([linked('Squat'), linked('Deadlift')]);

    expect(await renderEdit('Back Squat')).toContain(`|link:${LINK}|others:Squat|`);
  });

  it('shows it too when the lift’s own row has none', async () => {
    mockedWorkout.mockResolvedValue(workout('Back Squat'));
    mockedMetadata.mockResolvedValue([linked('Back Squat', null), linked('Squat')]);

    expect(await renderEdit('Back Squat')).toContain(`|link:${LINK}|others:Squat|`);
  });

  it('names no other row when only the lift’s own has a link', async () => {
    mockedWorkout.mockResolvedValue(workout('Back Squat'));
    mockedMetadata.mockResolvedValue([linked('Back Squat'), linked('Squat', null)]);

    expect(await renderEdit('Back Squat')).toContain(`|link:${LINK}|others:none|`);
  });

  it('shows a custom lift’s link stored under its name when the workout plans its id', async () => {
    mockedWorkout.mockResolvedValue(workout(NAMESAKE.id));
    mockedMetadata.mockResolvedValue([linked(NAMESAKE.name), linked('face-pull')]);
    mockedCustomLifts.mockResolvedValue([NAMESAKE]);

    expect(await renderEdit(NAMESAKE.id)).toContain(`|link:${LINK}|others:Face Pull|`);
  });

  // Every lift here is a catalog spelling, which alone gives no reason to read the custom lifts.
  it('keeps a custom lift named like a catalog one apart from the catalog’s', async () => {
    mockedWorkout.mockResolvedValue(workout(NAMESAKE.name));
    mockedMetadata.mockResolvedValue([linked('face-pull')]);
    mockedCustomLifts.mockResolvedValue([NAMESAKE]);

    expect(await renderEdit(NAMESAKE.name)).toContain('|link:none|others:none|');
  });

  it('names no row to clear when the custom-lift read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedWorkout.mockResolvedValue(workout('face-pull'));
    mockedMetadata.mockResolvedValue([linked('face-pull'), linked(NAMESAKE.name)]);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));

    expect(await renderEdit('face-pull')).toContain(`|link:${LINK}|others:none|`);
    errSpy.mockRestore();
  });
});

describe('EditLiftPage — where it goes back to (#2293)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedWorkout.mockResolvedValue(workout('Front Squat'));
    mockedMetadata.mockResolvedValue([]);
  });

  it('goes back to the workout, on the lift, when its Change link opened it', async () => {
    const html = await renderEdit('Front Squat', { from: 'workout' });
    expect(html).toMatch(/<a[^>]* href="\/macrocycle\/1\/workout\/1\?lift=Front%20Squat"[^>]*>← Back to workout<\/a>/);
    expect(html).toContain('returns:/macrocycle/1/workout/1?lift=Front%20Squat');
    expect(html).not.toContain('Back to Manage Lifts');
  });

  it.each([
    { from: undefined },
    { from: 'Workout' },
    { from: 'https://example.com/' },
    { from: '/settings' },
    { from: ['workout', 'workout'] },
  ])('goes back to Manage Lifts for from=$from', async ({ from }) => {
    const html = await renderEdit('Front Squat', from === undefined ? {} : { from });
    expect(html).toMatch(/<a[^>]* href="\/macrocycle\/1\/workout\/1\/detail\/manage-lifts"[^>]*>← Back to Manage Lifts<\/a>/);
    expect(html).toContain('returns:manage-lifts');
    expect(html).not.toContain('example.com');
  });

  it('still goes back to the workout after a moved macrocycle’s redirect', async () => {
    mockedWorkout.mockResolvedValue({ ...workout('Front Squat'), macrocycleNum: 2 });
    await expect(renderEdit('Front Squat', { from: 'workout' })).rejects.toThrow(
      'REDIRECT:/macrocycle/2/workout/1/detail/manage-lifts/edit/Front%20Squat?from=workout',
    );
  });
});
