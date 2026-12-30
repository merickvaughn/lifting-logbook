import type { BodyWeightNoteCandidate } from '@lifting-logbook/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { Screen } from './components/Screen';
import { WeighInNoteScan } from './components/WeighInNoteScan';
import { ThemeProvider } from './theme';

jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/physique' }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

// #3211: the Physique tab finds the weigh-ins written in set notes, as web History does (#1630).
const FOUND: BodyWeightNoteCandidate[] = [
  { date: '2026-12-01', weight: 180, unit: 'lbs', sources: [{ lift: 'Pull-up', note: '180 bw' }], conflict: false },
  { date: '2026-12-02', weight: 181, unit: 'lbs', sources: [{ lift: 'Dip', note: '181' }], conflict: true },
  { date: '2026-12-02', weight: 183, unit: 'lbs', sources: [{ lift: 'Pull-up', note: '183 felt heavy' }], conflict: true },
  { date: '2026-12-03', weight: 182, unit: 'lbs', sources: [{ lift: 'Chin-up', note: '182' }], conflict: false, recorded: { date: '2026-12-03', weight: 179, unit: 'lbs' } },
];

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = global.fetch;

let found: BodyWeightNoteCandidate[];
let reading: 'ok' | 'offline';
let saving: 'ok' | 'offline' | 'refused';
let fetchMock: jest.Mock;

beforeEach(() => {
  resetClerk();
  found = FOUND;
  reading = 'ok';
  saving = 'ok';
  fetchMock = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/body-weight/note-candidates')) {
      return reading === 'offline' ? Promise.reject(new TypeError('Network request failed')) : json(found);
    }
    if (url.endsWith('/body-weight/batch')) {
      if (saving === 'offline') return Promise.reject(new TypeError('Network request failed'));
      if (saving === 'refused') return json({ statusCode: 400, error: 'Bad Request', code: 'invalid-input', message: 'entries[0]: weight must be at most 1000 lbs.' }, 400);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return json({ code: 'not-found', message: `no stub for ${url}` }, 404);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const tree = (onSaved: () => void, active: boolean, weighInsSaved: number) => (
  <ThemeProvider>
    <Screen>
      <WeighInNoteScan unit="lbs" onSaved={onSaved} active={active} weighInsSaved={weighInsSaved} />
    </Screen>
  </ThemeProvider>
);

function show(onSaved = jest.fn()) {
  render(tree(onSaved, true, 0));
  return onSaved;
}

const find = () => fireEvent.press(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));
const box = (name: RegExp) => screen.getByRole('checkbox', { name });
const checked = (name: RegExp) => box(name).props.accessibilityState?.checked;
const batches = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/body-weight/batch'));

it('lists each weigh-in found with its date, weight, note and status', async () => {
  show();
  find();
  expect(await screen.findByText(/^Found 4 in the notes on your bodyweight lifts, read in lbs\./)).toBeTruthy();
  expect(screen.getByText('2026-12-01: 180 lbs')).toBeTruthy();
  expect(screen.getByText('Found in Pull-up: 180 bw')).toBeTruthy();
  expect(screen.getAllByText('Conflict: another weight on this date; only one can be saved')).toHaveLength(2);
  expect(screen.getByText('Already recorded: 179 lbs; saving replaces it')).toBeTruthy();
  // The status is in each box's name, so a screen reader hears why it starts unticked.
  expect(box(/^Save 182 lbs for 2026-12-03\. Already recorded: 179 lbs; saving replaces it\. From Chin-up: 182$/)).toBeTruthy();
});

it('ticks a new date with one weight, and leaves conflicts and recorded dates unticked', async () => {
  show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  expect(checked(/^Save 180 lbs/)).toBe(true);
  expect(checked(/^Save 181 lbs/)).toBe(false);
  expect(checked(/^Save 183 lbs/)).toBe(false);
  expect(checked(/^Save 182 lbs/)).toBe(false);
  expect(screen.getByRole('button', { name: 'Save 1 weigh-in' })).toBeTruthy();
});

it('ticking one weight of a conflict unticks the other', async () => {
  show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  fireEvent.press(box(/^Save 181 lbs/));
  expect(checked(/^Save 181 lbs/)).toBe(true);
  fireEvent.press(box(/^Save 183 lbs/));
  expect(checked(/^Save 183 lbs/)).toBe(true);
  expect(checked(/^Save 181 lbs/)).toBe(false);
  // Each of the date's weights says which one is ticked (#3211 usability test).
  expect(box(/^Save 183 lbs for 2026-12-02\. Conflict: this is the weight saved for this date\./)).toBeTruthy();
  expect(box(/^Save 181 lbs for 2026-12-02\. Conflict: another weight on this date is ticked to save instead\./)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save 2 weigh-ins' })).toBeTruthy();
});

it('saves only the ticked weigh-ins in one request, says how many, and has the findings read again', async () => {
  const onSaved = show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  fireEvent.press(box(/^Save 183 lbs/));
  expect(batches()).toHaveLength(0);
  fireEvent.press(screen.getByRole('button', { name: 'Save 2 weigh-ins' }));
  expect(await screen.findByText('Saved 2 weigh-ins: 180 lbs for 2026-12-01; 183 lbs for 2026-12-02.')).toBeTruthy();
  expect(batches()).toHaveLength(1);
  expect(JSON.parse(String((batches()[0][1] as RequestInit).body))).toEqual({
    entries: [
      { date: '2026-12-01', weight: 180, unit: 'lbs' },
      { date: '2026-12-02', weight: 183, unit: 'lbs' },
    ],
  });
  expect(onSaved).toHaveBeenCalledTimes(1);
  // Back to the button, to look again.
  expect(screen.getByRole('button', { name: 'Find weigh-ins in my notes' })).toBeTruthy();
});

it('saves nothing on Cancel', async () => {
  const onSaved = show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText('2026-12-01: 180 lbs')).toBeNull();
  expect(screen.getByRole('button', { name: 'Find weigh-ins in my notes' })).toBeTruthy();
  expect(batches()).toHaveLength(0);
  expect(onSaved).not.toHaveBeenCalled();
});

it('says when no weigh-ins are found, and how notes are read', async () => {
  found = [];
  show();
  find();
  expect(
    await screen.findByText('No weigh-ins found in your notes. Only notes on bodyweight lifts that start with a weight are read.'),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Save / })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('button', { name: 'Find weigh-ins in my notes' })).toBeTruthy();
});

it('says when reading the notes failed, and reads them again on the next press', async () => {
  reading = 'offline';
  show();
  find();
  expect(await screen.findByText('Reading your notes failed. Try again in a moment.')).toBeTruthy();
  reading = 'ok';
  find();
  expect(await screen.findByText('2026-12-01: 180 lbs')).toBeTruthy();
  expect(screen.queryByText('Reading your notes failed. Try again in a moment.')).toBeNull();
});

it('says when saving failed, keeps the ticks, and saves on the next press', async () => {
  saving = 'offline';
  const onSaved = show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  fireEvent.press(screen.getByRole('button', { name: 'Save 1 weigh-in' }));
  expect(await screen.findByText('Saving the weigh-ins failed. Try again in a moment.')).toBeTruthy();
  expect(checked(/^Save 180 lbs/)).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  saving = 'ok';
  fireEvent.press(screen.getByRole('button', { name: 'Save 1 weigh-in' }));
  expect(await screen.findByText('Saved 1 weigh-in: 180 lbs for 2026-12-01.')).toBeTruthy();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
});

it('shows the API’s own reason when it refuses a weigh-in', async () => {
  saving = 'refused';
  show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  fireEvent.press(screen.getByRole('button', { name: 'Save 1 weigh-in' }));
  expect(await screen.findByText('entries[0]: weight must be at most 1000 lbs.')).toBeTruthy();
});

// #3336 review: a found list is a reading of the weigh-ins at that moment. A date it shows as new may
// have a weigh-in once the tab is left or one is saved above it, and Save would replace that unannounced.
it.each([
  ['the tab is left', false, 0],
  ['a weigh-in is saved elsewhere on the screen', true, 1],
])('drops a found list when %s, so Find reads again', async (_when, active, weighInsSaved) => {
  const onSaved = show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  screen.rerender(tree(onSaved, active, weighInsSaved));
  expect(screen.queryByText('2026-12-01: 180 lbs')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Save \d weigh-in/ })).toBeNull();
  screen.rerender(tree(onSaved, true, weighInsSaved));
  find();
  expect(await screen.findByText('2026-12-01: 180 lbs')).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/body-weight/note-candidates'))).toHaveLength(2);
});

it('takes a dropped list’s failed save with it, and keeps a failed read', async () => {
  saving = 'offline';
  const onSaved = show();
  find();
  await screen.findByText('2026-12-01: 180 lbs');
  fireEvent.press(screen.getByRole('button', { name: 'Save 1 weigh-in' }));
  expect(await screen.findByText('Saving the weigh-ins failed. Try again in a moment.')).toBeTruthy();
  screen.rerender(tree(onSaved, false, 0));
  expect(screen.queryByText('Saving the weigh-ins failed. Try again in a moment.')).toBeNull();
  screen.rerender(tree(onSaved, true, 0));
  reading = 'offline';
  find();
  expect(await screen.findByText('Reading your notes failed. Try again in a moment.')).toBeTruthy();
  screen.rerender(tree(onSaved, false, 0));
  expect(screen.getByText('Reading your notes failed. Try again in a moment.')).toBeTruthy();
});
