import type {
  FocusBlockResponse,
  FocusPoolEntry,
  LiftMetadataResponse,
  LiftingProgramSpecResponse,
  PhaseStretchResponse,
} from '@lifting-logbook/types';
import { FOCUS_BLOCK_STALE_CODE } from '@lifting-logbook/types/values';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import { focusBlock, focusPlan, planGroup, planItem } from '../../packages/view-models/src/focusPlanFixture.test-support';
import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import FocusScreen from './app/(authed)/programs/focus';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
// A fixed today, so which blocks are running, ending or queued doesn't depend on the day it runs.
jest.mock('@lifting-logbook/core', () => ({ ...jest.requireActual('@lifting-logbook/core'), localToday: () => '2026-11-20' }));
// Let it end is kept in a file on the phone.
jest.mock('expo-file-system', () => {
  const mockFiles = new Map<string, string>();
  /** Holds every read until released, to tap before the file is read. */
  const mockReads = { held: Promise.resolve() };
  class MockFile {
    name: string;
    constructor(_dir: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    async text() {
      await mockReads.held;
      return mockFiles.get(this.name) ?? '';
    }
    write(value: string) {
      mockFiles.set(this.name, value);
    }
    create() {
      mockFiles.set(this.name, '');
    }
  }
  return { File: MockFile, Paths: { document: 'document' }, files: mockFiles, reads: mockReads };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { files, reads: fileReads } = require('expo-file-system') as { files: Map<string, string>; reads: { held: Promise<void> } };
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/more': MoreScreen,
  '(authed)/programs/focus': FocusScreen,
};

const SHOULDERS = focusBlock({ id: 'b-shoulders', series: 'b-shoulders', area: 'Shoulders', priority: 1 });
// A month ending in ten days, so Focus work asks what follows it.
const BICEPS = focusBlock({
  id: 'b-biceps',
  series: 'b-biceps',
  area: 'Biceps',
  period: 'monthly',
  start: '2026-11-01',
  priority: 2,
  rangeStart: '2026-11-01',
  rangeEnd: '2026-11-30',
});
// A strength phase starting in five days, with no block yet.
const STRENGTH: PhaseStretchResponse = {
  id: 'phase-strength',
  setting: 'training',
  phase: 'strength',
  startDate: '2026-11-25',
  endDate: null,
  createdAt: '2026-01-01T00:00:00.000Z',
} as PhaseStretchResponse;

let stored: FocusBlockResponse[];
let guide: { sets: number; minutes: number };
let stretches: PhaseStretchResponse[];
/** What the next write to a matching path answers instead of saving. */
let failNext: { path: RegExp; status: number; code: string } | null;
let equipmentFails: boolean;
/** The program's rows: none by default, so a sit-out rule has no lift to name. */
let spec: LiftingProgramSpecResponse[];
/** The lifter's muscles for the lifts they changed; null answers the read with a 404. */
let metadata: Pick<LiftMetadataResponse, 'lift' | 'muscleGroups'>[] | null;
/** The active program; another's reads are answered as 5-3-1's. */
let activeProgram: string;
/** The current macrocycle; null answers with none (a 204). */
let dashboard: Record<string, unknown> | null;
/** The focus plans read, as workout number and the day whose blocks each planned (#3446). */
let planReads: { workoutNum: number; blocksOn: string | null }[];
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
      path: String(url).replace(/^.*\/v1/, '').replace(/\?.*$/, ''),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }));

beforeEach(() => {
  resetClerk();
  files.clear();
  stored = [SHOULDERS, BICEPS];
  guide = { sets: 9, minutes: 20 };
  stretches = [STRENGTH];
  failNext = null;
  equipmentFails = false;
  spec = [];
  metadata = null;
  dashboard = null;
  planReads = [];
  activeProgram = '5-3-1';
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const path = url
      .replace(/^.*\/v1/, '')
      .replace(/\?.*$/, '')
      .replace(`/programs/${activeProgram}/`, '/programs/5-3-1/');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (method !== 'GET' && failNext?.path.test(path)) {
      const { status, code } = failNext;
      failNext = null;
      return json({ code, message: 'refused' }, status);
    }
    if (path === '/users/me/settings') return json({ activeProgram, unit: 'lbs', phaseSuggestionDays: 14 });
    // No macrocycle yet: the screen still sets focus work up, and says there's no week to show.
    if (path === '/programs/5-3-1/macrocycles/current') return dashboard ? json(dashboard) : new Response(null, { status: 204 });
    const planned = /^\/programs\/5-3-1\/workouts\/(\d+)\/focus$/.exec(path);
    if (planned && method === 'GET') {
      // As the API plans it: the blocks running on `blocksOn`, or today's without it.
      const blocksOn = new URL(url).searchParams.get('blocksOn');
      const workoutNum = Number(planned[1]);
      planReads.push({ workoutNum, blocksOn });
      const day = blocksOn ?? '2026-11-20';
      const groups = stored
        .filter((block) => block.rangeStart <= day && day <= block.rangeEnd)
        .map((block) =>
          block.area === 'Shoulders' ?
            // Overhead Press is planned, so Reduce takes a set off each shoulders lift.
            planGroup({
              block,
              items: [planItem('Arnold Press', 2, { reducedFrom: 3 }), planItem('Face Pull', 2, { reducedFrom: 3 })],
              overlap: { lifts: ['Overhead Press'], mode: 'reduce' },
            })
          : planGroup({ block, items: [planItem(block.pool[0]?.lift ?? 'Plank')] }),
        );
      const sets = groups.flatMap((group) => group.items).reduce((total, item) => total + item.sets, 0);
      return json(focusPlan({ workoutNum, today: '2026-11-20', groups, sets, seconds: sets * 120 }));
    }
    if (path === '/programs/5-3-1/spec') return json(spec);
    // The lifter's muscles: none by default, which 404s, so the catalog's are used.
    if (path === '/lifts/metadata' && metadata) return json(metadata);
    if (path === '/lifts/custom') return json([]);
    if (path === '/equipment') return equipmentFails ? json({ code: 'internal-error', message: 'x' }, 500) : json({ equipment: null });
    if (path === '/phases') return json(stretches);
    if (path.startsWith('/phases/') && method === 'PATCH') {
      const saved = { ...stretches.find((s) => `/phases/${s.id}` === path), ...body } as PhaseStretchResponse;
      stretches = stretches.map((s) => (s.id === saved.id ? saved : s));
      return json(saved);
    }
    if (path === '/focus/settings') {
      if (method === 'PUT') guide = { ...guide, ...body };
      return json(guide);
    }
    if (path === '/focus/blocks' && method === 'GET') return json(stored);
    if (path === '/focus/blocks' && method === 'POST') {
      const id = `b-new-${stored.length}`;
      const created = { ...focusBlock(), ...body, id, series: body.series ?? id, priority: stored.length + 1, version: 1 };
      stored = [...stored, created];
      return json(created, 201);
    }
    if (path === '/focus/blocks/order' && method === 'PUT') {
      stored = stored.map((block) => ({ ...block, priority: (body.ids as string[]).indexOf(block.id) + 1 }));
      return json(stored);
    }
    const id = /^\/focus\/blocks\/([^/]+)$/.exec(path)?.[1];
    if (id && method === 'DELETE') {
      stored = stored.filter((block) => block.id !== id);
      return new Response(null, { status: 204 });
    }
    if (id && method === 'PATCH') {
      const saved = { ...stored.find((block) => block.id === id), ...body, version: (body.version ?? 1) + 1 } as FocusBlockResponse;
      stored = stored.map((block) => (block.id === id ? saved : block));
      return json(saved);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function open(url = '/programs/focus') {
  renderRouter(ROUTES, { initialUrl: url });
  return within(await screen.findByTestId('focus-block-b-shoulders'));
}

/** What the screen last said in its status line. */
const status = () => within(screen.getByTestId('focus-status'));

// spec: requirement-329
describe('Focus work on the phone (#3377)', () => {
  it('lists the running blocks by priority, the daily guide, and no week without a program', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Active focus blocks · by priority' })).toBeTruthy();
    expect(screen.getByLabelText('Priority 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Shoulders, Quarterly, / })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Biceps, Monthly, / })).toBeTruthy();
    expect(await screen.findByLabelText('Extra sets per day: 9')).toBeTruthy();
    expect(screen.getByLabelText('Focus time per day: 20 min')).toBeTruthy();
    expect(screen.getByText('Start a program to see focus work by workout.')).toBeTruthy();
    // Nothing here opens the browser, and loading writes nothing.
    expect(Linking.openURL).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it('still loads when the equipment read fails, picking lifts from every lift', async () => {
    equipmentFails = true;
    await open();
    fireEvent.press(screen.getByRole('button', { name: '+ Add focus block' }));
    expect(await status().findByText(/^Added the .* focus block\.$/)).toBeTruthy();
  });

  it('says so when the program can’t be read, and tries again', async () => {
    const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
    let down = true;
    jest
      .mocked(global.fetch)
      .mockImplementation((input, init) =>
        down && String(input).endsWith('/users/me/settings') ? json({ code: 'internal-error', message: 'x' }, 500) : answer(input, init),
      );
    renderRouter(ROUTES, { initialUrl: '/programs/focus' });
    expect(await screen.findByText(/^Couldn’t load your program for focus work/)).toBeTruthy();
    down = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('focus-block-b-shoulders')).toBeTruthy();
  });

  it('adds a block for the first area without one, opened, under one idempotency key', async () => {
    await open();
    fireEvent.press(screen.getByRole('button', { name: '+ Add focus block' }));
    await waitFor(() => expect(writes().filter((w) => w.method === 'POST')).toHaveLength(1));
    const [create] = writes().filter((w) => w.method === 'POST');
    expect(create?.body).toMatchObject({ period: 'monthly', align: 'calendar', start: '2026-11-01' });
    const area = create?.body.area as string;
    expect(['Shoulders', 'Biceps']).not.toContain(area);
    expect(await status().findByText(`Added the ${area} focus block.`)).toBeTruthy();
    expect(screen.getByRole('button', { name: new RegExp(`^Done with ${area} `) })).toBeTruthy();
    const [, init] = jest.mocked(global.fetch).mock.calls.find(([, i]) => i?.method === 'POST') ?? [];
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBeTruthy();
  });

  it('moves a block down a priority', async () => {
    const shoulders = await open();
    const raise = shoulders.getByRole('button', { name: 'Raise priority of Shoulders' });
    expect(raise.props.accessibilityState).toMatchObject({ disabled: true });
    // The top block's raise button is filled grey, so it doesn't look like the live lower button.
    expect(raise).not.toHaveStyle({ backgroundColor: 'transparent' });
    expect(shoulders.getByRole('button', { name: 'Lower priority of Shoulders' })).toHaveStyle({ backgroundColor: 'transparent' });
    fireEvent.press(shoulders.getByRole('button', { name: 'Lower priority of Shoulders' }));
    expect(await status().findByText('Moved Shoulders to priority 2.')).toBeTruthy();
    expect(writes()).toContainEqual({ method: 'PUT', path: '/focus/blocks/order', body: { ids: ['b-biceps', 'b-shoulders'] } });
  });

  it('removes a block only once confirmed', async () => {
    const shoulders = await open();
    fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
    fireEvent.press(shoulders.getByRole('button', { name: /^Remove this focus block: Shoulders / }));
    fireEvent.press(shoulders.getByRole('button', { name: /^Keep Shoulders / }));
    expect(writes()).toEqual([]);
    fireEvent.press(shoulders.getByRole('button', { name: /^Remove this focus block: Shoulders / }));
    fireEvent.press(shoulders.getByRole('button', { name: /^Confirm remove: Shoulders / }));
    expect(await status().findByText('Removed the Shoulders focus block.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/focus/blocks/b-shoulders', body: undefined }]);
    expect(screen.queryByTestId('focus-block-b-shoulders')).toBeNull();
  });

  it('saves a setting as it changes, with the version it read', async () => {
    const shoulders = await open();
    fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
    expect(shoulders.getByRole('button', { name: /^Shoulders, / }).props.accessibilityState).toEqual({ expanded: true });
    fireEvent.press(shoulders.getByRole('button', { name: 'Increase Rest time' }));
    expect(await status().findByText('Saved the Shoulders focus block.')).toBeTruthy();
    const [patch] = writes().filter((w) => w.method === 'PATCH');
    expect(patch).toMatchObject({ path: '/focus/blocks/b-shoulders', body: { timer: { rest: SHOULDERS.timer.rest + 15 }, version: 1 } });
  });

  it('shows what was saved when a change is refused as stale', async () => {
    const shoulders = await open();
    fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
    const rest = () => shoulders.getByLabelText(/^Rest time: /).props.accessibilityLabel as string;
    const before = rest();
    failNext = { path: /^\/focus\/blocks\/b-shoulders$/, status: 409, code: FOCUS_BLOCK_STALE_CODE };
    fireEvent.press(shoulders.getByRole('button', { name: 'Increase Rest time' }));
    expect(rest()).not.toBe(before);
    expect(await screen.findByText(/^A focus block changed after this screen loaded it/)).toBeTruthy();
    // The re-read put back the stored timer.
    expect(rest()).toBe(before);
    fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/^A focus block changed after this screen loaded it/)).toBeNull();
  });

  it('says a change didn’t save when the API fails', async () => {
    await open();
    failNext = { path: /^\/focus\/settings$/, status: 500, code: 'internal-error' };
    fireEvent.press(await screen.findByRole('button', { name: 'Increase Extra sets per day' }));
    expect(await screen.findByText('Your change to the daily focus guide didn’t save, so the screen now shows what was saved.')).toBeTruthy();
    expect(screen.getByLabelText('Extra sets per day: 9')).toBeTruthy();
  });

  it('saves the daily focus guide', async () => {
    await open();
    fireEvent.press(await screen.findByRole('button', { name: 'Increase Extra sets per day' }));
    expect(await status().findByText('Saved the daily focus guide.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'PUT', path: '/focus/settings', body: { sets: 10, minutes: 20 } }]);
    fireEvent.press(screen.getByRole('button', { name: 'Decrease Focus time per day' }));
    await waitFor(() => expect(guide).toEqual({ sets: 10, minutes: 15 }));
  });

  it('renews an ending block into the next month', async () => {
    await open();
    const renew = within(screen.getByTestId('renew-b-biceps'));
    fireEvent.press(renew.getByRole('button', { name: 'Renew for December' }));
    expect(await status().findByText(/^Queued a focus block: Biceps, /)).toBeTruthy();
    expect(writes().find((w) => w.method === 'POST')?.body).toMatchObject({ area: 'Biceps', series: 'b-biceps', start: '2026-12-01' });
    expect(screen.queryByTestId('renew-b-biceps')).toBeNull();
    expect(await screen.findByRole('header', { name: 'Up next' })).toBeTruthy();
  });

  it('queues another area after an ending block', async () => {
    await open();
    const renew = within(screen.getByTestId('renew-b-biceps'));
    fireEvent.press(renew.getByRole('button', { name: /^Queue / }));
    await waitFor(() => expect(writes().filter((w) => w.method === 'POST')).toHaveLength(1));
    const queued = writes().find((w) => w.method === 'POST')?.body;
    expect(queued).toMatchObject({ series: 'b-biceps', start: '2026-12-01' });
    expect(queued.area).not.toBe('Biceps');
  });

  it('lets an ending block end, and remembers that on the phone', async () => {
    await open();
    fireEvent.press(within(screen.getByTestId('renew-b-biceps')).getByRole('button', { name: 'Let it end' }));
    expect(screen.queryByTestId('renew-b-biceps')).toBeNull();
    await waitFor(() => expect(files.get('focus-work-let-it-end.json')).toContain('b-biceps'));
    expect(writes()).toEqual([]);
    screen.unmount();
    await open();
    expect(screen.queryByTestId('renew-b-biceps')).toBeNull();
  });

  it('adds the block a coming phase suggests', async () => {
    await open();
    const suggestion = within(await screen.findByTestId('phase-suggestion-phase-strength'));
    fireEvent.press(suggestion.getByRole('button', { name: 'Add Maximal strength focus block' }));
    expect(await status().findByText(/^Added the Maximal strength focus block, /)).toBeTruthy();
    expect(writes().find((w) => w.method === 'POST')?.body).toMatchObject({ area: 'Maximal strength' });
    await waitFor(() => expect(screen.queryByTestId('phase-suggestion-phase-strength') === null).toBe(true));
  });

  it('turns a phase’s suggestion down for good, and brings it back if that fails', async () => {
    await open();
    failNext = { path: /^\/phases\/phase-strength$/, status: 500, code: 'internal-error' };
    fireEvent.press(within(await screen.findByTestId('phase-suggestion-phase-strength')).getByRole('button', { name: 'Don’t suggest for this phase' }));
    expect(await screen.findByText('Couldn’t save that, so the suggestion is still here. Try again.')).toBeTruthy();
    fireEvent.press(within(screen.getByTestId('phase-suggestion-phase-strength')).getByRole('button', { name: 'Don’t suggest for this phase' }));
    expect(await status().findByText('This phase’s focus block won’t be suggested again.')).toBeTruthy();
    expect(screen.queryByTestId('phase-suggestion-phase-strength')).toBeNull();
    expect(writes().at(-1)).toEqual({
      method: 'PATCH',
      path: '/phases/phase-strength',
      body: { ifPhase: 'strength', focusSuggestionDismissed: true },
    });
  });

  it('works without the phases, which are an extra', async () => {
    const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
    jest
      .mocked(global.fetch)
      .mockImplementation((input, init) =>
        String(input).endsWith('/phases') ? json({ code: 'internal-error', message: 'x' }, 500) : answer(input, init),
      );
    await open();
    expect(screen.queryByTestId('phase-suggestion-phase-strength')).toBeNull();
    expect(screen.getByTestId('renew-b-biceps')).toBeTruthy();
  });

  it('fills in a new block for the area a Physique finding names, saved only on Save', async () => {
    await open('/programs/focus?area=Forearms');
    const form = within(screen.getByTestId('new-focus-block'));
    expect(writes()).toEqual([]);
    fireEvent.press(form.getByRole('button', { name: 'Save focus block' }));
    expect(await status().findByText(/^Saved the Forearms focus block, starting /)).toBeTruthy();
    expect(writes().find((w) => w.method === 'POST')?.body).toMatchObject({ area: 'Forearms' });
    expect(screen.queryByTestId('new-focus-block')).toBeNull();
  });

  it('ignores an area it doesn’t know, and Cancel drops the new block', async () => {
    await open('/programs/focus?area=Nonsense');
    expect(screen.queryByTestId('new-focus-block')).toBeNull();
    screen.unmount();
    await open('/programs/focus?area=Calves');
    fireEvent.press(within(screen.getByTestId('new-focus-block')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('new-focus-block')).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('opens the block it was sent to', async () => {
    await open('/programs/focus?block=b-biceps');
    const biceps = within(screen.getByTestId('focus-block-b-biceps'));
    expect(await biceps.findByRole('button', { name: /^Done with Biceps / })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Done with Shoulders / })).toBeNull();
    act(() => fireEvent.press(biceps.getByRole('button', { name: /^Done with Biceps / })));
    expect(biceps.queryByRole('button', { name: /^Done with Biceps / })).toBeNull();
  });

  // The cases below came from the #3383 review.
  it('lets a later change replace the new block’s saved message', async () => {
    await open('/programs/focus?area=Forearms');
    fireEvent.press(within(screen.getByTestId('new-focus-block')).getByRole('button', { name: 'Save focus block' }));
    expect(await status().findByText(/^Saved the Forearms focus block, starting /)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Lower priority of Shoulders' }));
    expect(await status().findByText('Moved Shoulders to priority 2.')).toBeTruthy();
    expect(status().queryByText(/^Saved the Forearms/)).toBeNull();
  });

  it('says a new block may not have saved, and lets it be saved again', async () => {
    await open('/programs/focus?area=Forearms');
    failNext = { path: /^\/focus\/blocks$/, status: 500, code: 'internal-error' };
    const form = within(screen.getByTestId('new-focus-block'));
    fireEvent.press(form.getByRole('button', { name: 'Save focus block' }));
    expect(
      await form.findByText(
        'Couldn’t confirm the Forearms focus block was saved. If it isn’t listed under Active focus blocks below, press Save focus block again.',
      ),
    ).toBeTruthy();
    // The creating buttons are released once the re-read has answered.
    expect(form.getByRole('button', { name: 'Save focus block' }).props.accessibilityState).toMatchObject({ disabled: false });
    expect(screen.getByRole('button', { name: '+ Add focus block' }).props.accessibilityState).toMatchObject({ disabled: false });
    expect(stored.map((block) => block.area)).not.toContain('Forearms');
  });

  it('shows a block whose create was stored though its answer was lost', async () => {
    await open();
    const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
    jest.mocked(global.fetch).mockImplementation(async (input, init) => {
      const stored = await answer(input, init);
      return init?.method === 'POST' ? json({ code: 'internal-error', message: 'x' }, 500) : stored;
    });
    fireEvent.press(screen.getByRole('button', { name: '+ Add focus block' }));
    expect(await screen.findByTestId('focus-block-b-new-2')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '+ Add focus block' }).props.accessibilityState).toMatchObject({ disabled: false }),
    );
  });

  it('sends each edit with the version its last save returned', async () => {
    const shoulders = await open();
    fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
    fireEvent.press(shoulders.getByRole('button', { name: 'Increase Rest time' }));
    fireEvent.press(shoulders.getByRole('button', { name: 'Increase Rest time' }));
    await waitFor(() => expect(writes().filter((w) => w.method === 'PATCH')).toHaveLength(2));
    expect(writes().map((w) => w.body.version)).toEqual([1, 2]);
    expect(screen.queryByText(/^A focus block changed/)).toBeNull();
  });

  describe('an auto-roll block’s successor', () => {
    const TRICEPS_NEXT = focusBlock({ id: 'b-triceps', series: 'b-biceps', area: 'Triceps', period: 'monthly', start: '2026-12-01', priority: 3 });
    beforeEach(() => {
      stored = [SHOULDERS, { ...BICEPS, onEnd: 'autoroll', nextArea: 'Triceps' }, TRICEPS_NEXT];
    });

    it('follows a new next area', async () => {
      await open('/programs/focus?block=b-biceps');
      expect(await screen.findByText(/auto-roll from Biceps/)).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Next area or quality: Triceps' }));
      fireEvent.press(screen.getByRole('radio', { name: 'Chest' }));
      await waitFor(() => expect(writes()).toHaveLength(2));
      expect(writes()).toEqual([
        { method: 'PATCH', path: '/focus/blocks/b-biceps', body: expect.objectContaining({ nextArea: 'Chest', version: 1 }) },
        { method: 'PATCH', path: '/focus/blocks/b-triceps', body: expect.objectContaining({ area: 'Chest' }) },
      ]);
      expect(writes()[1]?.body).not.toHaveProperty('version');
    });

    it('is removed when the block goes back to prompting', async () => {
      await open('/programs/focus?block=b-biceps');
      expect(await screen.findByText(/auto-roll from Biceps/)).toBeTruthy();
      fireEvent.press(within(screen.getByTestId('focus-block-b-biceps')).getByRole('tab', { name: 'Prompt me' }));
      await waitFor(() => expect(writes()).toHaveLength(2));
      expect(writes()).toEqual([
        { method: 'PATCH', path: '/focus/blocks/b-biceps', body: expect.objectContaining({ onEnd: 'prompt', nextArea: null }) },
        { method: 'DELETE', path: '/focus/blocks/b-triceps', body: undefined },
      ]);
      expect(screen.queryByTestId('focus-block-b-triceps')).toBeNull();
    });
  });

  // spec: requirement-329
  describe('the lift pool, edited in the app (#3376)', () => {
    /** The pools sent, in order. */
    const pools = () => writes().filter((w) => w.method === 'PATCH').map((w) => w.body.pool as FocusPoolEntry[]);
    /** The last pool sent, once `count` pools have been. */
    async function sent(count: number): Promise<FocusPoolEntry[]> {
      await waitFor(() => expect(pools()).toHaveLength(count));
      return pools()[count - 1] as FocusPoolEntry[];
    }
    /** A lift's row, opened first when it is closed to its summary (#3517). */
    const row = (lift: string) => {
      const toggle = within(screen.getByTestId(`focus-pool-${lift}`)).getByRole('button', { name: `Settings for ${lift}` });
      if (!toggle.props.accessibilityState?.expanded) fireEvent.press(toggle);
      return within(screen.getByTestId(`focus-pool-${lift}`));
    };
    const choose = (lift: string, sheet: RegExp, option: string | RegExp) => {
      fireEvent.press(row(lift).getByRole('button', { name: sheet }));
      fireEvent.press(screen.getByRole('radio', { name: option }));
    };
    async function openShoulders() {
      const shoulders = await open();
      fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
      return shoulders;
    }

    it('adds a lift, as a starting point, and removes one, with no trip to the web', async () => {
      const shoulders = await openShoulders();
      expect(shoulders.queryByRole('link', { name: 'Change lifts on the web' })).toBeNull();
      fireEvent.press(shoulders.getByRole('button', { name: 'Add a lift to the Shoulders pool: choose one' }));
      fireEvent.press(screen.getByRole('radio', { name: 'Arnold Press' }));
      expect((await sent(1)).map((entry) => entry.lift)).toEqual(['Lateral Raise', 'Face Pull', 'Arnold Press']);
      expect(row('Arnold Press').getByText(/^These are starting values/)).toBeTruthy();
      // Said under the pool too, as well as in the screen's status line (#2559).
      expect(await shoulders.findByText('Added Arnold Press to the Shoulders pool.')).toBeTruthy();
      expect(status().getByText('Added Arnold Press to the Shoulders pool.')).toBeTruthy();

      fireEvent.press(row('Face Pull').getByRole('button', { name: 'Remove Face Pull from the pool' }));
      expect((await sent(2)).map((entry) => entry.lift)).toEqual(['Lateral Raise', 'Arnold Press']);
      // Under the pool's heading, in view of the Remove just tapped, not below every lift (#3517).
      // spec: requirement-369
      expect(await within(screen.getByTestId('focus-pool-head-b-shoulders')).findByText('Removed Face Pull from the Shoulders pool.')).toBeTruthy();
    });

    // spec: requirement-369
    it('closes each lift to its name and a summary, so Add a lift is in reach (#3517)', async () => {
      const shoulders = await openShoulders();
      const lateral = within(screen.getByTestId('focus-pool-Lateral Raise'));
      const toggle = lateral.getByRole('button', { name: 'Settings for Lateral Raise' });
      expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
      expect(lateral.getByText(/^Follows selection · \d+ sets of \d+–\d+ reps at /)).toBeTruthy();
      // No lift's settings stand between the pool's heading and its Add a lift.
      expect(shoulders.queryByRole('button', { name: /^Include: / })).toBeNull();
      expect(shoulders.queryByRole('button', { name: /^Increase Sets / })).toBeNull();
      expect(shoulders.getByRole('button', { name: 'Add a lift to the Shoulders pool: choose one' })).toBeTruthy();
      fireEvent.press(toggle);
      expect(lateral.getByRole('button', { name: 'Increase Sets (Lateral Raise)' })).toBeTruthy();
      expect(within(screen.getByTestId('focus-pool-Face Pull')).queryByRole('button', { name: /^Include: / })).toBeNull();
    });

    // spec: requirement-369
    it('says its terms in plain words (#3517)', async () => {
      spec = [
        { week: 1, lift: 'Squat', order: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
        { week: 1, lift: 'Curl', order: 2, offset: 0, increment: 2.5, sets: 3, reps: 8, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
      ];
      stored = [{ ...SHOULDERS, progression: 'rpe' }, BICEPS];
      activeProgram = 'rpt';
      const shoulders = await openShoulders();
      expect(shoulders.getByText('Priority 1')).toBeTruthy();
      expect(shoulders.queryByText('P1')).toBeNull();
      expect(within(screen.getByTestId('focus-pool-Face Pull')).getByText(/\(secondary\)/)).toBeTruthy();
      expect(shoulders.getByRole('tab', { name: '% of training max' })).toBeTruthy();
      expect(shoulders.getByText(/RPE, rate of perceived exertion, out of 10/)).toBeTruthy();
      expect(shoulders.getByText(/^Prompt me: as it ends, you choose what follows\. Auto-roll: /)).toBeTruthy();
      // The program by its name, as Workout shows it, not its id.
      expect(screen.getByText('Program: Reverse Pyramid Training (Lyle/Eric Helms)')).toBeTruthy();
      expect(screen.queryByText('Program: rpt')).toBeNull();
      // A wave's plate note, in words.
      choose('Lateral Raise', /^Style: /, /^5\/3\/1 wave/);
      expect(await row('Lateral Raise').findByText(/don’t all round to the same weight step/)).toBeTruthy();
    });

    it('clears the pool’s confirmation when the next save fails, as the web does (#2559)', async () => {
      const shoulders = await openShoulders();
      choose('Lateral Raise', /^Include: /, 'Always');
      expect(await shoulders.findByText('Saved Lateral Raise’s settings.')).toBeTruthy();
      failNext = { path: /^\/focus\/blocks\/b-shoulders$/, status: 500, code: 'internal-error' };
      choose('Lateral Raise', /^Include: /, 'Off');
      expect(await screen.findByText('Your change to the Shoulders block’s lifts didn’t save, so the screen now shows what was saved.')).toBeTruthy();
      expect(shoulders.queryByText('Saved Lateral Raise’s settings.')).toBeNull();
    });

    // Include, prescription and style are separate tests, so none drives enough presses to run
    // past Jest's limit when the host is short of memory (#3605).
    it('changes a lift’s include, and confirms it under the pool', async () => {
      const shoulders = await openShoulders();
      choose('Lateral Raise', /^Include: /, 'Always');
      expect((await sent(1))[0]).toMatchObject({ lift: 'Lateral Raise', include: 'always' });
      expect(await shoulders.findByText('Saved Lateral Raise’s settings.')).toBeTruthy();
    });

    it('changes a lift’s sets, reps and weight', async () => {
      await openShoulders();
      const before = SHOULDERS.pool[0] as FocusPoolEntry;
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
      expect((await sent(1))[0]?.sets).toBe(before.sets + 1);
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: 'Decrease Fewest reps (Lateral Raise)' }));
      expect((await sent(2))[0]?.repsLow).toBe(before.repsLow - 1);
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: 'Decrease Most reps (Lateral Raise)' }));
      expect((await sent(3))[0]?.repsHigh).toBe(before.repsHigh - 1);
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: 'Increase Weight (Lateral Raise)' }));
      expect((await sent(4))[0]?.weight).toBe(before.weight + 2.5);
    });

    it('changes a lift’s style, and back to the block’s progression', async () => {
      await openShoulders();
      const before = SHOULDERS.pool[0] as FocusPoolEntry;
      // A style plans its own sets and reps from a training max.
      choose('Lateral Raise', /^Style: /, /^10×10/);
      expect((await sent(1))[0]).toMatchObject({ style: 'ten_by_ten', sets: 10, repsLow: 10, repsHigh: 10 });
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: 'Increase Training max (Lateral Raise)' }));
      expect((await sent(2))[0]?.trainingMax).toBe(before.trainingMax + 5);
      choose('Lateral Raise', /^Style: /, /^5\/3\/1 wave/);
      expect((await sent(3))[0]?.style).toBe('wave_531');
      expect(row('Lateral Raise').getByLabelText('The wave’s weeks')).toBeTruthy();
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: 'Increase Raise per wave (Lateral Raise)' }));
      expect((await sent(4))[0]).toHaveProperty('waveRaise');
      // Back to the block's progression: its own sets and reps, with no style key sent.
      choose('Lateral Raise', /^Style: /, /^Block’s progression/);
      expect((await sent(5))[0]).not.toHaveProperty('style');
      expect(row('Lateral Raise').getByRole('button', { name: 'Increase Sets (Lateral Raise)' })).toBeTruthy();
    });

    it.each([
      ['percent_wave', 'Increase Percent of training max (Lateral Raise)', 'percent', 5],
      ['rpe', 'Increase RPE (Lateral Raise)', 'rpe', 0.5],
      ['manual', 'Decrease Reps (Lateral Raise)', 'repsHigh', -1],
    ] as const)('asks for what a %s block progresses by', async (progression, control, key, step) => {
      stored = [{ ...SHOULDERS, progression }, BICEPS];
      await openShoulders();
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: control }));
      expect((await sent(1))[0]?.[key]).toBe((SHOULDERS.pool[0] as FocusPoolEntry)[key] + step);
    });

    it('adds a substitute from outside the pool as Only in its place, and removing it clears the rule', async () => {
      spec = [{ week: 1, lift: 'Squat', order: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' }];
      await openShoulders();
      choose('Lateral Raise', /^Sit out on days with: /, 'Squat');
      expect((await sent(1))[0]).toMatchObject({ include: 'rule', ruleLift: 'Squat' });
      // What "Instead, do" answers is said before it, so "Nothing: skip it" reads as its answer.
      expect(row('Lateral Raise').getByText('When Squat is planned, in place of Lateral Raise:')).toBeTruthy();
      // Choosing the Include already shown keeps the rule, as the web's select does.
      choose('Lateral Raise', /^Include: /, /^Follows selection/);
      expect(pools()).toHaveLength(1);
      expect(row('Lateral Raise').getByRole('button', { name: /^Sit out on days with: Squat/ })).toBeTruthy();
      choose('Lateral Raise', /^Instead, do: /, /^Arnold Press/);
      const withSubstitute = await sent(2);
      expect(withSubstitute.map((entry) => [entry.lift, entry.include, entry.ruleInstead])).toEqual([
        ['Lateral Raise', 'rule', 'Arnold Press'],
        ['Face Pull', 'auto', undefined],
        ['Arnold Press', 'swap', undefined],
      ]);
      expect(row('Arnold Press').getByText('Stands in for Lateral Raise.')).toBeTruthy();
      // Its own Include is set from the row it stands in for.
      fireEvent(row('Lateral Raise').getByLabelText('Do Arnold Press only in Lateral Raise’s place'), 'valueChange', false);
      expect((await sent(3))[2]).toMatchObject({ lift: 'Arnold Press', include: 'auto' });
      expect(row('Lateral Raise').getByText(/also planned on its own/)).toBeTruthy();
      fireEvent.press(row('Arnold Press').getByRole('button', { name: 'Remove Arnold Press from the pool' }));
      const removed = await sent(4);
      expect(removed.map((entry) => entry.lift)).toEqual(['Lateral Raise', 'Face Pull']);
      expect(removed[0]).not.toHaveProperty('ruleInstead');
      // Never sitting out drops the rule's lift too.
      choose('Lateral Raise', /^Sit out on days with: /, 'No lift: never sits out');
      expect((await sent(5))[0]).toMatchObject({ include: 'auto', ruleLift: '' });
    });

    it('swaps to a lift from outside the pool on overlap, which joins it as Only in its place', async () => {
      stored = [{ ...SHOULDERS, overlap: 'swap' }, BICEPS];
      await openShoulders();
      choose('Face Pull', /^On overlap, swap to: /, /^Arnold Press/);
      const pool = await sent(1);
      expect(pool[1]).toMatchObject({ lift: 'Face Pull', swapTo: 'Arnold Press' });
      expect(pool[2]).toMatchObject({ lift: 'Arnold Press', include: 'swap' });
      fireEvent.press(row('Arnold Press').getByRole('button', { name: 'Remove Arnold Press from the pool' }));
      expect((await sent(2))[1]?.swapTo).toBe('');
    });

    it('lists a kept substitute from outside the pool once, where the choices already offer it', async () => {
      // Stored by another client: the substitute named by the rule is no longer in the pool.
      const kept = { ...SHOULDERS.pool[0]!, include: 'rule' as const, ruleLift: 'Squat', ruleInstead: 'Cable Lateral Raise' };
      stored = [{ ...SHOULDERS, pool: [kept, SHOULDERS.pool[1]!] }, BICEPS];
      await openShoulders();
      fireEvent.press(row('Lateral Raise').getByRole('button', { name: /^Instead, do: / }));
      const radios = screen.getAllByRole('radio', { name: /^Cable Lateral Raise/ });
      expect(radios).toHaveLength(1);
      expect(radios[0]).toBeChecked();
    });

    it('judges a lift by the catalog’s muscles when the lifter’s can’t be read', async () => {
      await openShoulders();
      expect(row('Lateral Raise').getByRole('header', { name: 'Lateral Raise' })).toBeTruthy();
      expect(row('Lateral Raise').queryByText('Lateral Raise doesn’t train Shoulders.')).toBeNull();
    });

    it('judges a lift by the lifter’s muscles where they changed it, as the workout does', async () => {
      metadata = [{ lift: 'Lateral Raise', muscleGroups: ['Chest'] }];
      await openShoulders();
      expect(await row('Lateral Raise').findByText('Lateral Raise doesn’t train Shoulders.')).toBeTruthy();
    });
  });

  // spec: requirement-369
  it('opens from More (#3517)', async () => {
    renderRouter(ROUTES, { initialUrl: '/more' });
    fireEvent.press(await screen.findByRole('button', { name: /^Focus work, / }));
    expect(await screen.findByTestId('focus-block-b-shoulders')).toBeTruthy();
  });

  // spec: requirement-366
  it('names the block and the setting a failed save lost, or says the block is gone (#3411)', async () => {
    const shoulders = await open();
    fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
    failNext = { path: /^\/focus\/blocks\/b-shoulders$/, status: 500, code: 'internal-error' };
    fireEvent.press(shoulders.getByRole('tab', { name: 'Monthly' }));
    expect(await screen.findByText('Your change to the Shoulders block’s period didn’t save, so the screen now shows what was saved.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));

    // Removed elsewhere: the save 404s and the re-read no longer lists it.
    const biceps = within(screen.getByTestId('focus-block-b-biceps'));
    fireEvent.press(biceps.getByRole('button', { name: /^Biceps, Monthly, / }));
    stored = stored.filter((block) => block.id !== 'b-biceps');
    failNext = { path: /^\/focus\/blocks\/b-biceps$/, status: 404, code: 'not-found' };
    fireEvent.press(biceps.getByRole('tab', { name: 'Quarterly' }));
    expect(await screen.findByText('The Biceps block no longer exists.')).toBeTruthy();
    expect(screen.queryByText(/Biceps block’s period didn’t save/)).toBeNull();
  });

  describe('This week (#3446, #3516)', () => {
    beforeEach(() => {
      // Three workouts a week from Monday the 16th; the first moved to Saturday, so numbers and days disagree.
      spec = [0, 2, 4].map((offset, i) => ({
        week: 1,
        lift: ['Squat', 'Bench Press', 'Deadlift'][i] as string,
        order: 1,
        offset,
        increment: 5,
        sets: 3,
        reps: 5,
        amrap: false,
        warmUpPct: '',
        wtDecrementPct: 0,
        activation: '',
      }));
      dashboard = {
        program: '5-3-1',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-11-16',
        weeks: [],
        dateOverrides: { 1: '2026-11-21' },
        loggedDates: {},
        skippedWorkoutNums: [],
        completedWorkoutNums: [],
      };
      // Back ends on Thursday the 19th; Core is queued to start on Saturday the 21st.
      const back = focusBlock({
        id: 'b-back', series: 'b-back', area: 'Back', period: 'monthly', align: 'custom', start: '2026-10-20',
        rangeStart: '2026-10-20', rangeEnd: '2026-11-19', status: 'ended', priority: 3, pool: [{ ...SHOULDERS.pool[0]!, lift: 'Barbell Row' }],
      });
      const core = focusBlock({
        id: 'b-core', series: 'b-core', area: 'Core', period: 'monthly', align: 'custom', start: '2026-11-21',
        rangeStart: '2026-11-21', rangeEnd: '2026-12-20', status: 'queued', priority: 4, pool: [{ ...SHOULDERS.pool[0]!, lift: 'Plank' }],
      });
      stored = [SHOULDERS, BICEPS, back, core];
    });

    // spec: requirement-367
    it("plans each workout with the blocks running on its own date", async () => {
      await open();
      await screen.findByTestId('focus-this-week');
      expect(planReads.sort((a, b) => a.workoutNum - b.workoutNum)).toEqual([
        { workoutNum: 1, blocksOn: '2026-11-21' },
        { workoutNum: 2, blocksOn: '2026-11-18' },
        { workoutNum: 3, blocksOn: '2026-11-20' },
      ]);
      const lifts = (num: number) => within(screen.getByTestId(`focus-week-${num}`));
      // Back ended on Thursday, so only Wednesday's workout lists its row.
      expect(lifts(2).getByText(/Barbell Row/)).toBeTruthy();
      expect(lifts(3).queryByText(/Barbell Row/)).toBeNull();
      // Core starts on Saturday, so only Saturday's lists it.
      expect(lifts(1).getByText(/Plank/)).toBeTruthy();
      expect(lifts(3).queryByText(/Plank/)).toBeNull();
    });

    // spec: requirement-368
    it('lists the days in date order, each saying why its sets are fewer', async () => {
      await open();
      const week = within(await screen.findByTestId('focus-this-week'));
      expect(week.getAllByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), /).map((day) => day.props.children)).toEqual([
        'Wed, Nov 18',
        'Fri, Nov 20',
        'Sat, Nov 21',
      ]);
      expect(within(screen.getByTestId('focus-week-3')).getByText('Reduced: Overhead Press trains shoulders')).toBeTruthy();
    });
  });

  it('keeps the answers stored on the phone when Let it end is tapped before they are read', async () => {
    files.set('focus-work-let-it-end.json', JSON.stringify(['b-older']));
    let release = () => {};
    fileReads.held = new Promise((resolve) => (release = resolve));
    try {
      await open();
      fireEvent.press(within(screen.getByTestId('renew-b-biceps')).getByRole('button', { name: 'Let it end' }));
      // Nothing is written over the stored answers before they are read.
      expect(JSON.parse(files.get('focus-work-let-it-end.json') ?? '[]')).toEqual(['b-older']);
      await act(async () => release());
      await waitFor(() => expect(JSON.parse(files.get('focus-work-let-it-end.json') ?? '[]')).toEqual(['b-older', 'b-biceps']));
      // The read's answer doesn't bring back the prompt just answered.
      expect(screen.queryByTestId('renew-b-biceps')).toBeNull();
    } finally {
      fileReads.held = Promise.resolve();
    }
  });

  it('saves a typed start date when the block is closed before the field is left', async () => {
    const shoulders = await open();
    fireEvent.press(shoulders.getByRole('button', { name: /^Shoulders, Quarterly, / }));
    fireEvent.press(shoulders.getByRole('tab', { name: 'Custom date' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const typed = shoulders.getByLabelText('Start date (YYYY-MM-DD)');
    fireEvent.changeText(typed, '2026-10-15');
    fireEvent.press(shoulders.getByRole('button', { name: /^Done with Shoulders / }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]).toMatchObject({ method: 'PATCH', path: '/focus/blocks/b-shoulders', body: { start: '2026-10-15' } });
  });
});
