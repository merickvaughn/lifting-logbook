// The focus page with the real client-api and only `fetch` faked, so these see the
// Idempotency-Key each create goes out with (#2404). FocusSetup.test.tsx fakes client-api.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreateFocusBlockRequest, FocusBlockResponse } from '@lifting-logbook/types';
import { makeBlock } from '@lifting-logbook/view-models/test-support/focusBlockFixture';
import { setAuthTokenGetter } from '@/lib/client-api';
import FocusSetup from './FocusSetup';

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({
  ...jest.requireActual('@/lib/calendarDay'),
  localToday: () => '2026-10-26',
}));

let stored: FocusBlockResponse[];
/** The key of each create sent, in order. */
let keys: (string | undefined)[];
/** What happens to the next creates: `lost` stores the block and loses the answer. */
let outcomes: ('refused' | 'lost')[];
/** The block stored for each key, which the API answers a repeated key with. */
let byKey: Map<string, FocusBlockResponse>;
/** Leaves reads of the blocks unanswered. */
let holdReads: boolean;

const ok = (body: unknown, status = 200) => ({ ok: true, status, json: async () => body });

beforeEach(() => {
  stored = [];
  keys = [];
  outcomes = [];
  byKey = new Map();
  holdReads = false;
  window.sessionStorage.clear();
  window.__PUBLIC_CONFIG__ = { apiUrl: 'http://api.test', defaultProgram: '5-3-1' };
  // A signed-out session, registered as ClerkApiInitializer does, so requests don't wait for it (#708).
  setAuthTokenGetter(async () => null);
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/focus/settings')) return ok({ sets: 9, minutes: 20 });
    if (init?.method === 'DELETE') {
      stored = stored.filter((block) => !url.includes(`/focus/blocks/${block.id}`));
      return ok(undefined, 204);
    }
    if (init?.method !== 'POST') return holdReads ? new Promise(() => undefined) : ok(stored);
    const key = (init.headers as Record<string, string>)['Idempotency-Key'];
    keys.push(key);
    const outcome = outcomes.shift();
    if (outcome === 'refused') throw new TypeError('Failed to fetch');
    const repeated = key === undefined ? undefined : byKey.get(key);
    if (repeated) return ok(repeated, 201);
    const request = JSON.parse(String(init.body)) as CreateFocusBlockRequest;
    const created = makeBlock({ ...request, id: `new-${keys.length}`, series: `new-${keys.length}`, priority: 1 });
    stored = [...stored, created];
    if (key !== undefined) byKey.set(key, created);
    if (outcome === 'lost') throw new TypeError('Failed to fetch');
    return ok(created, 201);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  delete window.__PUBLIC_CONFIG__;
});

function renderPage(prefillArea?: 'Quads') {
  render(
    <FocusSetup program="5-3-1" macrocycleNum={1} programLifts={[]} workouts={[]} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} prefillArea={prefillArea} />,
  );
}

describe('the key each focus block create carries (#2404)', () => {
  it('is the same when the lifter saves the block again after a failure, and new for the next block', async () => {
    const user = userEvent.setup();
    outcomes = ['refused'];
    renderPage('Quads');
    const draft = await screen.findByRole('region', { name: 'New Quads focus block' });
    const save = within(draft).getByRole('button', { name: 'Save focus block' });
    await user.click(save);
    await within(draft).findByRole('alert');
    await user.click(save);
    await screen.findByText(/^Saved the Quads focus block/);
    expect(keys).toEqual([expect.any(String), keys[0]]);

    const add = screen.getByRole('button', { name: '+ Add focus block' });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[2]).toEqual(expect.any(String));
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('lists a block once when it was stored without an answer and the lifter saves it again', async () => {
    const user = userEvent.setup();
    outcomes = ['lost'];
    renderPage('Quads');
    const draft = await screen.findByRole('region', { name: 'New Quads focus block' });
    const save = within(draft).getByRole('button', { name: 'Save focus block' });
    await user.click(save);
    await within(draft).findByRole('alert');
    expect(stored).toHaveLength(1);

    // The re-read after the second save never answers, so the list is what the save itself put there.
    holdReads = true;
    await user.click(save);
    await screen.findByText(/^Saved the Quads focus block/);
    expect(keys).toEqual([expect.any(String), keys[0]]);
    expect(screen.getAllByRole('button', { name: /Quads.*Monthly/ })).toHaveLength(1);
  });

  it('is new when the block a lost answer stored has been removed, so adding it again stores one', async () => {
    const user = userEvent.setup();
    outcomes = ['lost'];
    renderPage();
    const add = await screen.findByRole('button', { name: '+ Add focus block' });
    await user.click(add);
    const toggle = await screen.findByRole('button', { name: /Monthly · Oct/, expanded: false });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'Remove this focus block' }));
    await user.click(screen.getByRole('button', { name: /^Confirm remove/ }));
    await waitFor(() => expect(stored).toEqual([]));

    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await waitFor(() => expect(stored).toHaveLength(1));
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
});
