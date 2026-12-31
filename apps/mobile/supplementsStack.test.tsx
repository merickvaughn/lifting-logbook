import { localToday } from '@lifting-logbook/core';
import type { Stack } from '@lifting-logbook/view-models/supplements';
import type { SupplementAsOfResponse, SupplementChange } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import SupplementsScreen from './app/(authed)/supplements';
import SupplementDetailScreen from './app/(authed)/supplements/[itemId]';
import SupplementFormScreen from './app/(authed)/supplements/form';
import SupplementHistoryScreen from './app/(authed)/supplements/history';
import RootLayout from './app/_layout';
import { dose, item, STACK } from '../../packages/view-models/src/supplementsTestStack.test-support';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/supplements': SupplementsScreen,
  '(authed)/supplements/[itemId]': SupplementDetailScreen,
  '(authed)/supplements/form': SupplementFormScreen,
  '(authed)/supplements/history': SupplementHistoryScreen,
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = global.fetch;

type Call = { method: string; path: string; body: unknown };
let stack: Stack;
let calls: Call[];
/** A path (without its query) and method that answer with an error. */
let failing: Set<string>;
let changes: SupplementChange[];
let asOf: SupplementAsOfResponse;

const today = localToday();
const writes = () => calls.filter((c) => c.method !== 'GET');
const reads = () => calls.filter((c) => c.method === 'GET' && /\/supplements$/.test(c.path)).length;

beforeEach(() => {
  resetClerk();
  stack = STACK;
  calls = [];
  failing = new Set();
  changes = [];
  asOf = { items: STACK.items, dayTypes: STACK.dayTypes, firstChangeDate: '2026-01-05', anomalies: [] };
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = new URL(String(input).replace('/v1/', '/'));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    const key = `${method} ${url.pathname}`;
    if ([...failing].some((f) => key.endsWith(f))) return json({ code: 'internal-error', message: 'x' }, 500);
    if (url.pathname.endsWith('/supplements/changes')) {
      const before = Number(url.searchParams.get('beforeSeq') ?? Infinity);
      const limit = Number(url.searchParams.get('limit') ?? 200);
      return json(changes.filter((c) => c.seq < before).sort((a, b) => b.seq - a.seq).slice(0, limit));
    }
    if (url.pathname.includes('/supplements/as-of/')) return json(asOf);
    if (method === 'POST' && url.pathname.endsWith('/supplements/mixes')) return json({ ...stack, id: 'new-mix' }, 201);
    return json(stack);
  }) as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function openEditStack() {
  const router = renderRouter(ROUTES, { initialUrl: '/supplements' });
  fireEvent.press(await screen.findByRole('button', { name: 'Edit stack' }));
  return router;
}

const tick = (name: RegExp) => fireEvent.press(screen.getByRole('checkbox', { name }));
const bar = () => within(screen.getByTestId('supplements-selection'));
// In Edit stack the bar stays with nothing ticked, its buttons off, so the first tick moves no row
// under the lifter's next tap (the #3382 usability run).
const expectNothingTicked = () => {
  expect(bar().getByText('Nothing ticked yet')).toBeTruthy();
  for (const name of ['Move to…', 'Combine into mix…', 'Mark active', 'Mark pending', 'Remove', 'Clear'])
    expect(bar().getByRole('button', { name }).props.accessibilityState).toEqual({ disabled: true });
};

// spec: requirement-299
describe('Edit stack on the phone (#3306)', () => {
  it('makes each row a tick box, opens Pending, and keeps a bar of what is ticked', async () => {
    await openEditStack();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(screen.getByText(/^Editing: tick items to move/)).toBeTruthy();
    // Pending opens with Edit stack, its rows ticks like the rest, with Start.
    expect(screen.getByRole('checkbox', { name: 'Select Hydrolyzed collagen peptides' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start Hydrolyzed collagen peptides' })).toBeTruthy();
    expectNothingTicked();

    tick(/^Select Nutricost Pre-X/);
    expect(bar().getByText('1 selected')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ }).props.accessibilityState).toEqual({ checked: true });
    // Creatine has a row in Pre-workout and one in Every day: two rows, one item.
    tick(/^Select Creatine monohydrate, .*pre/i);
    tick(/^Select Creatine monohydrate, .*(day|throughout)/i);
    expect(bar().getByText('3 rows selected (2 items)')).toBeTruthy();
    fireEvent.press(bar().getByRole('button', { name: 'Clear' }));
    expectNothingTicked();

    // Done leaves Edit stack: a row opens its details again.
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('checkbox', { name: /^Select/ })).toBeNull();
  });

  it('selects a whole card, and clears it on a second tap', async () => {
    await openEditStack();
    fireEvent.press(screen.getByRole('checkbox', { name: 'Select all in Every day' }));
    const daily = STACK.items.flatMap((i) => i.doses.filter((d) => ['all', 'am', 'noon', 'pm'].includes(d.slot))).length;
    expect(bar().getByText(new RegExp(`^${daily} (rows )?selected`))).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Select all in Every day' }).props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(screen.getByRole('checkbox', { name: 'Select all in Every day' }));
    expectNothingTicked();
  });

  it('starts a pending item with the lifter’s date, keeping the selection', async () => {
    await openEditStack();
    tick(/^Select Glycine/);
    fireEvent.press(screen.getByRole('button', { name: 'Start Hydrolyzed collagen peptides' }));
    expect(await screen.findByText('Started Hydrolyzed collagen peptides.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'POST', path: `/supplements/items/status?today=${today}`, body: { itemIds: ['collagen'], status: 'active' } },
    ]);
    expect(bar().getByText('1 selected')).toBeTruthy();
  });

  it('marks the ticked items active or pending, then clears the selection', async () => {
    await openEditStack();
    tick(/^Select Fish oil/);
    tick(/^Select Glycine/);
    fireEvent.press(bar().getByRole('button', { name: 'Mark pending' }));
    expect(await screen.findByText('Marked 2 items pending.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'POST', path: `/supplements/items/status?today=${today}`, body: { itemIds: ['fish-oil', 'glycine'], status: 'pending' } },
    ]);
    expectNothingTicked();
    // The list read the stack again.
    await waitFor(() => expect(reads()).toBe(2));
  });

  it('removes only on a second tap, for the same selection', async () => {
    await openEditStack();
    tick(/^Select Fish oil/);
    fireEvent.press(bar().getByRole('button', { name: 'Remove' }));
    expect(bar().getByText('Tap Remove again to remove 1 item.')).toBeTruthy();
    expect(writes()).toEqual([]);
    // Changing the selection asks again.
    tick(/^Select Glycine/);
    fireEvent.press(bar().getByRole('button', { name: 'Remove' }));
    expect(writes()).toEqual([]);
    fireEvent.press(bar().getByRole('button', { name: 'Tap again to remove 2 items' }));
    expect(await screen.findByText('Removed 2 items.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'POST', path: `/supplements/items/remove?today=${today}`, body: { itemIds: ['fish-oil', 'glycine'] } },
    ]);
  });

  it('keeps the selection, logs and reads the stack again when a write fails', async () => {
    failing.add('POST /supplements/items/status');
    await openEditStack();
    tick(/^Select Fish oil/);
    fireEvent.press(bar().getByRole('button', { name: 'Mark pending' }));
    expect(await screen.findByText('Couldn’t confirm that saved. Check the list, then try again.')).toBeTruthy();
    // A lost response can hide a write that went through, so the list reads the stack again.
    await waitFor(() => expect(reads()).toBe(2));
    expect(bar().getByText('1 selected')).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[supplements] bulkStatus failed', { status: 'pending', items: 1 }, expect.anything());
  });

  it('says to check the list when a failed write went through after all, unticking its rows', async () => {
    failing.add('POST /supplements/items/status');
    const answer = global.fetch;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
      // The status was saved, but its answer was lost: the stack read after it has Fish oil pending.
      if (init?.method === 'POST' && String(input).includes('/supplements/items/status'))
        stack = { ...STACK, items: STACK.items.map((i) => (i.id === 'fish-oil' ? { ...i, status: 'pending' as const } : i)) };
      return answer(input as RequestInfo, init);
    }) as typeof fetch;
    await openEditStack();
    tick(/^Select Fish oil/);
    fireEvent.press(bar().getByRole('button', { name: 'Mark pending' }));
    expect(await screen.findByText('Couldn’t confirm that saved. Check the list, then try again.')).toBeTruthy();
    await waitFor(() => expect(bar().queryByText(/selected/) === null).toBe(true));
    expect(bar().getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('sends one write for two quick taps', async () => {
    await openEditStack();
    tick(/^Select Fish oil/);
    const mark = bar().getByRole('button', { name: 'Mark active' });
    // Both taps before React renders the disabled button, as a quick double tap lands.
    act(() => {
      fireEvent.press(mark);
      fireEvent.press(mark);
    });
    expect(await screen.findByText('Marked 1 item active.')).toBeTruthy();
    expect(writes()).toHaveLength(1);
  });
});

// spec: requirement-299
describe('Move and Combine on the phone (#3306)', () => {
  it('moves only the ticked rows’ doses, asking for a day type for a workout slot', async () => {
    await openEditStack();
    tick(/^Select Creatine monohydrate, .*(day|throughout)/i);
    fireEvent.press(bar().getByRole('button', { name: 'Move to…' }));
    expect(await screen.findByTestId('supplements-move')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Move 1 row' })).toBeTruthy();
    // Slot starts where the row is.
    expect(screen.getByRole('button', { name: 'Slot: Every day · throughout the day' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Slot: Every day · throughout the day' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Workout · post-workout' }));
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(screen.getByText('Pick at least one day type for Workout · post-workout.')).toBeTruthy();
    expect(writes()).toEqual([]);
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Lift day' }));
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Moved 1 row.')).toBeTruthy();
    expect(screen.queryByTestId('supplements-move')).toBeNull();
    expect(writes()).toEqual([
      {
        method: 'POST',
        path: `/supplements/doses/move?today=${today}`,
        body: { itemIds: ['creatine'], doses: [{ itemId: 'creatine', index: 1, slot: 'all' }], to: 'post', dayTypes: ['lift'] },
      },
    ]);
  });

  it('keeps Move open with the web’s message when the move fails, and Cancel keeps the selection', async () => {
    failing.add('POST /supplements/doses/move');
    await openEditStack();
    tick(/^Select Fish oil/);
    fireEvent.press(bar().getByRole('button', { name: 'Move to…' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Couldn’t move them. Nothing was changed; your choices are still here, so try again.')).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[supplements] bulkMove failed', { rows: 1, to: 'am' }, expect.anything());
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('supplements-move')).toBeNull();
    expect(bar().getByText('1 selected')).toBeTruthy();
  });

  it('combines ticked items into a new mix, named, taking the chosen item’s doses', async () => {
    await openEditStack();
    tick(/^Select Fish oil/);
    tick(/^Select Glycine/);
    fireEvent.press(bar().getByRole('button', { name: 'Combine into mix…' }));
    expect(await screen.findByRole('header', { name: 'Combine into a mix' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Combine' }));
    expect(screen.getByText('Give the mix a name.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Mix name'), 'Morning mix');
    fireEvent.press(screen.getByRole('radio', { name: 'Glycine — Every day · morning' }));
    fireEvent.press(screen.getByRole('button', { name: 'Combine' }));
    expect(await screen.findByText('Combined 2 items into a mix.')).toBeTruthy();
    expect(writes()).toEqual([
      { method: 'POST', path: `/supplements/mixes?today=${today}`, body: { name: 'Morning mix', itemIds: ['glycine', 'fish-oil'] } },
    ]);
  });

  it('adds a lone item to the mix on the list, and says what to do with nothing to combine', async () => {
    stack = {
      ...STACK,
      items: [
        ...STACK.items,
        item('mix', 'Night mix', { parts: [{ itemId: 'zma', name: 'ZMA', ingredients: [] }], doses: [dose('pm', '1 scoop')] }),
      ],
    };
    await openEditStack();
    tick(/^Select Ashwagandha/);
    fireEvent.press(bar().getByRole('button', { name: 'Combine into mix…' }));
    expect(await screen.findByRole('header', { name: 'Add to Night mix' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add to Night mix' }));
    expect(await screen.findByText('Added Ashwagandha to Night mix.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'POST', path: `/supplements/mixes/mix/parts?today=${today}`, body: { itemIds: ['ashwagandha'] } }]);

    // A mix ticked alone has nothing to combine.
    tick(/^Select Night mix/);
    fireEvent.press(bar().getByRole('button', { name: 'Combine into mix…' }));
    expect(await screen.findByText(/^Tick a second item to combine with Night mix\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Combine' }).props.accessibilityState).toEqual({ disabled: true });
  });

  it('says to check the list when a combine fails, and reads the stack again', async () => {
    failing.add('POST /supplements/mixes');
    await openEditStack();
    tick(/^Select Fish oil/);
    tick(/^Select Glycine/);
    fireEvent.press(bar().getByRole('button', { name: 'Combine into mix…' }));
    fireEvent.changeText(await screen.findByLabelText('Mix name'), 'Morning mix');
    fireEvent.press(screen.getByRole('button', { name: 'Combine' }));
    expect(await screen.findByText('Couldn’t combine them. The name is still here; check the list, then try again.')).toBeTruthy();
    expect(screen.getByLabelText('Mix name').props.value).toBe('Morning mix');
    await waitFor(() => expect(reads()).toBe(2));
    expect(console.warn).toHaveBeenCalledWith('[supplements] combine failed', { items: 2, toMix: 0 }, expect.anything());
  });

  it('closes Combine and says so on the list when its failed write went through after all', async () => {
    failing.add('POST /supplements/mixes');
    const answer = global.fetch;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
      // The mix was made, but its answer was lost: the stack read after it has the mix instead.
      if (init?.method === 'POST' && String(input).includes('/supplements/mixes'))
        stack = {
          ...STACK,
          items: [
            ...STACK.items.filter((i) => i.id !== 'fish-oil' && i.id !== 'glycine'),
            item('mix', 'Morning mix', { parts: [{ itemId: 'glycine', name: 'Glycine', ingredients: [] }], doses: [dose('am', '1 scoop')] }),
          ],
        };
      return answer(input as RequestInfo, init);
    }) as typeof fetch;
    await openEditStack();
    tick(/^Select Fish oil/);
    tick(/^Select Glycine/);
    fireEvent.press(bar().getByRole('button', { name: 'Combine into mix…' }));
    fireEvent.changeText(await screen.findByLabelText('Mix name'), 'Morning mix');
    fireEvent.press(screen.getByRole('button', { name: 'Combine' }));
    expect(
      await screen.findByText('That may have saved after all: the ticked items changed. Check the list.'),
    ).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Combine into a mix' })).toBeNull();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('closes Combine when a failed add to a ticked mix went through, though the mix stays ticked', async () => {
    const night = item('mix', 'Night mix', { parts: [{ itemId: 'zma', name: 'ZMA', ingredients: [] }], doses: [dose('pm', '1 scoop')] });
    stack = { ...STACK, items: [...STACK.items, night] };
    failing.add('POST /supplements/mixes/mix/parts');
    const answer = global.fetch;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
      // Ashwagandha joined, but the answer was lost: the mix keeps its id, doses and status.
      if (init?.method === 'POST' && String(input).includes('/supplements/mixes/mix/parts'))
        stack = {
          ...STACK,
          items: [
            ...STACK.items.filter((i) => i.id !== 'ashwagandha'),
            { ...night, parts: [...(night.parts ?? []), { itemId: 'ashwagandha', name: 'Ashwagandha', ingredients: [] }] },
          ],
        };
      return answer(input as RequestInfo, init);
    }) as typeof fetch;
    await openEditStack();
    tick(/^Select Night mix/);
    tick(/^Select Ashwagandha/);
    fireEvent.press(bar().getByRole('button', { name: 'Combine into mix…' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Add to Night mix' }));
    expect(
      await screen.findByText('That may have saved after all: the ticked items changed. Check the list.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('supplements-combine')).toBeNull();
    expect(bar().getByText('1 selected')).toBeTruthy();
  });
});

const removal = (seq: number, date: string, it: ReturnType<typeof item>): SupplementChange => ({ type: 'removed', seq, date, item: it });

// spec: requirement-299
describe('History on the phone (#3306)', () => {
  it('opens from the list at today, with the stack then and the changes newest first', async () => {
    changes = [
      { type: 'added', seq: 1, date: '2026-01-05', item: item('zinc', 'Zinc'), note: 'Imported from Supplements' },
      removal(2, '2026-01-06', item('zinc', 'Zinc')),
      { type: 'started', seq: 3, date: '2026-01-07', itemId: 'collagen' },
    ];
    const router = renderRouter(ROUTES, { initialUrl: '/supplements' });
    fireEvent.press(await screen.findByRole('button', { name: 'History' }));
    expect(await screen.findByTestId('supplement-history-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements/history');
    expect(await screen.findByText(/items active at the end of/)).toBeTruthy();
    expect(calls.some((c) => c.path === `/supplements/as-of/${today}`)).toBe(true);
    const rows = await screen.findAllByText(/^(Added|Removed|Started) /);
    expect(rows.map((r) => r.props.children[0].props.children)).toEqual(['Started', 'Removed', 'Added']);
    expect(screen.getByText('Imported from Supplements')).toBeTruthy();
    // Zinc is gone and nothing undid it.
    expect(screen.getByRole('button', { name: 'Restore Zinc' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show earlier changes' })).toBeNull();
  });

  it('shows the stack at the end of a typed date, saying when history starts', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements/history' });
    const field = await screen.findByLabelText('Date');
    fireEvent.changeText(field, '2026-01-0');
    fireEvent.changeText(field, '2025-12-31');
    expect(await screen.findByText(/History starts on Jan 5, 2026\./)).toBeTruthy();
    expect(calls.filter((c) => c.path.includes('/as-of/')).map((c) => c.path)).toEqual([`/supplements/as-of/${today}`, '/supplements/as-of/2025-12-31']);
  });

  it('restores a removed item, and the list says so', async () => {
    changes = [removal(5, '2026-01-06', item('zinc', 'Zinc'))];
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    fireEvent.press(await screen.findByRole('button', { name: 'History' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Restore Zinc' }));
    expect(await screen.findByText('Restored Zinc.')).toBeTruthy();
    expect(writes()).toEqual([{ method: 'POST', path: `/supplements/items/zinc/restore?today=${today}`, body: undefined }]);
    act(() => appRouter.back());
    expect(await screen.findByTestId('supplements-done')).toHaveTextContent('Restored Zinc.');
  });

  it('says when a restore fails, and logs it', async () => {
    failing.add('POST /supplements/items/zinc/restore');
    changes = [removal(5, '2026-01-06', item('zinc', 'Zinc'))];
    renderRouter(ROUTES, { initialUrl: '/supplements/history' });
    fireEvent.press(await screen.findByRole('button', { name: 'Restore Zinc' }));
    expect(await screen.findByText('Couldn’t restore Zinc. Try again in a moment.')).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[supplements] restoreItem failed', { itemId: 'zinc' }, expect.anything());
  });

  it('keeps the log without an error when only its re-read after a restore fails', async () => {
    changes = [removal(5, '2026-01-06', item('zinc', 'Zinc'))];
    renderRouter(ROUTES, { initialUrl: '/supplements/history' });
    fireEvent.press(await screen.findByRole('button', { name: 'Restore Zinc' }));
    failing.add('GET /supplements/changes');
    expect(await screen.findByText('Restored Zinc.')).toBeTruthy();
    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('[supplements] historyLoad failed', { part: 'changes' }, expect.anything()));
    expect(screen.queryByText(/Couldn’t load the history/)).toBeNull();
    expect(screen.getByText(/^Removed /)).toBeTruthy();
  });

  it('loads earlier changes a page at a time', async () => {
    changes = Array.from({ length: 201 }, (_, n) => ({ type: 'started' as const, seq: n + 1, date: '2026-01-07', itemId: 'collagen' }));
    renderRouter(ROUTES, { initialUrl: '/supplements/history' });
    fireEvent.press(await screen.findByRole('button', { name: 'Show earlier changes' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /earlier changes/ }) === null).toBe(true));
    expect(calls.filter((c) => c.path.includes('/changes')).map((c) => c.path)).toEqual([
      '/supplements/changes?limit=200',
      '/supplements/changes?beforeSeq=2&limit=200',
    ]);
    expect(screen.getAllByText(/^Started/)).toHaveLength(201);
  });

  it('says when the history can’t be read', async () => {
    failing.add('GET /supplements/changes');
    renderRouter(ROUTES, { initialUrl: '/supplements/history' });
    expect(await screen.findByText('Couldn’t load the history. Go back and try again in a moment.')).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[supplements] historyLoad failed', { part: 'changes' }, expect.anything());
  });

  it('opens at the day a `?history=` link names, from the list', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/supplements?history=2026-03-02' });
    expect(await screen.findByTestId('supplement-history-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements/history');
    expect(screen.getByLabelText('Date').props.value).toBe('2026-03-02');
    await waitFor(() => expect(calls.some((c) => c.path === '/supplements/as-of/2026-03-02')).toBe(true));
    // Back goes to the list, which doesn't open History again.
    act(() => appRouter.back());
    expect(await screen.findByRole('button', { name: 'Edit stack' })).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements');
    expect(router.getSearchParams()).toEqual({});
  });
});
