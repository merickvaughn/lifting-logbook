import { localToday } from '@lifting-logbook/core';
import type { FocusBlockResponse, PhaseStretchResponse } from '@lifting-logbook/types';
import { PHASE_SUGGESTION_DAYS_LIMITS } from '@lifting-logbook/types/values';
import { PHASE_BLOCKS_TIMEOUT_MS } from '@lifting-logbook/view-models/phaseFocus';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import PhasesScreen from './app/(authed)/settings/phases';
import { dateKeyboard } from './lib/dateKeyboard';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/settings/phases': PhasesScreen,
};

const stretch = (setting: 'diet' | 'training', phase: string, startDate: string, endDate: string | null): PhaseStretchResponse =>
  ({ id: `${setting}-${phase}-${startDate}`, setting, phase, startDate, endDate, createdAt: '2026-01-01T00:00:00.000Z' }) as PhaseStretchResponse;

/** A date `days` from today, `YYYY-MM-DD`. */
const fromToday = (days: number) => {
  const d = new Date(`${localToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

let stretches: PhaseStretchResponse[];
let blocks: FocusBlockResponse[];
/** What the next phase write answers: the saved stretch (default), an overlap, or an error status. */
let nextWrite: { conflict: string } | { status: number; message?: string } | null;
let blocksHang: boolean;
let settingsFail: boolean;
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
  stretches = [stretch('diet', 'cut', '2026-01-05', '2026-03-31'), stretch('training', 'hypertrophy', '2026-01-05', null)];
  blocks = [];
  nextWrite = null;
  blocksHang = false;
  settingsFail = false;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/users/me/settings')) {
      if (method === 'PATCH') return json({ phaseSuggestionDays: JSON.parse(String(init?.body)).phaseSuggestionDays ?? 14 });
      return settingsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json({ phaseSuggestionDays: 14, unit: 'lbs' });
    }
    if (url.endsWith('/phases') && method === 'GET') return json(stretches);
    if (/\/phases(\/[^/]+)?$/.test(url) && method !== 'GET') {
      const write = nextWrite;
      nextWrite = null;
      if (write && 'conflict' in write) return json({ code: 'conflict', message: write.conflict }, 409);
      if (write) return json({ code: 'x', message: write.message ?? 'x' }, write.status);
      if (method === 'DELETE') {
        const id = decodeURIComponent(url.split('/').pop() ?? '');
        stretches = stretches.filter((s) => s.id !== id);
        return new Response(null, { status: 204 });
      }
      const body = JSON.parse(String(init?.body));
      if (method === 'POST') {
        const saved = stretch(body.setting, body.phase, body.startDate, body.endDate ?? null);
        // An add ends the open stretch of its setting that started before it, the day before (#1562).
        stretches = stretches.map((s) =>
          s.setting === saved.setting && s.endDate === null && s.startDate < saved.startDate ? { ...s, endDate: fromDayBefore(saved.startDate) } : s,
        );
        stretches = [...stretches, saved];
        return json(saved, 201);
      }
      const id = decodeURIComponent(url.split('/').pop() ?? '');
      const was = stretches.find((s) => s.id === id);
      const saved = { ...was, ...body, id } as PhaseStretchResponse;
      stretches = stretches.map((s) => (s.id === id ? saved : s));
      return json(saved);
    }
    if (url.includes('/focus/blocks') && method === 'GET') return blocksHang ? new Promise<Response>(() => {}) : json(blocks);
    if (url.includes('/focus/blocks') && method === 'POST') {
      const body = JSON.parse(String(init?.body));
      return json({ ...body, id: 'block-1', series: 'block-1' }, 201);
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

function fromDayBefore(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

async function open() {
  renderRouter(ROUTES, { initialUrl: '/settings/phases' });
  return screen.findByTestId('phases-diet');
}

/** Chooses `label` in a card's phase list. */
function choose(card: ReturnType<typeof within>, setting: string, label: string) {
  fireEvent.press(card.getByRole('button', { name: new RegExp(`^${setting}:`) }));
  fireEvent.press(screen.getByRole('radio', { name: label }));
}

// spec: requirement-300
describe('Settings → Phases (#3166)', () => {
  it('lists each setting’s phases newest first, with their dates', async () => {
    stretches.push(stretch('diet', 'bulk', '2026-04-01', null));
    const diet = within(await open());
    const lines = diet.getAllByText(/ onward$| to /).map((n) => n.props.children);
    expect(lines).toEqual(['Apr 1, 2026 onward', 'Jan 5, 2026 to Mar 31, 2026']);
    expect(within(screen.getByTestId('phases-training')).getByText('Hypertrophy')).toBeTruthy();
  });

  it('adds a phase through the API and says which open phase it ended', async () => {
    stretches = [stretch('diet', 'cut', '2026-01-05', null)];
    const diet = within(await open());
    fireEvent.press(diet.getByRole('button', { name: 'Add diet phase' }));
    choose(diet, 'Diet phase', 'Bulk');
    fireEvent.changeText(diet.getByLabelText('Start date (YYYY-MM-DD)'), '2026-04-01');
    fireEvent.press(diet.getByRole('button', { name: 'Save diet phase' }));
    expect(await diet.findByText('Saved Bulk, Apr 1, 2026 onward. Cut now ends Mar 31, 2026.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'POST', path: '/phases', body: { setting: 'diet', phase: 'bulk', startDate: '2026-04-01', endDate: null } }]);
    expect(diet.getAllByText(/ onward$| to /).map((n) => n.props.children)).toEqual(['Apr 1, 2026 onward', 'Jan 5, 2026 to Mar 31, 2026']);
  });

  it('checks the draft before sending anything', async () => {
    const diet = within(await open());
    fireEvent.press(diet.getByRole('button', { name: 'Add diet phase' }));
    fireEvent.press(diet.getByRole('button', { name: 'Save diet phase' }));
    expect(diet.getByText('Choose a diet phase.')).toBeTruthy();
    choose(diet, 'Diet phase', 'Bulk');
    fireEvent.changeText(diet.getByLabelText('Start date (YYYY-MM-DD)'), '2026-04-01');
    fireEvent.changeText(diet.getByLabelText('End date (leave blank if it’s still going)'), '2026-03-01');
    fireEvent.press(diet.getByRole('button', { name: 'Save diet phase' }));
    expect(diet.getByText('The end date can’t be before the start date.')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('edits a phase with PATCH', async () => {
    const diet = within(await open());
    fireEvent.press(diet.getByRole('button', { name: 'Edit Cut, Jan 5, 2026 to Mar 31, 2026' }));
    // The form says it edits, and the dates take the keyboard with digits and a hyphen (usability run).
    expect(diet.getByRole('header', { name: 'Edit diet phase' })).toBeTruthy();
    expect(diet.getByLabelText('End date (leave blank if it’s still going)').props.keyboardType).toBe(dateKeyboard());
    fireEvent.changeText(diet.getByLabelText('End date (leave blank if it’s still going)'), '2026-02-28');
    fireEvent.press(diet.getByRole('button', { name: 'Save diet phase' }));
    expect(await diet.findByText('Saved Cut, Jan 5, 2026 to Feb 28, 2026.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'PATCH', path: '/phases/diet-cut-2026-01-05', body: { phase: 'cut', startDate: '2026-01-05', endDate: '2026-02-28' } },
    ]);
  });

  it('names the phase in the way when the API refuses an overlap', async () => {
    const diet = within(await open());
    fireEvent.press(diet.getByRole('button', { name: 'Add diet phase' }));
    choose(diet, 'Diet phase', 'Bulk');
    fireEvent.changeText(diet.getByLabelText('Start date (YYYY-MM-DD)'), '2026-02-01');
    fireEvent.changeText(diet.getByLabelText('End date (leave blank if it’s still going)'), '2026-02-15');
    nextWrite = { conflict: 'Overlaps another diet phase' };
    fireEvent.press(diet.getByRole('button', { name: 'Save diet phase' }));
    expect(
      await diet.findByText('This overlaps Cut, Jan 5, 2026 to Mar 31, 2026. Change the dates, or edit that one first.'),
    ).toBeTruthy();
  });

  it('asks before deleting, and Keep it deletes nothing', async () => {
    const diet = within(await open());
    fireEvent.press(diet.getByRole('button', { name: 'Delete Cut, Jan 5, 2026 to Mar 31, 2026' }));
    // Only the two answers show while it asks, so they fit one row (usability run).
    expect(diet.queryByRole('button', { name: 'Edit Cut, Jan 5, 2026 to Mar 31, 2026' })).toBeNull();
    fireEvent.press(diet.getByRole('button', { name: 'Keep it' }));
    expect(writes()).toEqual([]);
    fireEvent.press(diet.getByRole('button', { name: 'Delete Cut, Jan 5, 2026 to Mar 31, 2026' }));
    fireEvent.press(diet.getByRole('button', { name: 'Yes, delete Cut, Jan 5, 2026 to Mar 31, 2026' }));
    expect(await diet.findByText('Deleted Cut, Jan 5, 2026 to Mar 31, 2026.')).toBeTruthy();
    expect(diet.getByText('No diet phases yet.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'DELETE', path: '/phases/diet-cut-2026-01-05', body: undefined }]);
  });

  describe('the focus-block offer (#2478)', () => {
    async function saveStrength() {
      stretches = [];
      const training = within(await screen.findByTestId('phases-training'));
      fireEvent.press(training.getByRole('button', { name: 'Add training phase' }));
      choose(training, 'Training phase', 'Strength');
      fireEvent.changeText(training.getByLabelText('Start date (YYYY-MM-DD)'), fromToday(7));
      fireEvent.press(training.getByRole('button', { name: 'Save training phase' }));
      return within(await screen.findByTestId('phase-focus-offer'));
    }

    it('offers the block a saved training phase suggests, and Start creates it once', async () => {
      renderRouter(ROUTES, { initialUrl: '/settings/phases' });
      const offer = await saveStrength();
      expect(offer.getByText('Also start a Maximal strength focus block from this phase’s start?')).toBeTruthy();
      fireEvent.press(offer.getByRole('button', { name: 'Start focus block' }));
      expect(await screen.findByText(/^Added the Maximal strength focus block, /)).toBeTruthy();
      const creates = writes().filter((w) => w.path === '/focus/blocks');
      expect(creates).toHaveLength(1);
      expect(creates[0]?.body).toMatchObject({ area: 'Maximal strength', start: fromToday(7) });
      const [, init] = jest.mocked(global.fetch).mock.calls.find(([url, i]) => String(url).includes('/focus/blocks') && i?.method === 'POST') ?? [];
      expect(new Headers(init?.headers).get('Idempotency-Key')).toBeTruthy();
      expect(screen.queryByTestId('phase-focus-offer')).toBeNull();
    });

    it('opens See it on Focus work in the app, and reads the phases again on coming back (#3271 review, #3377)', async () => {
      jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
      const router = renderRouter({ ...ROUTES, '(authed)/programs/focus': () => null }, { initialUrl: '/settings/phases' });
      const offer = await saveStrength();
      fireEvent.press(offer.getByRole('button', { name: 'Start focus block' }));
      const training = within(screen.getByTestId('phases-training'));
      fireEvent.press(await training.findByRole('button', { name: 'See it on Focus work' }));
      expect(router.getPathname()).toBe('/programs/focus');
      expect(router.getSearchParams()).toEqual({ block: 'block-1' });
      expect(Linking.openURL).not.toHaveBeenCalled();
      // On Focus work the lifter changes the phases, then comes back.
      stretches = [stretch('training', 'hypertrophy', '2026-02-01', null)];
      act(() => appRouter.back());
      expect(await within(screen.getByTestId('phases-training')).findByText(/Hypertrophy/)).toBeTruthy();
      expect(within(screen.getByTestId('phases-training')).queryByText(/^Strength, /)).toBeNull();
    });

    it('creates nothing on Not now', async () => {
      renderRouter(ROUTES, { initialUrl: '/settings/phases' });
      const offer = await saveStrength();
      fireEvent.press(offer.getByRole('button', { name: 'Not now' }));
      expect(screen.queryByTestId('phase-focus-offer')).toBeNull();
      expect(writes().filter((w) => w.path === '/focus/blocks')).toEqual([]);
    });

    it('gives up on a slow focus-block read and still saves the phase', async () => {
      blocksHang = true;
      stretches = [];
      renderRouter(ROUTES, { initialUrl: '/settings/phases' });
      const training = within(await screen.findByTestId('phases-training'));
      fireEvent.press(training.getByRole('button', { name: 'Add training phase' }));
      choose(training, 'Training phase', 'Strength');
      fireEvent.changeText(training.getByLabelText('Start date (YYYY-MM-DD)'), fromToday(7));
      // The read never answers, so the save waits out the timeout and then says nothing about blocks.
      // Fake timers run the timeout at once, so the test doesn't sit out 3 s of real time (#3271 review).
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
      try {
        fireEvent.press(training.getByRole('button', { name: 'Save training phase' }));
        await act(async () => {
          await jest.advanceTimersByTimeAsync(PHASE_BLOCKS_TIMEOUT_MS);
        });
      } finally {
        jest.useRealTimers();
      }
      expect(await training.findByText(/^Saved Strength, /)).toBeTruthy();
      expect(screen.queryByTestId('phase-focus-offer')).toBeNull();
    });
  });

  describe('the focus-block suggestion lead time', () => {
    const { MIN, MAX } = PHASE_SUGGESTION_DAYS_LIMITS;

    it('saves a whole number in range, or empty for the default', async () => {
      await open();
      const card = within(screen.getByTestId('phase-suggestion-days'));
      const field = card.getByLabelText('Suggest a phase’s focus block on Focus work this many days before it starts');
      fireEvent.changeText(field, String(MAX));
      fireEvent.press(card.getByRole('button', { name: 'Save lead time' }));
      expect(await card.findByText(/^Saved at /)).toBeTruthy();
      fireEvent.changeText(field, '');
      fireEvent.press(card.getByRole('button', { name: 'Save lead time' }));
      await card.findByText(/^Saved at /);
      expect(writes()).toEqual([
        { method: 'PATCH', path: '/users/me/settings', body: { phaseSuggestionDays: MAX } },
        { method: 'PATCH', path: '/users/me/settings', body: { phaseSuggestionDays: null } },
      ]);
    });

    it('refuses anything else with the web’s message, sending nothing', async () => {
      await open();
      const card = within(screen.getByTestId('phase-suggestion-days'));
      fireEvent.changeText(card.getByLabelText(/^Suggest a phase’s focus block/), String(MAX + 1));
      fireEvent.press(card.getByRole('button', { name: 'Save lead time' }));
      expect(card.getByText(`Enter a whole number of days from ${MIN} to ${MAX}.`)).toBeTruthy();
      expect(writes()).toEqual([]);
    });

    it('leaves the phases usable when the settings can’t be read', async () => {
      settingsFail = true;
      await open();
      expect(screen.getByText(/Couldn’t load when Focus work suggests/)).toBeTruthy();
      expect(screen.queryByTestId('phase-suggestion-days')).toBeNull();
      expect(screen.getByTestId('phases-training')).toBeTruthy();
    });

    it('retries only the lead time, keeping a phase form that is open (#3271 review)', async () => {
      settingsFail = true;
      await open();
      const training = within(screen.getByTestId('phases-training'));
      fireEvent.press(training.getByRole('button', { name: 'Add training phase' }));
      fireEvent.changeText(training.getByLabelText('Start date (YYYY-MM-DD)'), '2026-05-01');
      settingsFail = false;
      fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByTestId('phase-suggestion-days')).toBeTruthy();
      expect(training.getByDisplayValue('2026-05-01')).toBeTruthy();
      expect(jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/phases'))).toHaveLength(1);
    });

    it('says a failed lead-time save plainly, not as a transport error (#3271 review)', async () => {
      await open();
      const days = within(await screen.findByTestId('phase-suggestion-days'));
      const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
      jest.mocked(global.fetch).mockImplementation((input, init) =>
        init?.method === 'PATCH' ? Promise.reject(new TypeError('Network request failed')) : answer(input, init),
      );
      fireEvent.changeText(days.getByLabelText('Suggest a phase’s focus block on Focus work this many days before it starts'), '10');
      fireEvent.press(days.getByRole('button', { name: 'Save lead time' }));
      expect(await days.findByText('Couldn’t save the suggestion lead time. Check your connection and try again.')).toBeTruthy();
      expect(days.queryByText(/Network request failed/)).toBeNull();
    });
  });
});
