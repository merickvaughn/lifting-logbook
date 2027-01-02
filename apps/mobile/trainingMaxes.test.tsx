import type {
  MissingTrainingMaxResponse,
  TrainingMaxHistoryEntryResponse,
  TrainingMaxImportBatchSummary,
  TrainingMaxResponse,
} from '@lifting-logbook/types';
import { programDisplayName } from '@lifting-logbook/view-models';
import { localDateTime } from '@lifting-logbook/view-models/trainingMaxes';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, type AlertButton, Linking, ScrollView, View } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import TrainingMaxesScreen from './app/(authed)/settings/training-maxes';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// A time only the view-model could give, so a test can tell the card shows the label's local time
// and not one it formats itself: a UTC runner prints the same text for both (#3302 review).
let mockWhen: string | null = null;
jest.mock('@lifting-logbook/view-models/trainingMaxes', () => {
  const actual = jest.requireActual('@lifting-logbook/view-models/trainingMaxes');
  return {
    ...actual,
    trainingMaxImportLabel: (...args: Parameters<typeof actual.trainingMaxImportLabel>) => {
      const label = actual.trainingMaxImportLabel(...args);
      return mockWhen === null ? label : { ...label, when: mockWhen, undoLabel: `${label.undoLabelUntimed}, ${mockWhen}` };
    },
  };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const max = (lift: string, weight: number, unit: 'lbs' | 'kg' = 'lbs'): TrainingMaxResponse =>
  ({ lift, weight, unit, dateUpdated: '2026-12-01' }) as TrainingMaxResponse;
const historyEntry = (id: string, lift: string, date: string, extra: Partial<TrainingMaxHistoryEntryResponse> = {}) =>
  ({ id, lift, date, weight: 200, unit: 'lbs', source: 'program', isPR: false, goalMet: false, ...extra }) as TrainingMaxHistoryEntryResponse;

let maxes: TrainingMaxResponse[];
let history: TrainingMaxHistoryEntryResponse[];
let imports: TrainingMaxImportBatchSummary[];
let missing: MissingTrainingMaxResponse[];
let failWrites: boolean;
let importsFail: boolean;
let customPrograms: { id: string; name: string }[] | null;
let activeProgram: string;
const B1_AT = '2026-12-20T14:05:00.000Z';
/** The program the fixtures use, by its catalog name. */
const PROGRAM_NAME = programDisplayName('5-3-1', []);
const UNDO_B1 = `Undo the import of Back Squat and Bench Press into ${PROGRAM_NAME}, ${localDateTime(B1_AT)}`;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The writes sent, as method, path and body. */
const writes = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET')
    .map(([url, init]) => ({
      method: init?.method,
      path: String(url).replace(/^.*\/v1/, ''),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }));

const reads = (suffix: string) =>
  jest.mocked(global.fetch).mock.calls.filter(([url, init]) => (init?.method ?? 'GET') === 'GET' && String(url).endsWith(suffix)).length;

beforeEach(() => {
  resetClerk();
  maxes = [max('back-squat', 315), max('Bench Press', 100, 'kg')];
  history = [
    historyEntry('h1', 'back-squat', '2026-12-01', { isPR: true }),
    historyEntry('h2', 'Bench Press', '2026-11-15', { source: 'test', goalMet: true }),
    historyEntry('h3', 'back-squat', '2026-11-01'),
  ];
  imports = [{ id: 'b1', program: '5-3-1', createdAt: B1_AT, lifts: ['back-squat', 'Bench Press'] }];
  customPrograms = [];
  activeProgram = '5-3-1';
  missing = [
    { lift: 'Front Squat', name: 'Front Squat', liftId: 'front-squat', dismissed: false, setCount: 3, lastLoggedDate: '2026-12-10', estimate: { weight: 225, unit: 'lbs', from: { weight: 200, reps: 5, date: '2026-12-10' } } },
    { lift: 'Good Morning', name: 'Good Morning', liftId: 'good-morning', dismissed: true, estimate: null },
  ] as MissingTrainingMaxResponse[];
  failWrites = false;
  importsFail = false;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method !== 'GET' && failWrites) return json({ code: 'internal-error', message: 'x' }, 500);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram, unit: 'lbs', defaultWeightIncrement: 5 });
    if (url.endsWith('/programs/custom') && method === 'GET') {
      return customPrograms === null ? json({ code: 'internal-error', message: 'x' }, 500) : json(customPrograms);
    }
    if (url.endsWith('/training-maxes') && method === 'PATCH') {
      const body = JSON.parse(String(init?.body)) as { maxes: TrainingMaxResponse[] };
      const saved = body.maxes.map((m) => ({ ...m, dateUpdated: '2026-12-27' }));
      maxes = maxes.map((m) => saved.find((s) => s.lift === m.lift) ?? m);
      for (const s of saved) if (!maxes.some((m) => m.lift === s.lift)) maxes = [...maxes, s];
      return json(saved);
    }
    if (url.endsWith('/training-maxes')) return json(maxes);
    if (url.endsWith('/training-maxes/history')) return json({ entries: history });
    const entryId = /\/training-maxes\/history\/([^/?]+)$/.exec(url)?.[1];
    if (entryId && method === 'PATCH') {
      const updated = { ...history.find((e) => e.id === entryId), ...JSON.parse(String(init?.body)) };
      history = history.map((e) => (e.id === entryId ? updated : e));
      return json(updated);
    }
    if (url.endsWith('/spec')) return json([{ week: 1, lift: 'back-squat', increment: 10 }]);
    if (url.includes('/import/batches?destination=training-maxes')) {
      return importsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json(imports);
    }
    if (/\/import\/batches\/b1\/undo/.test(url) || (url.includes('/import/') && method === 'POST')) {
      imports = [];
      maxes = maxes.map((m) => (m.lift === 'back-squat' ? { ...m, weight: 300 } : m));
      return json({ restored: 1, removed: 0, skipped: 0, flagged: [] });
    }
    if (url.includes('/lifts/custom')) return json([]);
    if (url.endsWith('/training-maxes/missing')) return json(missing);
    if (/\/missing\/[^/]+\/dismissal$/.test(url)) return new Response(null, { status: 204 });
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  route();
  await screen.findByTestId('maxes-card');
}

/** Presses the confirm dialog's button called `text`. */
function confirm(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] as AlertButton[];
  act(() => buttons.find((b) => b.text === text)?.onPress?.());
}

// spec: requirement-291
describe('Settings → Training Maxes (#3163)', () => {
  it('shows each part in the web’s order under a "Training Maxes" header', async () => {
    await show();
    const headings = screen.getAllByRole('header').map((h) => h.props.children as string);
    expect(headings).toEqual([
      'Lifts without a training max',
      'Training Maxes',
      'Imported training maxes',
      'Training Max History',
      'Rep max calculator',
    ]);
    const titles = screen.root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) =>
        String(n.type) === 'RNSScreenStackHeaderConfig' && n.props.title === 'Training Maxes',
    );
    expect(titles.length).toBeGreaterThan(0);
  });

  it('names a max stored by catalog id, and saves only filled rows in their stored unit', async () => {
    await show();
    const card = within(screen.getByTestId('maxes-card'));
    fireEvent.changeText(card.getByLabelText('Back Squat (lbs)'), '320.5');
    fireEvent.press(card.getByRole('button', { name: 'Save' }));
    expect(await card.findByText('Training maxes saved.')).toBeTruthy();
    expect(writes()).toEqual([
      {
        method: 'PATCH',
        path: '/programs/5-3-1/training-maxes',
        body: { maxes: [{ lift: 'back-squat', weight: 320.5, unit: 'lbs' }, { lift: 'Bench Press', weight: 100, unit: 'kg' }] },
      },
    ]);
    // The kg max carries a hint in the lifter's unit.
    expect(card.getByText(/≈ 22\d(\.\d+)? lbs/)).toBeTruthy();
  });

  it('refuses a non-positive max and saves nothing', async () => {
    await show();
    const card = within(screen.getByTestId('maxes-card'));
    fireEvent.changeText(card.getByLabelText('Back Squat (lbs)'), '0');
    fireEvent.press(card.getByRole('button', { name: 'Save' }));
    expect(await card.findByText('Enter a positive number')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('refuses a cleared stored max rather than saying it saved (usability run 2)', async () => {
    await show();
    const card = within(screen.getByTestId('maxes-card'));
    fireEvent.changeText(card.getByLabelText('Back Squat (lbs)'), '');
    fireEvent.press(card.getByRole('button', { name: 'Save' }));
    expect(await card.findByText('Enter a positive number')).toBeTruthy();
    expect(card.queryByText('Training maxes saved.')).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('says a failed save failed', async () => {
    await show();
    failWrites = true;
    const card = within(screen.getByTestId('maxes-card'));
    fireEvent.press(card.getByRole('button', { name: 'Save' }));
    expect(await card.findByText('Save failed. Please try again.')).toBeTruthy();
  });

  it('sets up a missing max, then the table shows it', async () => {
    await show();
    const card = within(screen.getByTestId('missing-maxes-card'));
    // The year shows once the fixture's 2026 date is no longer in the current year (#3487).
    expect(card.getByText(/^3 sets, last on 10 Dec( 2026)?$/)).toBeTruthy();
    const settingsReads = reads('/users/me/settings');
    fireEvent.press(card.getByRole('button', { name: 'Set up Front Squat' }));
    expect(await card.findByText('Training max set up for Front Squat.')).toBeTruthy();
    expect(writes()[0]).toEqual({
      method: 'PATCH',
      path: '/programs/5-3-1/training-maxes',
      body: { maxes: [{ lift: 'Front Squat', weight: 225, unit: 'lbs' }] },
    });
    expect(await within(screen.getByTestId('maxes-card')).findByLabelText('Front Squat (lbs)')).toBeTruthy();
    // Only the maxes are read again, not the whole page.
    expect(reads('/users/me/settings')).toBe(settingsReads);
    expect(reads('/training-maxes/history')).toBe(1);
    expect(reads('/training-maxes')).toBe(2);
  });

  it('hides a lift from prompts, and asks again about a hidden one', async () => {
    await show();
    const card = within(screen.getByTestId('missing-maxes-card'));
    fireEvent.press(card.getByRole('button', { name: "Don't ask again about Front Squat" }));
    expect(await card.findByText('Front Squat hidden from prompts.')).toBeTruthy();
    fireEvent.press(card.getByRole('button', { name: 'Hidden from prompts (2)' }));
    fireEvent.press(card.getByRole('button', { name: 'Ask again about Good Morning' }));
    expect(await card.findByText('Good Morning will be asked about again.')).toBeTruthy();
    expect(writes().map((w) => `${w.method} ${w.path}`)).toEqual([
      'PUT /programs/5-3-1/training-maxes/missing/front-squat/dismissal',
      'DELETE /programs/5-3-1/training-maxes/missing/good-morning/dismissal',
    ]);
  });

  it('asks before undoing an import, then shows the outcome and the restored maxes', async () => {
    await show();
    const card = within(screen.getByTestId('max-imports-card'));
    fireEvent.press(card.getByRole('button', { name: UNDO_B1 }));
    expect(writes()).toEqual([]);
    confirm('Undo import');
    expect(await screen.findByText('Undo complete: 1 restored.')).toBeTruthy();
    await waitFor(() => expect(within(screen.getByTestId('maxes-card')).getByDisplayValue('300')).toBeTruthy());
  });

  // spec: requirement-365
  it('names each import by its program and lifts, with an evening import at its local time and no UTC (#3302, #3461)', async () => {
    // 01:27 UTC on 30 December is the evening of 29 December west of UTC. localDateTime's own
    // child-process test pins the zones (packages/view-models/src/localDateTime.timezone.test.ts);
    // this checks the card shows that local time, not the UTC one it used to.
    const evening = '2026-12-30T01:27:00.000Z';
    imports = [
      { id: 'b1', program: '5-3-1', createdAt: evening, lifts: ['back-squat', 'Bench Press', 'Deadlift', 'Overhead Press'] },
    ];
    await show();
    const card = within(screen.getByTestId('max-imports-card'));
    expect(card.getByText(`Back Squat, Bench Press, Deadlift and 1 more into ${PROGRAM_NAME}`)).toBeTruthy();
    expect(card.getByText(localDateTime(evening))).toBeTruthy();
    expect(card.queryByText(/UTC|^Import of/)).toBeNull();
    fireEvent.press(card.getByRole('button', { name: /^Undo the import of Back Squat/ }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[1]).toBe(
      `Back Squat, Bench Press, Deadlift and 1 more into ${PROGRAM_NAME}, imported ${localDateTime(evening)}. A max edited since the import is left as it is.`,
    );
  });

  // spec: requirement-365
  it("shows the label's local time, not a time of its own, on the card, its Undo and the question (#3302)", async () => {
    mockWhen = 'the lifter’s local time';
    try {
      imports = [{ id: 'b1', program: '5-3-1', createdAt: '2026-12-30T01:27:00.000Z', lifts: ['Deadlift'] }];
      await show();
      const card = within(screen.getByTestId('max-imports-card'));
      expect(card.getByText('the lifter’s local time')).toBeTruthy();
      fireEvent.press(card.getByRole('button', { name: `Undo the import of Deadlift into ${PROGRAM_NAME}, the lifter’s local time` }));
      expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[1]).toBe(
        `Deadlift into ${PROGRAM_NAME}, imported the lifter’s local time. A max edited since the import is left as it is.`,
      );
    } finally {
      mockWhen = null;
    }
  });

  it('names a custom program by the lifter’s name (#3302)', async () => {
    const CUSTOM_ID = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
    activeProgram = CUSTOM_ID;
    imports = [{ id: 'b1', program: CUSTOM_ID, createdAt: B1_AT, lifts: ['Bench Press'] }];
    customPrograms = [{ id: CUSTOM_ID, name: 'Winter Strength' }];
    await show();
    expect(within(screen.getByTestId('max-imports-card')).getByText('Bench Press into Winter Strength')).toBeTruthy();
  });

  it('says Custom program when the custom programs can’t be read (#3302)', async () => {
    const CUSTOM_ID = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
    activeProgram = CUSTOM_ID;
    imports = [{ id: 'b1', program: CUSTOM_ID, createdAt: B1_AT, lifts: ['Bench Press'] }];
    customPrograms = null;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await show();
    expect(within(screen.getByTestId('max-imports-card')).getByText('Bench Press into Custom program')).toBeTruthy();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[training-maxes\] custom programs fetch failed/), expect.anything());
  });

  it('goes from the top of the screen to the imports, which sit below every max (#3302)', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const measured: (string | undefined)[] = [];
    // Its place in the scrolled content, wherever it is nested.
    jest.spyOn(View.prototype, 'measureLayout').mockImplementation(function (this: { props: { testID?: string } }, _relative, onSuccess) {
      measured.push(this.props.testID);
      onSuccess(0, 1240, 360, 200);
    });
    await show();
    // Jest's ScrollView doesn't render the content view the real one hands its `innerViewRef`.
    within(screen.getByTestId('training-maxes-screen')).UNSAFE_getByType(ScrollView).props.innerViewRef.current = {};
    fireEvent.press(screen.getByRole('button', { name: 'Undo your training-max import' }));
    expect(measured).toContain('max-imports-anchor');
    // 1240 - 16: the card's heading 16 dp below the top edge.
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 1224, animated: true });
  });

  it('has no button to the imports when there is none', async () => {
    imports = [];
    await show();
    expect(screen.queryByRole('button', { name: /training-max import/ })).toBeNull();
  });

  it('says Undo isn’t available when the imports can’t be read', async () => {
    importsFail = true;
    await show();
    expect(within(screen.getByTestId('max-imports-card')).getByText(/isn’t available right now/)).toBeTruthy();
  });

  it('filters the history, groups it by month, and marks an entry', async () => {
    await show();
    const card = within(screen.getByTestId('max-history-card'));
    const shown = () => card.queryAllByTestId(/^history-/).map((n) => n.props.testID as string);
    expect(shown()).toEqual(['history-h1', 'history-h2', 'history-h3']);
    fireEvent.press(card.getByRole('button', { name: 'PRs' }));
    expect(shown()).toEqual(['history-h1']);
    fireEvent.press(card.getByRole('button', { name: 'All' }));
    fireEvent.press(card.getByRole('button', { name: 'Filter by lift: All lifts' }));
    fireEvent.press(card.getByRole('button', { name: 'Bench Press' }));
    expect(shown()).toEqual(['history-h2']);
    fireEvent.press(card.getByRole('button', { name: 'Filter by lift: Bench Press' }));
    fireEvent.press(card.getByRole('button', { name: 'All lifts' }));
    fireEvent.press(card.getByRole('tab', { name: 'Timeline' }));
    expect(card.getByRole('header', { name: '2026-12' })).toBeTruthy();
    fireEvent.press(card.getByRole('button', { name: 'Mark as PR for Back Squat on 2026-11-01' }));
    expect(await card.findByRole('button', { name: 'Remove PR flag from Back Squat on 2026-11-01' })).toBeTruthy();
    expect(writes()).toEqual([{ method: 'PATCH', path: '/programs/5-3-1/training-maxes/history/h3', body: { isPR: true } }]);
  });

  it('says which entry a failed mark was for', async () => {
    await show();
    failWrites = true;
    const card = within(screen.getByTestId('max-history-card'));
    fireEvent.press(card.getByRole('button', { name: 'Mark goal met for Back Squat on 2026-12-01' }));
    expect(await card.findByText("Couldn't mark goal met for Back Squat on 2026-12-01. Try again.")).toBeTruthy();
  });

  it('estimates rep maxes from one set and saves nothing', async () => {
    await show();
    const card = within(screen.getByTestId('rep-max-card'));
    fireEvent.changeText(card.getByLabelText('Weight (lbs)'), '225');
    fireEvent.changeText(card.getByLabelText('Reps'), '5');
    expect(card.getByText(/Estimated one-rep max/)).toBeTruthy();
    expect(card.getByLabelText(/^1 rep: /)).toBeTruthy();
    fireEvent.changeText(card.getByLabelText('Reps'), '2.5');
    expect(card.getByText('Enter a whole number of reps.')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('shows an error with Retry when the maxes can’t be read, and Retry loads them', async () => {
    let historyFails = true;
    failReads((url) => historyFails && url.endsWith('/training-maxes/history'));
    route();
    expect(await screen.findByText('Couldn’t load your training maxes. Check your connection and try again.')).toBeTruthy();
    expect(reads('/training-maxes')).toBe(1);
    historyFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('maxes-card')).toBeTruthy();
  });

  it('reads a comma decimal as a point in every weight field', async () => {
    await show();
    const card = within(screen.getByTestId('maxes-card'));
    fireEvent.changeText(card.getByLabelText('Back Squat (lbs)'), '142,5');
    fireEvent.press(card.getByRole('button', { name: 'Save' }));
    expect(await card.findByText('Training maxes saved.')).toBeTruthy();
    expect(writes()[0].body.maxes[0]).toEqual({ lift: 'back-squat', weight: 142.5, unit: 'lbs' });
    const missingCard = within(screen.getByTestId('missing-maxes-card'));
    fireEvent.changeText(missingCard.getByLabelText('Front Squat training max (lbs)'), '102,5');
    expect(missingCard.getByDisplayValue('102.5')).toBeTruthy();
    const repMax = within(screen.getByTestId('rep-max-card'));
    fireEvent.changeText(repMax.getByLabelText('Weight (lbs)'), '102,5');
    fireEvent.changeText(repMax.getByLabelText('Reps'), '3');
    expect(repMax.getByText(/Estimated one-rep max/)).toBeTruthy();
  });

  it('after an undo whose re-read fails, says so and keeps Save off until a read succeeds (#1405)', async () => {
    await show();
    let readsFail = false;
    failReads((url) => readsFail && url.endsWith('/users/me/settings'));
    readsFail = true;
    fireEvent.press(within(screen.getByTestId('max-imports-card')).getByRole('button', { name: UNDO_B1 }));
    confirm('Undo import');
    expect(await screen.findByText(/Couldn’t refresh your training maxes/)).toBeTruthy();
    const save = within(screen.getByTestId('maxes-card')).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    readsFail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(screen.getByTestId('maxes-card')).getByDisplayValue('300')).toBeTruthy());
    expect(within(screen.getByTestId('maxes-card')).getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.queryByText(/Couldn’t refresh your training maxes/)).toBeNull();
  });

  it('labels a custom lift by its id when the custom lifts can’t be read', async () => {
    maxes = [...maxes, max('cl-42', 135)];
    failReads((url) => url.includes('/lifts/custom'));
    await show();
    expect(within(screen.getByTestId('maxes-card')).getByLabelText('cl-42 (lbs)')).toBeTruthy();
  });

  it('a Set up during the read after an undo still shows the restored maxes (#1405)', async () => {
    await show();
    // Hold the settings read that starts the post-undo refresh until Set up has been pressed.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding = false;
    const ok = global.fetch;
    global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
      if (holding && String(input).endsWith('/users/me/settings')) await held;
      return ok(input as RequestInfo, init);
    }) as typeof fetch;
    holding = true;
    fireEvent.press(within(screen.getByTestId('max-imports-card')).getByRole('button', { name: UNDO_B1 }));
    confirm('Undo import');
    expect(await screen.findByText('Undo complete: 1 restored.')).toBeTruthy();
    fireEvent.press(within(screen.getByTestId('missing-maxes-card')).getByRole('button', { name: 'Set up Front Squat' }));
    expect(await screen.findByText('Training max set up for Front Squat.')).toBeTruthy();
    holding = false;
    act(() => release());
    // The undo restarts the table (a new card), so look it up again.
    await waitFor(() => expect(within(screen.getByTestId('maxes-card')).getByDisplayValue('300')).toBeTruthy());
    expect(within(screen.getByTestId('maxes-card')).getByLabelText('Front Squat (lbs)')).toBeTruthy();
    expect(within(screen.getByTestId('max-imports-card')).queryByRole('button', { name: /^Undo the import/ })).toBeNull();
  });

  it('with no maxes yet, says how they get set and opens the web page that sets them', async () => {
    maxes = [];
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await show();
    const card = within(screen.getByTestId('maxes-card'));
    expect(card.getByText('No training maxes yet for this program.')).toBeTruthy();
    expect(card.getByText(/set when you start a macrocycle/)).toBeTruthy();
    fireEvent.press(card.getByRole('link', { name: /Start a macrocycle on the web/ }));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/macrocycle$/));
  });

  it('leaves out the lifts without a max when they can’t be read, and shows the rest', async () => {
    failReads((url) => url.endsWith('/training-maxes/missing'));
    await show();
    expect(screen.queryByTestId('missing-maxes-card')).toBeNull();
    expect(screen.getByTestId('max-history-card')).toBeTruthy();
  });
});

/** Renders the screen without waiting for it to load. */
function route() {
  renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': HomeScreen,
      '(authed)/settings/training-maxes': TrainingMaxesScreen,
    },
    { initialUrl: '/settings/training-maxes' },
  );
}

/** Makes the GET reads that `fails` picks answer 500; the rest answer as before. */
function failReads(fails: (url: string) => boolean) {
  const ok = global.fetch;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) =>
    (init?.method ?? 'GET') === 'GET' && fails(String(input))
      ? json({ code: 'internal-error', message: 'x' }, 500)
      : ok(input as RequestInfo, init),
  ) as typeof fetch;
}
