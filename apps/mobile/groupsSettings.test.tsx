import type { BarbellComplexResponse, CustomLiftResponse, SavedGroupResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Keyboard, Platform, type AlertButton } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import GroupsSettingsScreen from './app/(authed)/settings/groups';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const complex = (id: string, name: string, over: Partial<BarbellComplexResponse> = {}): BarbellComplexResponse =>
  ({
    id,
    name,
    builtIn: false,
    components: [
      { lift: 'Deadlift', name: 'Deadlift', reps: 5 },
      { lift: 'Front Squat', name: 'Front Squat', reps: 3 },
    ],
    interval: null,
    trainingMax: null,
    ...over,
  }) as BarbellComplexResponse;

const group = (id: string, name: string, lifts: { lift: string; name: string }[]): SavedGroupResponse =>
  ({ id, name, lifts }) as SavedGroupResponse;

const customLift = (id: string, name: string, archivedAt?: string): CustomLiftResponse =>
  ({ id, name, isCustom: true, createdAt: '2026-01-01', ...(archivedAt && { archivedAt }) }) as CustomLiftResponse;

let complexes: BarbellComplexResponse[];
let groups: SavedGroupResponse[];
/** Reads of these lists fail. */
let failing: Set<'complexes' | 'groups' | 'custom'>;
/** The API's answer to the next write, when not the default. */
let answer: { status: number; message: string } | null;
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

beforeEach(() => {
  resetClerk();
  complexes = [
    complex('c1', 'Bear', { interval: { workSeconds: 60, restSeconds: 30, rounds: 5 }, trainingMax: 135 }),
    complex('b1', 'Classic Bear', {
      builtIn: true,
      components: [
        { lift: 'Power Clean', name: 'Power Clean', reps: 1 },
        { lift: 'Front Squat', name: 'Front Squat', reps: 1 },
      ],
    }),
  ];
  groups = [
    group('g1', 'Arms', [
      { lift: 'Hammer Curl', name: 'Hammer Curl' },
      { lift: 'cl2', name: 'Old Press' },
    ]),
  ];
  failing = new Set();
  answer = null;
  let next = 0;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (method !== 'GET' && answer !== null) {
      const { status, message } = answer;
      return json({ code: status === 409 ? 'conflict' : status === 404 ? 'not-found' : 'validation-failed', message }, status);
    }
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.includes('/lifts/custom')) {
      if (failing.has('custom')) return json({ code: 'internal-error', message: 'x' }, 500);
      return json([customLift('cl1', 'Zercher Hold'), customLift('cl2', 'Old Press', '2026-01-01')]);
    }
    const complexId = /\/lifts\/complexes\/([^/?]+)$/.exec(url)?.[1];
    if (url.includes('/lifts/complexes')) {
      if (method === 'GET') return failing.has('complexes') ? json({ code: 'internal-error', message: 'x' }, 500) : json(complexes);
      if (method === 'DELETE') return new Response(null, { status: 204 });
      const named = (b: { components: { lift: string; reps: number }[] }) =>
        b.components.map((c) => ({ ...c, name: c.lift === 'cl1' ? 'Zercher Hold' : c.lift }));
      if (method === 'POST') return json({ ...complex(`new-${++next}`, body.name), ...body, components: named(body) }, 201);
      const old = complexes.find((c) => c.id === complexId)!;
      return json({ ...old, ...body, components: body.components ? named(body) : old.components });
    }
    if (url.includes('/lifts/groups')) {
      if (method === 'GET') return failing.has('groups') ? json({ code: 'internal-error', message: 'x' }, 500) : json(groups);
      if (method === 'DELETE') return new Response(null, { status: 204 });
      const lifts = body.lifts.map((lift: string) => ({ lift, name: lift === 'cl1' ? 'Zercher Hold' : lift }));
      return json(group(method === 'POST' ? `g-new-${++next}` : 'g1', body.name, lifts), method === 'POST' ? 201 : 200);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  const router = renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': HomeScreen,
      '(authed)/settings/groups': GroupsSettingsScreen,
    },
    { initialUrl: '/settings/groups' },
  );
  await screen.findByText('Bear');
  await screen.findByText('Arms');
  return router;
}

/** Presses the confirm dialog's button called `text`. */
function confirm(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] as AlertButton[];
  act(() => buttons.find((b) => b.text === text)?.onPress?.());
}

/** Picks a lift in the form's lift search `label` by typing `query` and pressing `name`. */
function pick(label: string, query: string, name: string) {
  fireEvent.changeText(screen.getByLabelText(`${label}, search by name`), query);
  fireEvent.press(screen.getByRole('button', { name }));
}

// spec: requirement-290
describe('Settings → Complexes & Groups on the phone (#3161)', () => {
  it('opens at /settings/groups under the section’s name', async () => {
    const router = await show();
    expect(router.getPathname()).toBe('/settings/groups');
    const headers = screen.root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) =>
        String(n.type) === 'RNSScreenStackHeaderConfig' && n.props.title === 'Complexes & Groups',
    );
    expect(headers.length).toBeGreaterThan(0);
  });

  it('lists the lifter’s complexes with timing and max, the built-in ones apart, and the groups by kind', async () => {
    await show();
    expect(screen.getByText('Deadlift × 5 → Front Squat × 3')).toBeTruthy();
    expect(screen.getByText('60 s work, 30 s rest, up to 5 rounds')).toBeTruthy();
    expect(screen.getByText('Training max 135 lbs')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Built-in complexes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy Classic Bear' })).toBeTruthy();
    // A built-in complex is copied, never edited or deleted.
    expect(screen.queryByRole('button', { name: 'Edit Classic Bear' })).toBeNull();
    expect(screen.getByText('Superset: Hammer Curl, Old Press')).toBeTruthy();
  });

  it('creates a complex from searched lifts and says so', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New complex' }));
    fireEvent.changeText(screen.getByLabelText('Complex name'), ' Morning ');
    pick('Lift 1', 'zerch', 'Zercher Hold');
    pick('Lift 2', 'front squ', 'Front Squat');
    fireEvent.changeText(screen.getByLabelText('Reps 2'), '3');
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    expect(await screen.findByText('Saved Morning.')).toBeTruthy();
    expect(writes()).toEqual([
      {
        method: 'POST',
        path: '/lifts/complexes',
        body: {
          name: 'Morning',
          components: [
            { lift: 'cl1', reps: 5 },
            { lift: 'Front Squat', reps: 3 },
          ],
        },
      },
    ]);
    expect(screen.getByText('Zercher Hold × 5 → Front Squat × 3')).toBeTruthy();
  });

  it('never offers a deleted custom lift in the search', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New group' }));
    fireEvent.changeText(screen.getByLabelText('Group lift 1, search by name'), 'old press');
    expect(screen.queryByRole('button', { name: 'Old Press' })).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Group lift 1, search by name'), 'zercher');
    expect(screen.getByRole('button', { name: 'Zercher Hold' })).toBeTruthy();
  });

  it('points at the field to fix and sends nothing', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New complex' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    expect(screen.getByText('Give the complex a name.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Complex name'), 'Morning');
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    expect(screen.getByText('Choose lift 1.')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('edits a complex: clearing its max and timing sends null for each', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Bear' }));
    expect(screen.getByRole('header', { name: 'Edit Bear' })).toBeTruthy();
    expect(screen.getByLabelText('Rounds, at most').props.value).toBe('5');
    fireEvent.changeText(screen.getByLabelText('Training max (lbs), optional'), '');
    const timed = screen.getByRole('switch', { name: 'Time each round, with rest between' });
    expect(timed.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    fireEvent.press(timed);
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    await screen.findByText('Saved Bear.');
    expect(writes()).toEqual([
      expect.objectContaining({ method: 'PATCH', path: '/lifts/complexes/c1', body: expect.objectContaining({ trainingMax: null, interval: null }) }),
    ]);
  });

  it('copies a built-in complex under a free name', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Copy Classic Bear' }));
    expect(screen.getByLabelText('Complex name').props.value).toBe('Classic Bear (copy)');
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    await screen.findByText('Saved Classic Bear (copy).');
    expect(writes()[0]).toMatchObject({ method: 'POST', body: { name: 'Classic Bear (copy)' } });
  });

  it('shows a taken name at the name field', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Bear' }));
    answer = { status: 409, message: 'You already have a complex or group named Arms.' };
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    expect(await screen.findByText('You already have a complex or group named Arms.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Edit Bear' })).toBeTruthy();
  });

  it('drops a complex deleted elsewhere when its edit is saved', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Bear' }));
    answer = { status: 404, message: 'Not found' };
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    expect(await screen.findByText('That complex was deleted elsewhere, so it wasn’t saved.')).toBeTruthy();
    expect(screen.queryByText('Bear')).toBeNull();
  });

  it('deletes a complex after asking, and keeps it on Keep it', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Delete Bear' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[1]).toBe('Programs that plan it will show it as deleted.');
    confirm('Keep it');
    expect(writes()).toEqual([]);
    fireEvent.press(screen.getByRole('button', { name: 'Delete Bear' }));
    confirm('Delete');
    expect(await screen.findByText('Deleted Bear.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/lifts/complexes/c1', body: undefined }]);
    expect(screen.getByText('No complexes of your own yet.')).toBeTruthy();
  });

  it('makes a circuit of three lifts, said as lifts are added', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New group' }));
    expect(screen.getByText('Superset')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add lift to group' }));
    expect(screen.getByText('Circuit')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Group name'), 'Legs');
    pick('Group lift 1', 'back squat', 'Back Squat');
    pick('Group lift 2', 'zercher', 'Zercher Hold');
    pick('Group lift 3', 'deadlift', 'Deadlift');
    fireEvent.press(screen.getByRole('button', { name: 'Save group' }));
    expect(await screen.findByText('Saved Legs.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'POST', path: '/lifts/groups', body: { name: 'Legs', lifts: ['Back Squat', 'cl1', 'Deadlift'] } },
    ]);
  });

  it('names a deleted member and sends it back as stored', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Arms' }));
    expect(screen.getByText('Old Press (deleted)')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save group' }));
    await screen.findByText('Saved Arms.');
    expect(writes()).toEqual([
      { method: 'PATCH', path: '/lifts/groups/g1', body: { name: 'Arms', lifts: ['Hammer Curl', 'cl2'] } },
    ]);
  });

  it('refuses a repeated lift, at the second of the two', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Arms' }));
    fireEvent.press(screen.getByRole('button', { name: 'Change group lift 2, Old Press (deleted)' }));
    pick('Group lift 2', 'hammer curl', 'Hammer Curl');
    fireEvent.press(screen.getByRole('button', { name: 'Save group' }));
    const alert = screen.getByRole('alert');
    expect(alert.props.children).toMatch(/Hammer Curl/);
    expect(within(screen.getByTestId('groups-settings-screen')).getAllByRole('alert')).toHaveLength(1);
    expect(writes()).toEqual([]);
  });

  it('a list that can’t be read says so with Retry while the other works', async () => {
    failing.add('complexes');
    renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/settings/groups': GroupsSettingsScreen,
      },
      { initialUrl: '/settings/groups' },
    );
    expect(await screen.findByText('Couldn’t load your complexes. Check your connection and try again.')).toBeTruthy();
    expect(await screen.findByText('Arms')).toBeTruthy();
    failing.delete('complexes');
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Bear')).toBeTruthy();
  });

  it('offers catalog lifts only, and says so, when custom lifts can’t be read', async () => {
    failing.add('custom');
    await show();
    expect(screen.getByText('Couldn’t read your custom lifts, so only catalog lifts are offered.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'New group' }));
    fireEvent.changeText(screen.getByLabelText('Group lift 1, search by name'), 'zercher hold');
    expect(within(screen.getByTestId('groups-settings-screen')).queryByRole('button', { name: 'Zercher Hold' })).toBeNull();
  });

  it('edits a group under a new name', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Arms' }));
    fireEvent.changeText(screen.getByLabelText('Group name'), 'Arm day');
    fireEvent.press(screen.getByRole('button', { name: 'Save group' }));
    expect(await screen.findByText('Saved Arm day.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'PATCH', path: '/lifts/groups/g1', body: { name: 'Arm day', lifts: ['Hammer Curl', 'cl2'] } },
    ]);
    expect(screen.queryByText('Arms')).toBeNull();
  });

  it('deletes a group after asking', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Delete Arms' }));
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Delete Arms?');
    confirm('Delete');
    expect(await screen.findByText('Deleted Arms.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/lifts/groups/g1', body: undefined }]);
    expect(screen.getByText('No supersets or circuits yet.')).toBeTruthy();
  });

  it('retries one list without re-reading the other or losing a form open in it', async () => {
    failing.add('complexes');
    renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/settings/groups': GroupsSettingsScreen,
      },
      { initialUrl: '/settings/groups' },
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Arms' }));
    fireEvent.changeText(screen.getByLabelText('Group name'), 'Arm day');
    const groupReads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/lifts/groups')).length;
    const before = groupReads();
    failing.delete('complexes');
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Bear')).toBeTruthy();
    expect(groupReads()).toBe(before);
    expect(screen.getByLabelText('Group name').props.value).toBe('Arm day');
  });

  it('keeps a half-typed search with its lift, and drops a stale error, when a lift is removed', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New complex' }));
    fireEvent.changeText(screen.getByLabelText('Complex name'), 'Morning');
    fireEvent.press(screen.getByRole('button', { name: 'Save complex' }));
    expect(screen.getByText('Choose lift 1.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add lift' }));
    fireEvent.changeText(screen.getByLabelText('Lift 3, search by name'), 'dead');
    fireEvent.press(screen.getByRole('button', { name: 'Remove lift 1' }));
    expect(screen.queryByText('Choose lift 1.')).toBeNull();
    expect(screen.getByLabelText('Lift 2, search by name').props.value).toBe('dead');
    expect(screen.getByLabelText('Lift 1, search by name').props.value).toBe('');
  });

  // Android holds Back with a listener and iOS with usePreventRemove (#3459), so both are run.
  it.each(['ios', 'android'] as const)('asks before leaving with a changed form, and leaves without asking when nothing changed, on %s', async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const rendered = renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/settings/groups': GroupsSettingsScreen,
      },
      { initialUrl: '/' },
    );
    act(() => router.push('/settings/groups'));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Arms' }));
    fireEvent.changeText(screen.getByLabelText('Group name'), 'Arm day');
    act(() => router.back());
    expect(jest.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe('Leave without saving?');
    confirm('Keep editing');
    expect(rendered.getPathname()).toBe('/settings/groups');
    expect(screen.getByLabelText('Group name').props.value).toBe('Arm day');
    act(() => router.back());
    confirm('Leave');
    await waitFor(() => expect(rendered.getPathname()).toBe('/'));

    act(() => router.push('/settings/groups'));
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Arms' }));
    jest.mocked(Alert.alert).mockClear();
    act(() => router.back());
    await waitFor(() => expect(rendered.getPathname()).toBe('/'));
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('puts the keyboard away when a lift is picked, so the next keystroke can’t land in another field', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New group' }));
    pick('Group lift 1', 'hammer', 'Hammer Curl');
    expect(dismiss).toHaveBeenCalled();
  });

  it('allows one form at a time', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'New complex' }));
    expect(screen.getByRole('button', { name: 'New group' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New group' })).toBeEnabled());
  });
});
