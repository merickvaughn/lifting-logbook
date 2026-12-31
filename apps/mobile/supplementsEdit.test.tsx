import type { Stack } from '@lifting-logbook/view-models/supplements';
import type { SupplementCatalogEntry, SupplementSuggestion } from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import SupplementsScreen from './app/(authed)/supplements';
import SupplementDetailScreen from './app/(authed)/supplements/[itemId]';
import SupplementFormScreen from './app/(authed)/supplements/form';
import RootLayout from './app/_layout';
import { supplementsChanged, takeSupplementsDone, UNSEEN_FOR_MS } from './lib/supplementsChanged';
import { dose, item, REFERENCE, STACK } from '../../packages/view-models/src/supplementsTestStack.test-support';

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
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = global.fetch;

const CREATINE: SupplementCatalogEntry = {
  key: 'creatine-monohydrate',
  name: 'Creatine monohydrate',
  aliases: [],
  kind: 'compound',
  keyCompound: 'Creatine',
  suggestedDose: '5 g',
  timing: 'Any time',
  suggestedSlot: 'am',
  ingredients: [{ key: 'creatine', amount: 5, unit: 'g' }],
  reference: { ...REFERENCE, typicalRange: '3–5 g' },
};

const SUGGESTION: SupplementSuggestion = {
  name: 'Beet root',
  keyCompound: 'Nitrates',
  suggestedDose: '1 scoop',
  timing: 'Before training',
  suggestedSlot: 'pre',
  typicalRange: '300–600 mg nitrate',
  ingredients: [],
  productType: '',
  sources: [{ label: 'Product label', url: 'https://example.org/label' }],
};

type Call = { method: string; path: string; body: unknown };
let stack: Stack;
let calls: Call[];
/** A path (without its query) and method that answer with an error. */
let failing: Set<string>;
let catalog: Record<string, SupplementCatalogEntry[]>;
let label: unknown;
let ai: unknown;

const writes = () => calls.filter((c) => c.method !== 'GET' && !/catalog|label-lookup|ai-suggestion/.test(c.path));

beforeEach(() => {
  resetClerk();
  stack = STACK;
  calls = [];
  failing = new Set();
  catalog = {};
  label = { status: 'none' };
  ai = { status: 'none' };
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = new URL(String(input).replace("/v1/", "/"));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    const key = `${method} ${url.pathname}`;
    if ([...failing].some((f) => key.endsWith(f))) return json({ code: 'internal-error', message: 'x' }, 500);
    if (method === 'GET' && url.pathname.endsWith('/supplements')) return json(stack);
    if (url.pathname.endsWith('/supplements/catalog')) return json(catalog[(body as { name: string }).name] ?? []);
    if (url.pathname.endsWith('/supplements/label-lookup')) return json(label);
    if (url.pathname.endsWith('/supplements/ai-suggestion')) return json(ai);
    if (url.pathname.endsWith('/supplements/items') && method === 'POST') return json({ ...stack, id: 'new' }, 201);
    return json(stack);
  }) as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const reads = () => calls.filter((c) => c.method === 'GET' && /\/supplements$/.test(c.path)).length;

async function openAdd(button: string) {
  const router = renderRouter(ROUTES, { initialUrl: '/supplements' });
  fireEvent.press(await screen.findByRole('button', { name: button }));
  expect(await screen.findByTestId('supplement-form-screen')).toBeTruthy();
  await screen.findByLabelText('Name');
  return router;
}

const typeName = (name: string) => fireEvent.changeText(screen.getByLabelText('Name'), name);

// spec: requirement-297
describe('adding a supplement on the phone (#3306)', () => {
  it('offers Add on each card, each opening the form at its preset', async () => {
    const router = await openAdd('+ Add to this day');
    expect(router.getSearchParams()).toEqual({ kind: 'add', preset: 'workout', dayType: 'lift' });
    expect(screen.getByRole('button', { name: 'Slot: Workout · pre-workout' })).toBeTruthy();
    // The day the list showed is ticked.
    expect(screen.getByRole('togglebutton', { name: 'Lift day' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByRole('togglebutton', { name: 'Rest day' }).props.accessibilityState).toEqual({ checked: false });
    act(() => appRouter.back());
    fireEvent.press(await screen.findByRole('button', { name: '+ Add daily item' }));
    expect(await screen.findByRole('button', { name: 'Slot: Every day · morning' })).toBeTruthy();
    expect(screen.getByText('None ticked = every day.')).toBeTruthy();
    act(() => appRouter.back());
    fireEvent.press(await screen.findByRole('button', { name: '+ Add a pending item' }));
    expect(await screen.findByRole('tab', { name: 'Pending', selected: true })).toBeTruthy();
  });

  it('fills the form from the shared catalog and adds the item with the lifter’s date', async () => {
    catalog['Creatine monohydrate'] = [CREATINE];
    await openAdd('+ Add daily item');
    typeName('Creatine monohydrate');
    expect(
      await screen.findByText(
        // Key compound, amount, typical range, timing and the store-search link.
        'Filled 5 fields from the shared catalog; label facts, uses and sources will be attached. Fields marked “suggested” are suggestions; change anything.',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText('Key compound · suggested').props.value).toBe('Creatine');
    expect(screen.getByLabelText('Amount · suggested').props.value).toBe('5 g');
    const before = reads();
    // What the server holds after the add, which only a read after it can show.
    stack = { ...STACK, items: [...STACK.items, item('new', 'Creatine monohydrate', { doses: [dose('am', '5 g')] })] };
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Added Creatine monohydrate.')).toBeTruthy();
    const [add] = writes();
    expect(add?.method).toBe('POST');
    expect(add?.path).toMatch(/\/supplements\/items\?today=\d{4}-\d{2}-\d{2}$/);
    expect(add?.body).toMatchObject({ name: 'Creatine monohydrate', catalogKey: 'creatine-monohydrate', keyCompound: 'Creatine' });
    // Back on the list, which read the stack again, once: the closing form doesn't read.
    expect(screen.getByTestId('supplements-screen')).toBeTruthy();
    expect((await screen.findAllByText('Creatine monohydrate')).length).toBeGreaterThan(0);
    expect(reads()).toBe(before + 1);
  });

  it('sends one add for two quick taps', async () => {
    await openAdd('+ Add daily item');
    typeName('Beta-alanine');
    const add = screen.getByRole('button', { name: 'Add' });
    // Both in one act, so no render disables the button between them.
    act(() => {
      fireEvent.press(add);
      fireEvent.press(add);
    });
    expect(await screen.findByText('Added Beta-alanine.')).toBeTruthy();
    expect(writes().filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('ticks a day type the stack has, not one a stale link names', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements/form?kind=add&preset=workout&dayType=gone' });
    await screen.findByLabelText('Name');
    const first = STACK.dayTypes[0];
    expect(screen.getByRole('togglebutton', { name: first?.name }).props.accessibilityState).toEqual({ checked: true });
    typeName('Beta-alanine');
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const body = writes()[0]?.body as { doses: { dayTypes: string[] }[] };
    expect(body.doses[0]?.dayTypes).toEqual([first?.id]);
  });

  it('checks the form before sending, with the web’s messages', async () => {
    await openAdd('+ Add to this day');
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Name is required.')).toBeTruthy();
    // The field is screens above Add, so the foot of the form says where to look, without a second alert.
    expect(screen.getByText('Name is required: add one at the top of the form.')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    typeName('Beta-alanine');
    // Typing the name clears the message, rather than raising it as an alert at the foot.
    expect(screen.queryByText('Name is required.')).toBeNull();
    expect(screen.queryByText(/^Name is required: add one/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    // A workout dose with no day type.
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Lift day' }));
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Pick at least one day type for Workout · pre-workout.')).toBeTruthy();
    expect(screen.getByText('Pick at least one.')).toBeTruthy();
    fireEvent.press(screen.getByRole('togglebutton', { name: 'Lift day' }));
    fireEvent.changeText(screen.getByLabelText('Protein per serving (g)'), 'lots');
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Protein per serving must be a number, 0 or more.')).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it('goes on to a product label, then offers the AI, whose fill saves as unverified', async () => {
    ai = { status: 'ready', provider: 'test', suggestion: SUGGESTION };
    await openAdd('+ Add daily item');
    typeName('Beet root');
    expect(await screen.findByText('Not in the shared catalog. No matching product label either.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Suggest with AI' }));
    // Those five, and the slot: the AI's is pre-workout, which ticks the day the list showed.
    expect(await screen.findByText(/^Filled 6 fields from an AI suggestion\. Fields marked “AI, unverified” are the AI’s\./)).toBeTruthy();
    expect(screen.getByLabelText('Key compound · AI, unverified').props.value).toBe('Nitrates');
    expect(screen.getByRole('link', { name: 'Product label ↗' })).toBeTruthy();
    // Changing a field makes it the lifter's.
    fireEvent.changeText(screen.getByLabelText('Key compound · AI, unverified'), 'Nitrate');
    expect(screen.getByLabelText('Key compound').props.value).toBe('Nitrate');
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText('Added Beet root.');
    expect(writes()[0]?.body).toMatchObject({ name: 'Beet root', unverified: true, keyCompound: 'Nitrate' });
  });

  it('says what the AI answered when it has no suggestion', async () => {
    ai = { status: 'limited', retryAfterMinutes: 1 };
    label = { status: 'limited', retryAfterMinutes: 12 };
    await openAdd('+ Add daily item');
    typeName('Mystery blend');
    fireEvent.press(await screen.findByRole('button', { name: 'Suggest with AI' }));
    expect(
      await screen.findByText(
        'Not in the shared catalog. Product label lookups are paused for 12 minutes. You’ve used this hour’s AI suggestions; try again in 1 minute.',
      ),
    ).toBeTruthy();
  });

  it('keeps what was typed when the add fails, and logs it', async () => {
    failing.add('POST /supplements/items');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await openAdd('+ Add daily item');
    typeName('Zinc');
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Couldn’t add the supplement. What you entered is still here; try again.')).toBeTruthy();
    expect(screen.getByLabelText('Name').props.value).toBe('Zinc');
    expect(warn).toHaveBeenCalledWith('[supplements] addItem failed', {}, expect.objectContaining({ message: expect.any(String) }));
  });

  it('offers to replace what it overlaps, and moves those to Pending', async () => {
    catalog['Creatine HCl'] = [{ ...CREATINE, key: 'creatine-hcl', name: 'Creatine HCl', suggestedSlot: 'all' }];
    stack = { ...STACK, items: [...STACK.items, item('mono', 'Old creatine', { ingredients: [{ key: 'creatine', amount: 3, unit: 'g' }], doses: [dose('all', '3 g')] })] };
    await openAdd('+ Add daily item');
    typeName('Creatine HCl');
    expect(await screen.findByRole('header', { name: 'Replace what you already take?' })).toBeTruthy();
    const row = screen.getByRole('checkbox', { name: /^Old creatine, same slot\. Shares creatine/ });
    expect(row.props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('radio', { name: 'Move them to Pending', checked: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Added Creatine HCl; moved 1 item to Pending.')).toBeTruthy();
    expect(writes().map((w) => [w.method, w.path.split('?')[0], w.body])).toEqual([
      ['POST', '/supplements/items', expect.anything()],
      ['POST', '/supplements/items/status', { itemIds: ['mono'], status: 'pending' }],
    ]);
  });
});

// spec: requirement-297
describe('editing, replacing and removing from an item’s details (#3306)', () => {
  it('replaces the item: the form starts in its slot and day types, offering it ticked', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/supplements/pre-x?dayType=lift' });
    fireEvent.press(await screen.findByRole('button', { name: 'Replace with…' }));
    expect(await screen.findByTestId('supplement-form-screen')).toBeTruthy();
    expect(router.getSearchParams()).toMatchObject({ kind: 'replace', itemId: 'pre-x', from: 'details' });
    expect(screen.getByRole('button', { name: 'Slot: Workout · pre-workout' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Nutricost Pre-X, same slot. You chose to replace this', checked: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Remove them' }));
    failing.add('POST /supplements/items/remove');
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    typeName('New pre');
    const before = reads();
    fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    // The add went through; the removal didn't, so the form offers it again rather than another add.
    expect(await screen.findByText('Added New pre, but couldn’t remove the items it replaces. None of them changed; you can try again.')).toBeTruthy();
    // The details underneath read the stack again, so leaving by Back shows the added item.
    await waitFor(() => expect(reads()).toBe(before + 1));
    failing.clear();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Added New pre; removed 1 item.')).toBeTruthy();
    expect(writes().filter((w) => w.path.startsWith('/supplements/items?'))).toHaveLength(1);
  });

  it('edits the item, saving only through Save', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements/glycine?dayType=lift' });
    fireEvent.press(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByLabelText('Name')).toBeTruthy();
    expect(screen.getByLabelText('Key compound').props.value).toBe('Glycine');
    fireEvent.changeText(screen.getByLabelText('Short note (your words, shown in the list)'), 'Before bed');
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByTestId('supplement-detail-screen')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.changeText(await screen.findByLabelText('Short note (your words, shown in the list)'), 'Before bed');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Glycine.')).toBeTruthy();
    const [save] = writes();
    expect([save?.method, save?.path.split('?')[0]]).toEqual(['PATCH', '/supplements/items/glycine']);
    expect(save?.body).toMatchObject({ shortNote: 'Before bed' });
  });

  it('removes the item only on a second tap', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements/form?kind=edit&itemId=glycine&dayType=lift&from=details' });
    fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
    expect(writes()).toHaveLength(0);
    fireEvent.press(screen.getByRole('button', { name: 'Tap again to remove' }));
    expect(await screen.findByText('Removed Glycine.')).toBeTruthy();
    expect(writes().map((w) => [w.method, w.path.split('?')[0]])).toEqual([['DELETE', '/supplements/items/glycine']]);
  });

  it('says how to split a mix from its Edit form', async () => {
    stack = { ...STACK, items: [item('mix', 'Morning mix', { parts: [{ itemId: 'a', name: 'Glycine', ingredients: [] }, { itemId: 'b', name: 'Taurine', ingredients: [] }], doses: [dose('am', '1 scoop')] })] };
    renderRouter(ROUTES, { initialUrl: '/supplements/form?kind=edit&itemId=mix&dayType=lift&from=details' });
    expect(await screen.findByText('To get these back as separate items, choose Cancel, then Split into 2 items.')).toBeTruthy();
    expect(screen.getByLabelText('Protein per serving (g), from its parts').props.editable).toBe(false);
  });
});

// spec: requirement-297
describe('Confirm, Keep and Split on an item’s details (#3306)', () => {
  it('confirms an unverified item, and says so when it can’t', async () => {
    stack = { ...STACK, items: [item('beet', 'Beet root', { unverified: true, doses: [dose('am', '1 scoop')] })] };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    failing.add('PATCH /supplements/items/beet');
    renderRouter(ROUTES, { initialUrl: '/supplements/beet?dayType=lift' });
    fireEvent.press(await screen.findByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Couldn’t confirm the item. Try again.')).toBeTruthy();
    expect(warn).toHaveBeenCalledWith('[supplements] confirmItem failed', { itemId: 'beet' }, expect.anything());
    failing.clear();
    fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm' }).props.accessibilityState.disabled).toBe(true));
    expect(writes().at(-1)?.body).toEqual({ unverified: false });
  });

  it('keeps the suggested search as the item’s link', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    failing.add('PATCH /supplements/items/glycine');
    renderRouter(ROUTES, { initialUrl: '/supplements/glycine?dayType=lift' });
    fireEvent.press(await screen.findByRole('button', { name: 'Keep the Amazon search' }));
    expect(await screen.findByText('Couldn’t save the link. Try again.')).toBeTruthy();
    expect(warn).toHaveBeenCalledWith('[supplements] keepLink failed', { itemId: 'glycine' }, expect.anything());
    failing.clear();
    fireEvent.press(screen.getByRole('button', { name: 'Keep the Amazon search' }));
    await waitFor(() => expect(screen.queryByText('Couldn’t save the link. Try again.') === null).toBe(true));
    expect(writes().at(-1)?.body).toEqual({ links: [{ label: '', url: expect.stringContaining('amazon.com') }] });
  });

  it('splits a mix and goes back to the list, which says so', async () => {
    stack = { ...STACK, items: [...STACK.items, item('mix', 'Morning mix', { parts: [{ itemId: 'a', name: 'Glycine', ingredients: [] }, { itemId: 'b', name: 'Taurine', ingredients: [] }], doses: [dose('am', '1 scoop')] })] };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const router = renderRouter(ROUTES, { initialUrl: '/supplements' });
    await screen.findByTestId('supplements-screen');
    act(() => appRouter.push('/supplements/mix?dayType=lift'));
    failing.add('POST /supplements/mixes/mix/split');
    fireEvent.press(await screen.findByRole('button', { name: 'Split into 2 items' }));
    expect(await screen.findByText('Couldn’t split Morning mix. Check the list, then try again.')).toBeTruthy();
    expect(warn).toHaveBeenCalledWith('[supplements] splitMix failed', { itemId: 'mix' }, expect.anything());
    failing.clear();
    fireEvent.press(screen.getByRole('button', { name: 'Split into 2 items' }));
    expect(await screen.findByText('Split Morning mix into 2 items.')).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements');
  });

  it('goes to the list after a split even when the details were opened directly', async () => {
    stack = { ...STACK, items: [...STACK.items, item('mix', 'Morning mix', { parts: [{ itemId: 'a', name: 'Glycine', ingredients: [] }, { itemId: 'b', name: 'Taurine', ingredients: [] }], doses: [dose('am', '1 scoop')] })] };
    const router = renderRouter(ROUTES, { initialUrl: '/supplements/mix?dayType=lift' });
    fireEvent.press(await screen.findByRole('button', { name: 'Split into 2 items' }));
    expect(await screen.findByText('Split Morning mix into 2 items.')).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements');
  });
});

describe('what a write did, kept for the list (#3306)', () => {
  it('is taken once, and dropped once it is old', () => {
    supplementsChanged('Added Zinc.');
    expect(takeSupplementsDone()).toBe('Added Zinc.');
    expect(takeSupplementsDone()).toBeUndefined();
    supplementsChanged('Added Iron.');
    expect(takeSupplementsDone(Date.now() + UNSEEN_FOR_MS + 1)).toBeUndefined();
  });
});
