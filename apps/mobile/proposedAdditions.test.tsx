import type { CustomLiftResponse, CustomProgramSummaryResponse, ProposedAdditionResponse } from '@lifting-logbook/types';
import { PROPOSED_ADDITIONS_FULL } from '@lifting-logbook/view-models/proposedAdditions';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, AppState, Linking, type AlertButton } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import ProposedAdditionsScreen from './app/(authed)/proposed-additions';
import RootLayout from './app/_layout';
import { programsChanged } from './lib/programsChanged';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const entry = (
  id: string,
  liftName: string,
  programId: string | null,
  day: number | null,
  note: string | null,
  createdAt: string,
  lift = liftName,
): ProposedAdditionResponse => ({ id, lift, liftName, programId, day, note, createdAt });

const program = (id: string, name: string): CustomProgramSummaryResponse => ({
  id,
  name,
  description: null,
  baseTemplate: null,
  createdAt: '2026-01-01',
});

const customLift = (id: string, name: string, archivedAt?: string): CustomLiftResponse =>
  ({ id, name, isCustom: true, createdAt: '2026-01-01', ...(archivedAt && { archivedAt }) }) as CustomLiftResponse;

let entries: ProposedAdditionResponse[];
let programs: CustomProgramSummaryResponse[];
/** Each program's saved day offsets, as its rows hold them. */
let offsets: Record<string, number[]>;
let failing: boolean;
/** The API's answer to the next write: a refusal with this message, or none. */
let refuse: string | null;
/** Reading the custom lifts fails. */
let liftsFail: boolean;
/** How many reads of a program's days fail before one succeeds. */
let dayFailures: number;
/** A write held until the test settles it. */
let holdWrites: boolean;
let release: () => void;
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
  entries = [
    entry('a', 'Upright Row', null, null, 'was an offset -1 row', '2026-12-01'),
    entry('b', 'Reverse Lunge', 'lg', 3, null, '2026-12-02'),
    entry('c', 'Face Pull', 'lg', 2, 'light only', '2026-12-03'),
    entry('d', 'Spider Curl', 'other', null, null, '2026-12-04'),
  ];
  programs = [program('lg', 'LG_Modified'), program('empty', 'Empty One'), program('other', 'Arms')];
  offsets = { lg: [0, 1, 2], other: [0, 3] };
  failing = false;
  refuse = null;
  liftsFail = false;
  dayFailures = 0;
  holdWrites = false;
  let next = 0;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/body-weight/latest')) return new Response(null, { status: 204 });
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (failing) return json({ code: 'internal-error', message: 'x' }, 500);
    if (method !== 'GET' && refuse !== null) return json({ code: 'validation-failed', message: refuse }, 400);
    if (method !== 'GET' && holdWrites) await new Promise<void>((resolve) => (release = resolve));
    if (liftsFail && url.endsWith('/lifts/custom')) return json({ code: 'internal-error', message: 'x' }, 500);
    if (/\/programs\/custom\/[^/?]+$/.test(url) && dayFailures > 0) {
      dayFailures--;
      return json({ code: 'internal-error', message: 'x' }, 500);
    }
    const id = /\/proposed-additions\/([^/?]+)$/.exec(url)?.[1];
    if (method === 'POST') {
      const body = JSON.parse(String(init?.body));
      const created = entry(`new-${++next}`, body.lift === 'c1' ? 'Belt Squat' : body.lift, body.programId ?? null, body.day ?? null, body.note ?? null, '2026-12-27', body.lift);
      entries = [...entries, created];
      return json(created, 201);
    }
    const old = entries.find((e) => e.id === id);
    if (method === 'PATCH' && old) {
      const body = JSON.parse(String(init?.body));
      const updated = { ...old, ...body, ...(body.lift && { liftName: body.lift }) };
      entries = entries.map((e) => (e.id === id ? updated : e));
      return json(updated);
    }
    if (method === 'DELETE' && old) {
      entries = entries.filter((e) => e.id !== id);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/proposed-additions')) return json(entries);
    if (url.endsWith('/programs/custom')) return json(programs);
    if (url.endsWith('/lifts/custom')) return json([customLift('c1', 'Belt Squat'), customLift('c2', 'Old Squat', '2026-01-01')]);
    const programId = /\/programs\/custom\/([^/?]+)$/.exec(url)?.[1];
    const p = programs.find((x) => x.id === programId);
    if (p && offsets[p.id]) {
      return json({ ...p, lengthWeeks: null, specs: offsets[p.id].map((offset) => ({ week: 1, offset, lift: 'Back Squat' })) });
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  render(
    <ThemeProvider>
      <ProposedAdditionsScreen />
    </ThemeProvider>,
  );
  await screen.findByRole('header', { name: 'LG_Modified' });
}

/** Each section's heading, in screen order. */
const sections = () => screen.getAllByRole('header').map((h) => h.props.children as string);

/** The entries' lines, in screen order. */
const lines = () =>
  screen.getAllByText(/^(Face Pull|Reverse Lunge|Spider Curl|Upright Row|Belt Squat|Back Squat|Incline Bench Press)/).map((t) => t.props.children);

/** How many times the list has been read. */
const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/proposed-additions')).length;

/** Takes the screen's app-state handler; call it with 'background', then 'active', to come back. */
function watchAppState() {
  let onChange: (state: string) => void = () => {};
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    onChange = handler as (state: string) => void;
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
  return (state: string) => onChange(state);
}

/** Presses the confirm dialog's button called `text`. */
function confirm(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] as AlertButton[];
  act(() => buttons.find((b) => b.text === text)?.onPress?.());
}

// spec: requirement-311
describe('the Proposed additions screen (#2881)', () => {
  it('opens from the More tab under its own header', async () => {
    const router = renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': { default: AuthedLayout, unstable_settings },
        '(authed)/(tabs)/_layout': TabsLayout,
        '(authed)/(tabs)/index': HomeScreen,
        '(authed)/(tabs)/more': MoreScreen,
        '(authed)/proposed-additions': ProposedAdditionsScreen,
      },
      { initialUrl: '/' },
    );
    fireEvent.press(await screen.findByRole('button', { name: 'More' }));
    // Built in the app, so the list doesn't say it's on the web.
    fireEvent.press(await screen.findByRole('button', { name: 'Proposed additions, Lifts you might add to a program later' }));
    expect(await screen.findByTestId('proposed-additions-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/proposed-additions');
    const headers = screen.root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) =>
        String(n.type) === 'RNSScreenStackHeaderConfig' && n.props.title === 'Proposed additions',
    );
    expect(headers.map((h: { props: { hidden?: boolean } }) => h.props.hidden ?? false)).toEqual([false]);
  });

  it('lists each entry under the program it names, by day, with its note, then those naming no program', async () => {
    await show();
    // Programs in the API's order, one with no entries left out, then "No program".
    expect(sections()).toEqual(['LG_Modified', 'Arms', 'No program']);
    expect(lines()).toEqual(['Face Pull, Day 2', 'Reverse Lunge, Day 3', 'Spider Curl', 'Upright Row']);
    expect(screen.getByText('light only')).toBeTruthy();
    expect(screen.getByText('was an offset -1 row')).toBeTruthy();
    expect(screen.queryByText('Empty One')).toBeNull();
  });

  it('says so when there are none', async () => {
    entries = [];
    render(
      <ThemeProvider>
        <ProposedAdditionsScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('No proposed additions yet.')).toBeTruthy();
    expect(screen.queryAllByRole('header')).toEqual([]);
  });

  it('says when the list could not be read, and reads it again on Retry', async () => {
    failing = true;
    render(
      <ThemeProvider>
        <ProposedAdditionsScreen />
      </ThemeProvider>,
    );
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/Couldn’t load your proposed additions/)).toBeTruthy();
    failing = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('header', { name: 'LG_Modified' })).toBeTruthy();
  });

  it('opens My Programs in the app, where a program’s editor promotes and moves lifts (#3327)', async () => {
    const push = jest.spyOn(appRouter, 'push').mockImplementation(() => {});
    await show();
    expect(screen.queryByText(/on the web/)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'My Programs' }));
    expect(push).toHaveBeenCalledWith({ pathname: '/programs', params: { view: 'mine' } });
  });

  it('reads the list again on coming back to the app, and when a program is saved in the app', async () => {
    let onChange: (state: string) => void = () => {};
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      onChange = handler as (state: string) => void;
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
    await show();
    entries = [...entries, entry('e', 'Incline Bench Press', 'lg', 1, null, '2026-12-05')];
    act(() => onChange('background'));
    act(() => onChange('active'));
    expect(await screen.findByText('Incline Bench Press, Day 1')).toBeTruthy();
    // A save in the program editor promoted it.
    entries = entries.filter((e) => e.id !== 'e');
    act(() => programsChanged());
    await waitFor(() => expect(screen.queryByText('Incline Bench Press, Day 1') === null).toBe(true));
  });

  it('adds an entry with a searched lift, a program, one of its saved days and a note, kept at once', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Add a proposed addition' }));
    // Nothing is listed until the lifter types; a deleted custom lift is never offered.
    fireEvent.changeText(screen.getByLabelText('New lift, search by name'), 'squat');
    expect(screen.getByRole('button', { name: 'Back Squat' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Old Squat' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Belt Squat' }));
    expect(screen.getByText('Belt Squat')).toBeTruthy();
    fireEvent.press(within(screen.getByLabelText('New program')).getByRole('radio', { name: 'Arms' }));
    // Arms's rows sit at offsets 0 and 3, stored as days 1 and 4.
    const day = await within(screen.getByLabelText('New day')).findByRole('radio', { name: 'Day 4' });
    expect(within(screen.getByLabelText('New day')).queryByRole('radio', { name: 'Day 2' })).toBeNull();
    fireEvent.press(day);
    fireEvent.changeText(screen.getByLabelText('New note'), '  belt only  ');
    fireEvent.press(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByText('Added Belt Squat to proposed additions.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'POST', path: '/proposed-additions', body: { lift: 'c1', programId: 'other', day: 4, note: 'belt only' } },
    ]);
    // The form closes and the entry is listed under Arms, before the entry there with no day.
    expect(screen.queryByLabelText('New note')).toBeNull();
    expect(lines()).toEqual(['Face Pull, Day 2', 'Reverse Lunge, Day 3', 'Belt Squat, Day 4', 'Spider Curl', 'Upright Row']);
    expect(screen.getByText('belt only')).toBeTruthy();
    // Opening the next form clears the last message, and the edit form names what it edits.
    fireEvent.press(screen.getByRole('button', { name: 'Edit Belt Squat' }));
    expect(screen.queryByText('Added Belt Squat to proposed additions.')).toBeNull();
    expect(screen.getByRole('header', { name: 'Edit Belt Squat' })).toBeTruthy();
  });

  it('says where to make a program when the lifter has none', async () => {
    programs = [];
    entries = [];
    render(
      <ThemeProvider>
        <ProposedAdditionsScreen />
      </ThemeProvider>,
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Add a proposed addition' }));
    expect(screen.getByText(/You have no custom programs yet/)).toBeTruthy();
    expect(within(screen.getByLabelText('New program')).getAllByRole('radio')).toHaveLength(1);
  });

  it('edits an entry, opened at its own values: a new lift, no program and a cleared note', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Face Pull' }));
    const program = screen.getByLabelText('Edit Face Pull program');
    expect(within(program).getByRole('radio', { name: 'LG_Modified' }).props.accessibilityState).toEqual({ checked: true });
    expect(within(await screen.findByLabelText('Edit Face Pull day')).getByRole('radio', { name: 'Day 2' }).props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(screen.getByRole('button', { name: 'Change lift, Face Pull' }));
    fireEvent.changeText(screen.getByLabelText('Edit Face Pull lift, search by name'), 'front sq');
    fireEvent.press(screen.getByRole('button', { name: 'Front Squat' }));
    fireEvent.press(within(program).getByRole('radio', { name: 'No program' }));
    expect(screen.queryByLabelText('Edit Face Pull day')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Edit Face Pull note'), '');
    fireEvent.press(screen.getByRole('button', { name: 'Save change' }));
    expect(await screen.findByText('Saved the change to Front Squat.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'PATCH', path: '/proposed-additions/c', body: { lift: 'Front Squat', programId: null, day: null, note: null } },
    ]);
    expect(sections()).toEqual(['LG_Modified', 'Arms', 'No program']);
    expect(lines()).toEqual(['Reverse Lunge, Day 3', 'Spider Curl', 'Upright Row']);
  });

  it('removes an entry only once the lifter confirms', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Spider Curl' }));
    expect(Alert.alert).toHaveBeenCalledWith('Remove Spider Curl?', 'This takes it off your proposed additions.', expect.any(Array), expect.anything());
    confirm('Cancel');
    expect(writes()).toEqual([]);
    fireEvent.press(screen.getByRole('button', { name: 'Remove Spider Curl' }));
    confirm('Remove');
    expect(await screen.findByText('Removed Spider Curl from proposed additions.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/proposed-additions/d', body: undefined }]);
    // Arms has no entries left, so its section goes.
    expect(sections()).toEqual(['LG_Modified', 'No program']);
  });

  it("says the API's refusals in web's words, and keeps the form open to try again", async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Add a proposed addition' }));
    fireEvent.changeText(screen.getByLabelText('New lift, search by name'), 'face');
    fireEvent.press(screen.getByRole('button', { name: 'Face Pull' }));
    refuse = 'You can keep up to 100 proposed additions';
    fireEvent.press(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByText(PROPOSED_ADDITIONS_FULL)).toBeTruthy();
    refuse = "'LG_Modified' has no day 2";
    fireEvent.press(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByText('That program has no such day. Save the program first, or pick another day or none.')).toBeTruthy();
    failing = true;
    fireEvent.press(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByText('Couldn’t add the lift. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to proposed additions' })).toBeTruthy();
  });

  it('keeps the list when the custom lifts can’t be read, and offers catalog lifts only', async () => {
    liftsFail = true;
    await show();
    expect(lines()).toEqual(['Face Pull, Day 2', 'Reverse Lunge, Day 3', 'Spider Curl', 'Upright Row']);
    fireEvent.press(screen.getByRole('button', { name: 'Add a proposed addition' }));
    expect(screen.getByText('Couldn’t read your custom lifts, so only catalog lifts are listed.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('New lift, search by name'), 'squat');
    expect(screen.getByRole('button', { name: 'Back Squat' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Belt Squat' })).toBeNull();
  });

  it('reads a program’s days again when the lifter chooses it again after a failed read', async () => {
    dayFailures = 1;
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Add a proposed addition' }));
    const program = screen.getByLabelText('New program');
    fireEvent.press(within(program).getByRole('radio', { name: 'Arms' }));
    expect(await screen.findByText(/Couldn’t read this program’s days/)).toBeTruthy();
    fireEvent.press(within(program).getByRole('radio', { name: 'Arms' }));
    expect(await within(screen.getByLabelText('New day')).findByRole('radio', { name: 'Day 4' })).toBeTruthy();
    expect(screen.queryByText(/Couldn’t read this program’s days/)).toBeNull();
  });

  it('keeps the chosen day when the lifter taps the chosen program again', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Add a proposed addition' }));
    fireEvent.changeText(screen.getByLabelText('New lift, search by name'), 'face');
    fireEvent.press(screen.getByRole('button', { name: 'Face Pull' }));
    const program = screen.getByLabelText('New program');
    fireEvent.press(within(program).getByRole('radio', { name: 'Arms' }));
    fireEvent.press(await within(screen.getByLabelText('New day')).findByRole('radio', { name: 'Day 4' }));
    fireEvent.press(within(program).getByRole('radio', { name: 'Arms' }));
    expect(within(screen.getByLabelText('New day')).getByRole('radio', { name: 'Day 4' }).props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByText('Added Face Pull to proposed additions.')).toBeTruthy();
    expect(writes()[0].body).toEqual({ lift: 'Face Pull', programId: 'other', day: 4, note: null });
  });

  it('sends only the note when the place is kept, even a day the program was saved without', async () => {
    // LG_Modified was saved without its third day since Reverse Lunge was put on it.
    offsets.lg = [0, 1];
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit Reverse Lunge' }));
    const day = screen.getByLabelText('Edit Reverse Lunge day');
    await within(day).findByRole('radio', { name: 'Day 2' });
    expect(within(day).getByRole('radio', { name: 'Day 3' }).props.accessibilityState).toEqual({ checked: true });
    fireEvent.changeText(screen.getByLabelText('Edit Reverse Lunge note'), 'slow');
    fireEvent.press(screen.getByRole('button', { name: 'Save change' }));
    expect(await screen.findByText('Saved the change to Reverse Lunge.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'PATCH', path: '/proposed-additions/b', body: { note: 'slow' } }]);
    expect(lines()).toContain('Reverse Lunge, Day 3');
  });

  it('drops an entry removed on another device when a change to it finds it gone', async () => {
    await show();
    entries = entries.filter((e) => e.id !== 'd');
    fireEvent.press(screen.getByRole('button', { name: 'Edit Spider Curl' }));
    fireEvent.changeText(screen.getByLabelText('Edit Spider Curl note'), 'x');
    fireEvent.press(screen.getByRole('button', { name: 'Save change' }));
    expect(
      await screen.findByText('That lift is no longer in your proposed additions. It may have been removed on another device.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Edit Spider Curl note')).toBeNull();
    expect(sections()).toEqual(['LG_Modified', 'No program']);
  });

  it('drops an entry already removed on another device as removed, with no error', async () => {
    await show();
    entries = entries.filter((e) => e.id !== 'd');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Spider Curl' }));
    confirm('Remove');
    expect(await screen.findByText('Removed Spider Curl from proposed additions.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(sections()).toEqual(['LG_Modified', 'No program']);
  });

  it('asks for another program when editing an entry whose program was deleted', async () => {
    entries = [...entries, entry('g', 'Hammer Curl', 'gone', 2, null, '2026-12-05')];
    await show();
    expect(sections()).toContain('A deleted program');
    fireEvent.press(screen.getByRole('button', { name: 'Edit Hammer Curl' }));
    expect(screen.getByText('Its program was deleted. Choose another program, or No program.')).toBeTruthy();
    expect(screen.queryByLabelText('Edit Hammer Curl day')).toBeNull();
    // Its days aren't read: the program is gone.
    expect(jest.mocked(global.fetch).mock.calls.some(([url]) => String(url).endsWith('/programs/custom/gone'))).toBe(false);
  });

  it('reads the list once a form closes after coming back, and the open program’s days at once', async () => {
    const onChange = watchAppState();
    await show();
    const before = reads();
    fireEvent.press(screen.getByRole('button', { name: 'Add a proposed addition' }));
    fireEvent.press(within(screen.getByLabelText('New program')).getByRole('radio', { name: 'Arms' }));
    await within(screen.getByLabelText('New day')).findByRole('radio', { name: 'Day 4' });
    // The lifter saves Arms with a sixth day on the web, then comes back.
    offsets.other = [0, 3, 5];
    act(() => onChange('background'));
    act(() => onChange('active'));
    expect(await within(screen.getByLabelText('New day')).findByRole('radio', { name: 'Day 6' })).toBeTruthy();
    expect(reads()).toBe(before);
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(reads()).toBe(before + 1));
  });

  it('waits to read the list again while a removal is being confirmed', async () => {
    const onChange = watchAppState();
    await show();
    const before = reads();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Spider Curl' }));
    act(() => onChange('background'));
    act(() => onChange('active'));
    // A read would reach the API once the client has its token.
    await act(async () => {});
    expect(reads()).toBe(before);
    confirm('Cancel');
    await waitFor(() => expect(reads()).toBe(before + 1));
  });

  it('doesn’t read the list again on coming back while a change is saving, but once it’s saved', async () => {
    const onChange = watchAppState();
    await show();
    const before = reads();
    holdWrites = true;
    fireEvent.press(screen.getByRole('button', { name: 'Remove Spider Curl' }));
    confirm('Remove');
    // The removal has reached the API and waits there.
    await waitFor(() => expect(writes()).toHaveLength(1));
    act(() => onChange('background'));
    act(() => onChange('active'));
    expect(reads()).toBe(before);
    await act(async () => release());
    await waitFor(() => expect(reads()).toBe(before + 1));
    await screen.findByRole('header', { name: 'LG_Modified' });
    expect(sections()).toEqual(['LG_Modified', 'No program']);
  });

  it('turns Add off when the list holds as many as it can', async () => {
    entries = Array.from({ length: 100 }, (_, i) => entry(`n${i}`, `Upright Row ${i}`, null, null, null, `2026-12-${String((i % 28) + 1).padStart(2, '0')}`));
    entries[0] = entry('first', 'Face Pull', 'lg', null, null, '2026-11-01');
    await show();
    expect(screen.getByText(PROPOSED_ADDITIONS_FULL)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a proposed addition' }).props.accessibilityState).toEqual({ disabled: true });
  });
});
