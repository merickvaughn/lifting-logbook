import type { CustomProgramSummaryResponse, ProposedAdditionResponse } from '@lifting-logbook/types';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, AppState, Linking } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import HomeScreen from './app/(authed)/index';
import ProposedAdditionsScreen from './app/(authed)/proposed-additions';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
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
): ProposedAdditionResponse => ({ id, lift: liftName, liftName, programId, day, note, createdAt });

const program = (id: string, name: string): CustomProgramSummaryResponse => ({
  id,
  name,
  description: null,
  baseTemplate: null,
  createdAt: '2026-01-01',
});

let entries: ProposedAdditionResponse[];
let programs: CustomProgramSummaryResponse[];
let failing: boolean;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => {
  resetClerk();
  entries = [
    entry('a', 'Upright Row', null, null, 'was an offset -1 row', '2026-12-01'),
    entry('b', 'Reverse Lunge', 'lg', 3, null, '2026-12-02'),
    entry('c', 'Face Pull', 'lg', 2, 'light only', '2026-12-03'),
    entry('d', 'Spider Curl', 'other', null, null, '2026-12-04'),
  ];
  programs = [program('lg', 'LG_Modified'), program('empty', 'Empty One'), program('other', 'Arms')];
  failing = false;
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
    if (failing) return json({ code: 'internal-error', message: 'x' }, 500);
    if (url.endsWith('/proposed-additions')) return json(entries);
    if (url.endsWith('/programs/custom')) return json(programs);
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
function sections() {
  return screen.getAllByRole('header').map((h) => h.props.children as string);
}

// spec: requirement-268
describe('the Proposed additions screen (#2881)', () => {
  it('opens from home under its own header', async () => {
    const router = renderRouter(
      {
        _layout: RootLayout,
        '(authed)/_layout': AuthedLayout,
        '(authed)/index': HomeScreen,
        '(authed)/proposed-additions': ProposedAdditionsScreen,
      },
      { initialUrl: '/' },
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Proposed additions' }));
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
    const lines = screen.getAllByText(/^(Face Pull|Reverse Lunge|Spider Curl|Upright Row)/).map((t) => t.props.children);
    expect(lines).toEqual(['Face Pull, Day 2', 'Reverse Lunge, Day 3', 'Spider Curl', 'Upright Row']);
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

  it('opens the web programs page to make changes, and reads the list again on coming back', async () => {
    let onChange: (state: string) => void = () => {};
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      onChange = handler as (state: string) => void;
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Edit on the web' }));
    expect(Linking.openURL).toHaveBeenCalledWith(`${ENVIRONMENTS.staging.webUrl}/programs`);
    entries = [...entries, entry('e', 'Incline Bench Press', 'lg', 1, null, '2026-12-05')];
    act(() => onChange('background'));
    act(() => onChange('active'));
    expect(await screen.findByText('Incline Bench Press, Day 1')).toBeTruthy();
  });
});
