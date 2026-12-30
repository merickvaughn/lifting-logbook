import { buildView, type Stack } from '@lifting-logbook/view-models/supplements';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router as appRouter } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import MoreScreen from './app/(authed)/(tabs)/more';
import SupplementsScreen from './app/(authed)/supplements';
import SupplementDetailScreen from './app/(authed)/supplements/[itemId]';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
import { item, STACK } from '../../packages/view-models/src/supplementsTestStack.test-support';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/more': MoreScreen,
  '(authed)/supplements': SupplementsScreen,
  '(authed)/supplements/[itemId]': SupplementDetailScreen,
};

const WEB = ENVIRONMENTS.staging.webUrl;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = global.fetch;

let stack: Stack;
let fail: boolean;
const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/supplements')).length;

beforeEach(() => {
  resetClerk();
  stack = STACK;
  fail = false;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (url.endsWith('/supplements')) return fail ? json({ code: 'internal-error', message: 'x' }, 500) : json(stack);
    return json({ code: 'not-found', message: 'x' }, 404);
  }) as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

// spec: requirement-296
describe('Supplements (#3305)', () => {
  it('opens from More as a screen in the app, not the web', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/more' });
    fireEvent.press(await screen.findByRole('button', { name: 'Supplements, What you take and when' }));
    expect(await screen.findByTestId('supplements-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements');
  });

  it('shows the stack for the first day type as the web page does', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    const view = buildView(STACK, 'lift');
    const flagged = view.flaggedCount;
    expect(
      await screen.findByText(
        `${view.activeCount} active · ${flagged} item${flagged === 1 ? ' has' : 's have'} a note worth a look · tap any item for details`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Lift day', selected: true })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Rest day', selected: false })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Supplemental protein' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Workout · Lift day' })).toBeTruthy();
    expect(screen.getByText(view.workout.sessionLine)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Every day' })).toBeTruthy();
    expect(screen.getByText('By time of day, regardless of training')).toBeTruthy();
    // A row: name, dose, the lifter's note; one with no amount asks for it.
    expect(screen.getByText('Nutricost Pre-X')).toBeTruthy();
    expect(screen.getByText('With banana slices')).toBeTruthy();
    expect(screen.getAllByText('dose?').length).toBeGreaterThan(0);
    // Creatine is dosed pre-workout and every day, so each row names the other.
    expect(screen.getAllByText(/^ALSO /).length).toBeGreaterThan(0);
    // Each advisory line the view model gives is under its row.
    const lines = [...view.notesByItem.values()].flat().map((a) => a.line);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of new Set(lines)) expect(screen.getAllByText(`• ${line}`).length).toBeGreaterThan(0);
    expect(screen.getByText('Not medical advice.')).toBeTruthy();
  });

  it('keeps Pending collapsed with its count until tapped', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    const toggle = await screen.findByRole('button', { name: /Pending · 1/ });
    expect(screen.queryByText('Hydrolyzed collagen peptides')).toBeNull();
    fireEvent.press(toggle);
    expect(screen.getByText('Hydrolyzed collagen peptides')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Pending · 1/, expanded: true })).toBeTruthy();
  });

  it('switches day type, with the web’s empty lines', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    fireEvent.press(await screen.findByRole('tab', { name: 'Rest day' }));
    expect(screen.getByRole('header', { name: 'Workout · Rest day' })).toBeTruthy();
    expect(screen.getByText('Nothing workout-specific on rest days.')).toBeTruthy();
  });

  it('says workout doses need day types when there are none, and lists what isn’t scheduled', async () => {
    stack = { ...STACK, dayTypes: [], items: [item('loose', 'Loose item', { doses: [] }), item('zinc', 'Zinc', { doses: [{ slot: 'am', amount: '15 mg', servings: 1, dayTypes: [] }] })] };
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    expect(await screen.findByText('No day types set up yet, so workout doses aren’t shown.')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByRole('header', { name: 'Not scheduled' })).toBeTruthy();
    expect(screen.getByText('Loose item')).toBeTruthy();
    expect(screen.getByText('Zinc')).toBeTruthy();
  });

  it('shows the read’s error with Retry, which reads again', async () => {
    fail = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    expect(await screen.findByText('Couldn’t load your supplements. Try again in a moment.')).toBeTruthy();
    expect(warn).toHaveBeenCalledWith('[supplements] stackRead failed', {}, expect.anything());
    fail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Nutricost Pre-X')).toBeTruthy();
    expect(reads()).toBe(2);
  });

  it('opens the rest of Supplements on the web, signed in', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements' });
    expect(await screen.findByText('Editing several items at once, day types, history, export and import are on the web for now.')).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Open Supplements on the web' }));
    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenLastCalledWith(`${WEB}/sign-in/from-app?to=${encodeURIComponent('/supplements')}#ticket=ticket-1&user=user_test`),
    );
  });
});

describe('a supplement’s details (#3305)', () => {
  it('opens from its row for the day type shown, and goes back to the list', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/supplements' });
    fireEvent.press(await screen.findByTestId('supplement-row-pre-x:0'));
    expect(await screen.findByTestId('supplement-detail-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/supplements/pre-x');
    expect(router.getSearchParams()).toEqual({ itemId: 'pre-x', dayType: 'lift' });
    expect(screen.getByRole('header', { name: 'Nutricost Pre-X' })).toBeTruthy();
    act(() => appRouter.back());
    expect(router.getPathname()).toBe('/supplements');
  });

  it('shows the web panel’s content', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements/pre-x?dayType=lift' });
    expect(await screen.findByRole('header', { name: 'How you take it' })).toBeTruthy();
    expect(screen.getByText('300 mg caffeine · 4 g citrulline')).toBeTruthy();
    expect(screen.getByText('30–60 min before')).toBeTruthy();
    const notes = buildView(STACK, 'lift').notesByItem.get('pre-x') ?? [];
    expect(notes.length).toBeGreaterThan(0);
    expect(screen.getByRole('header', { name: 'Worth a look' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Supplement facts' })).toBeTruthy();
    // Its advisory reads caffeine, so a row is tinted and the line says what the tint means.
    expect(screen.getByText(/^Highlighted rows feed advisories\. Formulas change/)).toBeTruthy();
    // In the label and in Overlaps, which Trans4orm shares on a lift day.
    expect(screen.getAllByText('Caffeine')).toHaveLength(2);
    expect(screen.getByRole('header', { name: 'Overlaps · Lift day' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Why athletes take it' })).toBeTruthy();
    expect(screen.getByText('STRONG EVIDENCE')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Good to know' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Sources' })).toBeTruthy();
    // Its actions are the web panel's (#3306): no saved link, so Keep; verified and not a mix.
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace with…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep the Amazon search' })).toBeTruthy();
    for (const name of ['Confirm', /^Split/]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('opens a link only when it has a web host, and shows any other as text', async () => {
    stack = {
      ...STACK,
      items: [
        item('fish', 'Fish oil', {
          links: [
            { label: '', url: 'https://www.amazon.com/dp/B000' },
            { label: '', url: 'javascript:alert(1)' },
          ],
          doses: [{ slot: 'am', amount: '1,000 mg', servings: 1, dayTypes: [] }],
        }),
      ],
    };
    renderRouter(ROUTES, { initialUrl: '/supplements/fish?dayType=lift' });
    fireEvent.press(await screen.findByRole('link', { name: 'Amazon ↗' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://www.amazon.com/dp/B000');
    expect(screen.getByText('amazon.com')).toBeTruthy();
    expect(screen.getByText('javascript:alert(1)')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /javascript/ })).toBeNull();
  });

  it('says when an item is pending, unverified or a mix, and suggests a search when it has no link', async () => {
    stack = {
      ...STACK,
      items: [
        item('mix', 'Morning mix', {
          status: 'pending',
          unverified: true,
          parts: [
            { itemId: 'a', name: 'Glycine', ingredients: [] },
            { itemId: 'b', name: 'Taurine', ingredients: [] },
          ],
          doses: [{ slot: 'am', amount: '1 scoop', servings: 1, dayTypes: [] }],
        }),
        item('zinc', 'Zinc', { doses: [{ slot: 'am', amount: '15 mg', servings: 1, dayTypes: [] }] }),
        item('mag', 'Magnesium', {
          ingredients: [{ key: 'magnesium', amount: 200, unit: 'mg' }],
          doses: [{ slot: 'pm', amount: '200 mg', servings: 1, dayTypes: [] }],
        }),
      ],
    };
    renderRouter(ROUTES, { initialUrl: '/supplements/zinc?dayType=lift' });
    expect(await screen.findByRole('link', { name: 'Search Amazon ↗' })).toBeTruthy();
    expect(screen.getByText('SUGGESTED')).toBeTruthy();
    expect(screen.getByText('No label entered yet.')).toBeTruthy();

    act(() => appRouter.push('/supplements/mix?dayType=lift'));
    expect(await screen.findByText('Pending: not in your stack. To take it, choose Edit, then Active (taking it).')).toBeTruthy();
    expect(screen.getByText(/Not counted in your totals, protein or advisories/)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'In this mix' })).toBeTruthy();
    expect(screen.getByText('• Taurine')).toBeTruthy();
    // A mix's parts are bought separately, so there's no store search for it.
    expect(screen.getByText('No link saved.')).toBeTruthy();

    // A label no advisory reads has no tinted row, so the line doesn't mention one.
    act(() => appRouter.push('/supplements/mag?dayType=lift'));
    expect(await screen.findByText('Formulas change between batches and flavors, so check your tub.')).toBeTruthy();
    expect(screen.queryByText(/Highlighted rows/)).toBeNull();
  });

  it('says so when the item is no longer in the stack', async () => {
    renderRouter(ROUTES, { initialUrl: '/supplements/gone?dayType=lift' });
    expect(await screen.findByText('This item isn’t in your supplements any more.')).toBeTruthy();
  });
});
