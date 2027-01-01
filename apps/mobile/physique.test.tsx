import { localToday } from '@lifting-logbook/core';
import type { PhysiqueResponse } from '@lifting-logbook/types';
import {
  PHYSIQUE_NO_SIZE,
  PHYSIQUE_NOT_A_HEALTH_ASSESSMENT,
  PHYSIQUE_PROFESSIONAL_NOTE,
  physiqueView,
} from '@lifting-logbook/view-models/physique';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, AppState, Keyboard, Linking, ScrollView, Text, View } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import PhysiqueScreen from './app/(authed)/(tabs)/physique';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
import { WEB_SIGN_IN_WAIT_MS } from './open-web';
import { physique } from './physique.stub';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

// Rendered on its own, outside a router, the screen is told its tab is shown; a test through the
// router (`renderRouter`) sets this back so the router's own path is used.
let mockPath: string | undefined;
jest.mock('expo-router', () => {
  const actual = jest.requireActual('expo-router');
  return { ...actual, usePathname: () => mockPath ?? actual.usePathname() };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const WEB = ENVIRONMENTS.staging.webUrl;
let res: PhysiqueResponse;
/** Makes the physique read, or the settings read, fail while it names it. */
let failing: 'physique' | 'settings' | null;
/** How the weigh-in save answers: saved, refused with the API's words, or no connection. */
let saving: 'ok' | 'refused' | 'offline';
/** Whether the API gives a web sign-in token (#2997). */
let tokens: 'ok' | 'offline' | 'stuck';
const realFetch = global.fetch;
/** A web page as the app opens it: through the web's hand-off page, signed in (#2997). */
const signedIn = (path: string) => `${WEB}/sign-in/from-app?to=${encodeURIComponent(path)}#ticket=ticket-1&user=user_test`;

beforeEach(() => {
  mockPath = '/physique';
  resetClerk();
  res = physique();
  failing = null;
  saving = 'ok';
  tokens = 'ok';
  let latest: object | null = null;
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    if (String(input).endsWith('/web-sign-in-tokens')) {
      if (tokens === 'offline') return Promise.reject(new TypeError('Network request failed'));
      if (tokens === 'stuck') return new Promise<Response>(() => {});
      return Promise.resolve(new Response(JSON.stringify({ token: 'ticket-1' }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
    }
    // Find weigh-ins in my notes (#3211): one weigh-in for today, and the batch that saves it.
    if (String(input).endsWith('/body-weight/note-candidates')) {
      const found = [{ date: localToday(), weight: 182, unit: 'lbs', sources: [{ lift: 'Pull-up', note: '182' }], conflict: false }];
      return Promise.resolve(new Response(JSON.stringify(found), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (String(input).endsWith('/body-weight/batch')) {
      latest = JSON.parse(String(init?.body)).entries[0];
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (String(input).endsWith('/body-weight/latest')) {
      return Promise.resolve(latest === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(latest), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (String(input).includes('/body-weight?')) {
      const today = `from=${localToday()}&to=${localToday()}`;
      const entries = latest !== null && String(input).endsWith(today) ? [latest] : [];
      return Promise.resolve(new Response(JSON.stringify(entries), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (String(input).includes('/body-weight/')) {
      if (saving === 'offline') return Promise.reject(new TypeError('Network request failed'));
      if (saving === 'refused') {
        const body = { statusCode: 400, error: 'Bad Request', code: 'invalid-input', message: 'Weight must be at most 1500 lbs.' };
        return Promise.resolve(new Response(JSON.stringify(body), { status: 400, headers: { 'Content-Type': 'application/json' } }));
      }
      latest = { date: String(input).split('/').pop(), ...JSON.parse(String(init?.body)) };
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    // The measurement form's list of what the lifter has recorded, and its save (#3210).
    if (String(input).includes('/measurements?')) return Promise.resolve(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    if (String(input).includes('/measurements/')) return Promise.resolve(new Response(null, { status: 204 }));
    const isSettings = String(input).endsWith('/users/me/settings');
    const status = failing === (isSettings ? 'settings' : 'physique') ? 500 : 200;
    const body =
      status === 500 ? { code: 'internal-error', message: 'x' }
      : isSettings ? { unit: 'lbs', lengthUnit: 'in', bodyFatFormula: null, midThighDistanceCm: 15 }
      : res;
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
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
      <PhysiqueScreen />
    </ThemeProvider>,
  );
  await screen.findByRole('header', { name: 'Findings' });
}

const physiqueReads = () =>
  jest.mocked(global.fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/physique?'));

describe('the Physique screen (#2277)', () => {
  const TAB_ROUTES = {
    _layout: RootLayout,
    '(authed)/_layout': AuthedLayout,
    '(authed)/(tabs)/_layout': TabsLayout,
    '(authed)/(tabs)/index': HomeScreen,
    '(authed)/(tabs)/physique': PhysiqueScreen,
  };

  it('opens from its tab under its own header (#3128)', async () => {
    mockPath = undefined;
    const router = renderRouter(TAB_ROUTES, { initialUrl: '/' });
    fireEvent.press(await screen.findByRole('button', { name: 'Physique' }));
    expect(await screen.findByTestId('physique-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/physique');
    // The tab's own header, its title left to grow with the system font size: since #3128 the
    // header scales unless told not to (#2544).
    expect(screen.getByRole('heading', { name: 'Physique' }).props.allowFontScaling).not.toBe(false);
  });

  it('says what it compares in plain words, and where its links and pointers go (#3074)', async () => {
    res = physique({ empty: true });
    await show();
    const words = screen
      .UNSAFE_getAllByType(Text)
      .map((t) => [t.props.children].flat().filter((c: unknown) => typeof c === 'string').join(''))
      .join('\n');
    for (const jargon of ['against your frame', 'that lags', 'past your thresholds', 'proportion conventions', 'see What’s missing below']) {
      expect([jargon, words.includes(jargon)]).toEqual([jargon, false]);
    }
    expect(screen.getByText(/^Compares your body measurements four ways: your left side with your right, /)).toBeTruthy();
    expect(screen.getByText(/they’re listed under What’s missing, at the end of this page\.$/)).toBeTruthy();
    // The pointed-to section is the last one.
    expect(screen.getAllByRole('header').at(-1)?.props.children).toBe('What’s missing');
    // Each link to the web app says so in words, not only by its arrow.
    for (const name of ['Physique settings on the web']) {
      expect(within(screen.getByRole('link', { name })).getByText(`${name} ↗`)).toBeTruthy();
    }
  });

  it('shows a weigh-in saved on Physique on the Today tab after going back to it (#2882)', async () => {
    mockPath = undefined;
    renderRouter(TAB_ROUTES, { initialUrl: '/' });
    expect(await screen.findByText('No weigh-ins yet.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Physique' }));
    // Today stays mounted under the tab, with its own form (#2998): this one is Physique's.
    const physiqueTab = within(await screen.findByTestId('physique-screen'));
    fireEvent.changeText(await physiqueTab.findByLabelText(`Weight today, ${localToday()} (lbs)`), '181.4');
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    fireEvent.press(physiqueTab.getByRole('button', { name: 'Save weigh-in' }));
    expect(await screen.findByText(`Saved 181.4 lbs for ${localToday()}.`)).toBeTruthy();
    // The keyboard closes, so the tab bar it hides is there to tap (#3128).
    expect(dismiss).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Today' }));
    expect(await screen.findByText(`181.4 lbs on ${localToday()}`)).toBeTruthy();
    // Today's own form reads today's weigh-in again, so it says what a save there replaces (#2998).
    const card = within(screen.getByTestId('weigh-in-card'));
    expect(await card.findByText('Recorded today: 181.4 lbs. Saving again replaces it.')).toBeTruthy();
  });

  // spec: requirement-287
  it('puts the weigh-in form back on today once its tab is left (#3001)', async () => {
    mockPath = undefined;
    renderRouter(TAB_ROUTES, { initialUrl: '/' });
    const card = within(await screen.findByTestId('weigh-in-card'));
    await card.findByLabelText(`Weight today, ${localToday()} (lbs)`);
    fireEvent.press(card.getByRole('button', { name: /^Earlier day/ }));
    fireEvent.changeText(await card.findByLabelText(/^Weight yesterday, /), '180.9');
    fireEvent.press(screen.getByRole('button', { name: 'Physique' }));
    await screen.findByTestId('physique-screen');
    fireEvent.press(screen.getByRole('button', { name: 'Today' }));
    // Coming back to log this morning's weight doesn't land on yesterday.
    // Nor does a weight typed for yesterday wait there to be saved as today's.
    expect((await card.findByLabelText(`Weight today, ${localToday()} (lbs)`)).props.value).toBe('');
  });

  it('shows the shared view-model’s findings in its order, for the phone’s own date and the lifter’s length unit', async () => {
    await show();
    expect(physiqueReads()[0]?.endsWith(`/physique?today=${localToday()}`)).toBe(true);
    const { findings } = physiqueView(res, 'in');
    expect(findings).toHaveLength(3);
    findings.forEach((finding, i) => {
      expect(screen.getByRole('header', { name: `${i + 1}. ${finding.title}` })).toBeTruthy();
      expect(screen.getByText(finding.summary)).toBeTruthy();
    });
    expect(findings[0]?.summary).toContain('10.6 in');
  });

  it('says where a frame area is measured differently from the formula (#2438)', async () => {
    const forearm: PhysiqueResponse['checks']['frame']['findings'][number] = {
      kind: 'forearm',
      date: '2026-12-01',
      measuredCm: 28.8,
      referenceCm: 34.6,
      sharePercent: 83.2,
      thresholdSharePercent: 90,
      heightCm: 180,
      wristCm: 17.5,
      ankleCm: 22.5,
      focus: [{ area: 'Forearms', block: null }],
      reference: 'At least 90% of the size your frame predicts',
      source: 'Butt',
    };
    res.checks.frame = { ...res.checks.frame, findings: [forearm], missing: [] };
    await show();
    expect(screen.getByText(/^The formula was made for a forearm measured with the fist clenched\..*may come out too low\.$/)).toBeTruthy();
    expect(screen.queryAllByText(/^The formula was made for/)).toHaveLength(1);
  });

  it('always shows the not-a-health-assessment line, and the professional line only above a 10% gap', async () => {
    await show();
    expect(screen.getByText(PHYSIQUE_NOT_A_HEALTH_ASSESSMENT)).toBeTruthy();
    expect(screen.getByText(PHYSIQUE_PROFESSIONAL_NOTE)).toBeTruthy();
    screen.unmount();
    res = physique({ largeGap: false });
    await show();
    expect(screen.getByText(PHYSIQUE_NOT_A_HEALTH_ASSESSMENT)).toBeTruthy();
    expect(screen.queryByText(PHYSIQUE_PROFESSIONAL_NOTE)).toBeNull();
  });

  // spec: requirement-163
  it('gives every area the map draws a labelled button saying its state, and hides the figures from a screen reader (#2529)', async () => {
    await show();
    const { regions } = physiqueView(res, 'in');
    expect(regions).toHaveLength(14);
    for (const region of regions) {
      const button = screen.getByRole('button', { name: region.text });
      expect(button.props.accessibilityState.expanded).toBe(false);
      fireEvent.press(button);
      expect(screen.getByRole('button', { name: region.text }).props.accessibilityState.expanded).toBe(true);
    }
    // In words, so the state isn't the figure's tint alone.
    expect(screen.getByRole('button', { name: 'Back: no findings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Neck: not measured yet' })).toBeTruthy();
    // The summary lines the buttons replace are gone.
    expect(screen.queryByText(/^No findings: /)).toBeNull();
    expect(screen.queryByText(/^Not measured yet: /)).toBeNull();

    const figures = screen.getByTestId('body-map-figures', { includeHiddenElements: true });
    expect(figures.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(figures.props.accessibilityElementsHidden).toBe(true);
  });

  it('chooses Neck by its button and reads its size (#2529)', async () => {
    res.areas = res.areas.map((a) => (a.kind === 'neck' ? { ...a, newest: { date: '2026-12-01', cm: 38 } } : a));
    await show();
    const neck = physiqueView(res, 'in').regions.find((r) => r.id === 'neck');
    expect(neck?.sizes).toHaveLength(1);
    const size = neck?.sizes[0] ?? '';
    expect(screen.queryByText(size)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: neck?.text }));
    expect(within(screen.getByTestId('area-neck')).getByText(size)).toBeTruthy();
  });

  it('opens an area from the figure under its own button, and closes it again', async () => {
    await show();
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id, { includeHiddenElements: true }));
    tap('map-front-forearm_left');
    const finding = physiqueView(res, 'in').findings.find((f) => f.title === 'Forearm, left');
    const answer = `${finding?.title}, ${finding?.checkLabel}: ${finding?.summary}`;
    expect(within(screen.getByTestId('area-forearm_left')).getByText(answer)).toBeTruthy();
    tap('map-back-calf_left');
    expect(screen.queryByText(answer)).toBeNull();
    const calf = () => screen.getByRole('button', { name: 'Calf, left: not measured yet' });
    expect(calf().props.accessibilityState.expanded).toBe(true);
    tap('map-back-calf_left');
    expect(calf().props.accessibilityState.expanded).toBe(false);
    const count = within(screen.getByTestId('map-front-waist', { includeHiddenElements: true }));
    expect(count.getByText('1', { includeHiddenElements: true })).toBeTruthy();
  });

  it('shows a chosen area’s size and date, or says none is recorded (#2522)', async () => {
    await show();
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id, { includeHiddenElements: true }));
    expect(screen.queryByText('Upper arm, left: 14.2 in on 2026-12-01')).toBeNull();
    // With a finding: its own side's size, named with its side (#3366), not the 14.7 in mean.
    tap('map-front-upper_arm_left');
    expect(screen.getByText('Upper arm, left: 14.2 in on 2026-12-01')).toBeTruthy();
    // Measured, without a finding.
    tap('map-back-back');
    expect(within(screen.getByTestId('area-back')).getByText('Back width: 17.7 in on 2026-12-01')).toBeTruthy();
    // Never measured.
    tap('map-front-neck');
    expect(within(screen.getByTestId('area-neck')).getByText(PHYSIQUE_NO_SIZE)).toBeTruthy();
    expect(screen.queryByText(/ in on 2026-12-01$/)).toBeNull();
    // A finding whose area has no size of its own: here the ratio's waist, which the table has no row for.
    tap('map-front-waist');
    expect(within(screen.getByTestId('area-waist')).getByText(PHYSIQUE_NO_SIZE)).toBeTruthy();
  });

  describe('scrolls a chosen area’s answer into view (#2528)', () => {
    /** Where the opened area sits in the scrolled content: 600 dp down, 160 dp tall. */
    const AREA = { top: 600, height: 160 };
    let scrollTo: jest.SpyInstance;
    /** The test ID of each view the screen measured. */
    let measured: (string | undefined)[];
    beforeEach(() => {
      scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
      measured = [];
      jest.spyOn(View.prototype, 'measureLayout').mockImplementation(function (
        this: { props: { testID?: string } },
        _relative,
        onSuccess,
      ) {
        measured.push(this.props.testID);
        onSuccess(0, AREA.top, 320, AREA.height);
      });
    });

    async function choose(viewport: number) {
      await show();
      const scroll = screen.UNSAFE_getByType(ScrollView);
      // Jest's ScrollView doesn't render the content view the real one hands its `innerViewRef`.
      scroll.props.innerViewRef.current = {};
      fireEvent(scroll, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: viewport } } });
      fireEvent.press(screen.getByRole('button', { name: 'Calf, left: not measured yet' }));
    }

    it('scrolls just enough when the answer would be below the bottom edge, clear of the navigation bar', async () => {
      await choose(500);
      // The opened area, with its answer, is what is measured.
      expect(measured).toEqual(['area-calf_left']);
      // 600 + 160 - (500 - 16): the answer's bottom 16 dp above the edge (no inset under Jest).
      expect(scrollTo).toHaveBeenCalledWith({ y: 276, animated: true });
    });

    it('doesn’t move when the answer is already in view', async () => {
      await choose(900);
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  // spec: requirement-279
  // spec: requirement-329
  it('opens Focus work in the app for an area, pre-filled, and on the block an area already has (#3377)', async () => {
    const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Start a Forearms focus block' }));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/programs/focus', params: { area: 'Forearms' } });

    expect(screen.getByText('Biceps already has a focus block, running Dec 1 – Dec 31, 2026.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start a Biceps focus block' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Open the Biceps focus block' }));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/programs/focus', params: { block: 'block-1' } });
    // Neither opens the browser, and nothing on this screen writes: the only requests are reads.
    expect(Linking.openURL).not.toHaveBeenCalled();
    for (const [, init] of jest.mocked(global.fetch).mock.calls) expect(init?.method ?? 'GET').toBe('GET');
  });

  // spec: requirement-279
  it('records measurements in the app, and reads the findings again after a save (#3210)', async () => {
    await show();
    // The form is the app's own now: nothing opens the web form.
    expect(screen.queryByRole('link', { name: /^Record measurements/ })).toBeNull();
    const record = screen.getByRole('button', { name: 'Record measurements' });
    expect(record.props.accessibilityState).toMatchObject({ expanded: false });
    fireEvent.press(record);
    expect(screen.getByRole('button', { name: 'Record measurements' }).props.accessibilityState).toMatchObject({ expanded: true });
    fireEvent.press(await screen.findByRole('button', { name: /^Around the body, / }));
    fireEvent.changeText(screen.getByLabelText('Neck (collar) (in)'), '15.5');
    const reads = physiqueReads().length;
    fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));
    expect(await screen.findByText(`Saved 1 measurement for ${localToday()}: Neck (collar) 15.5 in.`)).toBeTruthy();
    await waitFor(() => expect(physiqueReads().length).toBe(reads + 1));
  });

  // spec: requirement-339
  it('opens the measurements form when History’s Open Physique asks for it, and only that once (#3367)', async () => {
    mockPath = undefined;
    const router = renderRouter(TAB_ROUTES, { initialUrl: '/physique?record=1' });
    const record = await screen.findByRole('button', { name: 'Record measurements' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Record measurements' }).props.accessibilityState).toMatchObject({ expanded: true }));
    expect(await screen.findByRole('button', { name: 'Save measurements' })).toBeTruthy();
    expect(record).toBeTruthy();
    // The ask is taken: the tab's address no longer carries it.
    await waitFor(() => expect(router.getSearchParams().record).toBeUndefined());
  });

  it('clears a save’s message once its tab is left, so a value deleted on History isn’t still read as saved (#3367)', async () => {
    mockPath = undefined;
    renderRouter(TAB_ROUTES, { initialUrl: '/physique' });
    fireEvent.press(await screen.findByRole('button', { name: 'Record measurements' }));
    fireEvent.press(await screen.findByRole('button', { name: /^Around the body, / }));
    fireEvent.changeText(screen.getByLabelText('Neck (collar) (in)'), '15.5');
    fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));
    const message = `Saved 1 measurement for ${localToday()}: Neck (collar) 15.5 in.`;
    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Today' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Physique' }));
    await screen.findByRole('button', { name: 'Save measurements' });
    await waitFor(() => expect(screen.queryByText(message) === null).toBe(true));
  });

  it('opens the settings signed in, and a source’s own page as it is', async () => {
    await show();
    fireEvent.press(screen.getByRole('link', { name: 'Physique settings on the web' }));
    await waitFor(() => expect(Linking.openURL).toHaveBeenLastCalledWith(signedIn('/settings/physique')));
    fireEvent.press(screen.getAllByText('https://example.org/tape')[0]);
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://example.org/tape');
  });

  it('opens the page anyway, to sign in there, when the app can’t get a sign-in token', async () => {
    tokens = 'offline';
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await show();
    fireEvent.press(screen.getByRole('link', { name: 'Physique settings on the web' }));
    await waitFor(() => expect(Linking.openURL).toHaveBeenLastCalledWith(`${WEB}/settings/physique`));
    expect(warn).toHaveBeenCalledWith('[open-web] web sign-in token failed; opening the page signed out', expect.any(TypeError));
  });

  it('opens the page signed out after five seconds when the token doesn’t come', async () => {
    tokens = 'stuck';
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await show();
    jest.useFakeTimers();
    try {
      fireEvent.press(screen.getByRole('link', { name: 'Physique settings on the web' }));
      await act(async () => jest.advanceTimersByTime(WEB_SIGN_IN_WAIT_MS - 1));
      expect(Linking.openURL).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(1));
      expect(Linking.openURL).toHaveBeenCalledWith(`${WEB}/settings/physique`);
    } finally {
      jest.useRealTimers();
    }
  });

  it('opens one tab for taps made while the token is on its way', async () => {
    await show();
    const link = screen.getByRole('link', { name: 'Physique settings on the web' });
    fireEvent.press(link);
    fireEvent.press(link);
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(signedIn('/settings/physique')));
    expect(Linking.openURL).toHaveBeenCalledTimes(1);
    expect(jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/web-sign-in-tokens'))).toHaveLength(1);
    // Once it has opened, the next tap asks again.
    fireEvent.press(link);
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledTimes(2));
  });

  // spec: requirement-268
  it('puts the weigh-in form and the record links first, above the findings (#2882)', async () => {
    await show();
    const headers = screen.getAllByRole('header').map((h) => h.props.children);
    expect(headers.slice(0, 2)).toEqual(['Record', 'Findings']);
    // Nothing here opens the web's weigh-in form, which asked the phone's browser to sign in.
    expect(screen.queryByRole('link', { name: 'Record a weigh-in' })).toBeNull();
    expect(screen.getByLabelText(`Weight today, ${localToday()} (lbs)`)).toBeTruthy();
    // Shown whether or not a weigh-in is missing (#2842).
    screen.unmount();
    res.checks.change = { status: 'on', unavailableReason: null, findings: [], missing: [{ kind: 'weight', side: 'none', reason: 'not_recorded' }] };
    await show();
    expect(screen.getByLabelText(`Weight today, ${localToday()} (lbs)`)).toBeTruthy();
  });

  // spec: requirement-268
  it('saves today’s weigh-in through the signed-in client, in the lifter’s unit, and reads the findings again', async () => {
    await show();
    const field = screen.getByLabelText(`Weight today, ${localToday()} (lbs)`);
    // A comma-decimal keyboard's "181,4".
    fireEvent.changeText(field, '181,4');
    fireEvent.press(screen.getByRole('button', { name: 'Save weigh-in' }));
    expect(await screen.findByText(`Saved 181.4 lbs for ${localToday()}.`)).toBeTruthy();
    const put = jest.mocked(global.fetch).mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(String(put?.[0]).endsWith(`/body-weight/${localToday()}`)).toBe(true);
    expect(put?.[1]?.method).toBe('PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ weight: 181.4, unit: 'lbs' });
    expect(new Headers(put?.[1]?.headers).get('Authorization')).toMatch(/^Bearer /);
    expect(Linking.openURL).not.toHaveBeenCalled();
    await waitFor(() => expect(physiqueReads()).toHaveLength(2));
    expect(screen.getByLabelText(`Weight today, ${localToday()} (lbs)`).props.value).toBe('');
  });

  it('shows today’s recorded weigh-in and says what a save replaced (#2872)', async () => {
    await show();
    const field = () => screen.getByLabelText(`Weight today, ${localToday()} (lbs)`);
    const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save weigh-in' }));
    expect(screen.queryByText(/^Recorded today/)).toBeNull();
    fireEvent.changeText(field(), '185');
    save();
    expect(await screen.findByText(`Saved 185 lbs for ${localToday()}.`)).toBeTruthy();
    // Shown with the saved line, so the button doesn't move when it is hidden again.
    expect(screen.getByText('Recorded today: 185 lbs. Saving again replaces it.')).toBeTruthy();
    fireEvent.changeText(field(), '183.5');
    save();
    expect(await screen.findByText(`Saved 183.5 lbs for ${localToday()}, replacing 185 lbs.`)).toBeTruthy();
    fireEvent.changeText(field(), '183.5');
    save();
    expect(await screen.findByText(`Saved 183.5 lbs for ${localToday()}, the weight it already had.`)).toBeTruthy();
    // Coming back to the screen reads it from the API.
    screen.unmount();
    await show();
    expect(await screen.findByText('Recorded today: 183.5 lbs. Saving again replaces it.')).toBeTruthy();
  });

  // #3336 review: the weigh-in form says what a save replaces, so it reads again after the notes scan
  // under it saves a weigh-in.
  it('reads today’s weigh-in again after Find weigh-ins in my notes saves it', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));
    await screen.findByText(`${localToday()}: 182 lbs`);
    expect(screen.queryByText(/^Recorded today/)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Save 1 weigh-in' }));
    expect(await screen.findByText('Recorded today: 182 lbs. Saving again replaces it.')).toBeTruthy();
  });

  it('keeps a save’s weigh-in when the read of today’s answers after it', async () => {
    const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
    let answerRead: (r: Response) => void = () => {};
    jest.mocked(global.fetch).mockImplementation((input, init) =>
      String(input).includes('/body-weight?')
        ? new Promise<Response>((resolve) => (answerRead = resolve))
        : answer(input, init),
    );
    await show();
    fireEvent.changeText(screen.getByLabelText(`Weight today, ${localToday()} (lbs)`), '181.4');
    fireEvent.press(screen.getByRole('button', { name: 'Save weigh-in' }));
    expect(await screen.findByText(`Saved 181.4 lbs for ${localToday()}.`)).toBeTruthy();
    const older = [{ date: localToday(), weight: 185, unit: 'lbs' }];
    await act(async () => answerRead(new Response(JSON.stringify(older), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    expect(screen.getByText('Recorded today: 181.4 lbs. Saving again replaces it.')).toBeTruthy();
  });

  it('saves in kg for a lifter who uses kg', async () => {
    const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
    jest.mocked(global.fetch).mockImplementation((input, init) =>
      String(input).endsWith('/users/me/settings')
        ? Promise.resolve(new Response(JSON.stringify({ unit: 'kg', lengthUnit: 'cm' }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        : answer(input, init),
    );
    await show();
    fireEvent.changeText(screen.getByLabelText(`Weight today, ${localToday()} (kg)`), '82.3');
    fireEvent.press(screen.getByRole('button', { name: 'Save weigh-in' }));
    expect(await screen.findByText(`Saved 82.3 kg for ${localToday()}.`)).toBeTruthy();
  });

  it('refuses an empty or out-of-range weight without a request, naming the range, and says why a save failed', async () => {
    await show();
    const field = () => screen.getByLabelText(`Weight today, ${localToday()} (lbs)`);
    const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save weigh-in' }));
    const puts = () => jest.mocked(global.fetch).mock.calls.filter(([, init]) => init?.method === 'PUT');
    // The workout prompt's range (weighInBounds): a missed decimal point is caught here.
    for (const typed of ['', '0', '-183', '1832', 'abc']) {
      fireEvent.changeText(field(), typed);
      save();
      expect(await screen.findByText('Enter a weight between 50 and 500 lbs.')).toBeTruthy();
    }
    expect(puts()).toHaveLength(0);

    saving = 'refused';
    fireEvent.changeText(field(), '300');
    save();
    expect(await screen.findByText('Weight must be at most 1500 lbs.')).toBeTruthy();
    // What was typed stays, to correct it.
    expect(field().props.value).toBe('300');

    saving = 'offline';
    save();
    expect(await screen.findByText('Couldn’t save the weigh-in. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByText(/^Saved /)).toBeNull();
  });

  it('gives the page’s own address, without the one-time token, when no browser opens', async () => {
    jest.mocked(Linking.openURL).mockRejectedValue(new Error('no browser'));
    await show();
    fireEvent.press(screen.getByRole('link', { name: 'Physique settings on the web' }));
    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith('Couldn’t open your browser', `You can go to this page yourself: ${WEB}/settings/physique`),
    );
  });

  // spec: rule-335
  it('says a newest size worked out from both sides is their average, and keeps a second decimal as recorded (#3366)', async () => {
    const [arm, ...rest] = res.areas;
    if (arm === undefined) throw new Error('the stub has no area');
    // 15.0 in and 15.25 in on one date: the newest is their mean, 15.125 in.
    res = { ...res, areas: [{ ...arm, newest: { date: '2026-12-01', cm: 15.125 * 2.54 }, left: { date: '2026-12-01', cm: 15 * 2.54 }, right: { date: '2026-12-01', cm: 15.25 * 2.54 } }, ...rest] };
    await show();
    const area = within(screen.getByTestId('all-areas-upper_arm'));
    expect(area.getByText('Newest: 15.1 in, 2026-12-01 (average of left and right)')).toBeTruthy();
    expect(area.getByText('Right: 15.25 in, 2026-12-01')).toBeTruthy();
    expect(area.getByText('Left: 15.0 in, 2026-12-01')).toBeTruthy();
  });

  it('opens the measurement history in History (#3366)', async () => {
    const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Measurement history' }));
    expect(navigate).toHaveBeenCalledWith('/history?tab=measurements');
    navigate.mockRestore();
  });

  it('with no findings, says why, and still lists every area, check and missing item', async () => {
    res = physique({ empty: true });
    await show();
    const view = physiqueView(res, 'in');
    expect(screen.getByText(view.noFindingsText)).toBeTruthy();
    expect(screen.getByText('Newest: 14.7 in, 2026-12-01')).toBeTruthy();
    expect(screen.getByText('No measurements yet')).toBeTruthy();
    expect(screen.getByText('Change over time: Off in Physique settings')).toBeTruthy();
    expect(screen.getByText(/^Mid-thigh, left: Not recorded yet\. Needed for: Left and right\.$/)).toBeTruthy();
    // On but missing an input: it doesn't claim to have compared anything (#3366).
    expect(screen.getByText('Size against frame: On, no findings so far; What’s missing lists what it still needs')).toBeTruthy();
    expect(screen.getByText(/^Frame check areas: Choose at least one area/)).toBeTruthy();
  });

  it.each(['physique', 'settings'] as const)('shows an error with a retry when the first %s read fails, and the retry loads it', async (read) => {
    failing = read;
    render(
      <ThemeProvider>
        <PhysiqueScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText(/^Couldn’t load your physique findings/)).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Findings' })).toBeNull();
    failing = null;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('header', { name: 'Findings' })).toBeTruthy();
    expect(screen.queryByText(/^Couldn’t/)).toBeNull();
  });

  it('shows the error, not an endless spinner, for an answer it can’t draw', async () => {
    const [finding] = res.checks.ratio.findings;
    res.checks.ratio.findings = [{ ...finding, ratio: 'a_newer_apis_ratio' } as unknown as typeof finding];
    render(
      <ThemeProvider>
        <PhysiqueScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText(/^Couldn’t load your physique findings/)).toBeTruthy();
    expect(screen.queryByLabelText('Loading your physique findings')).toBeNull();
  });

  it('keeps the newest read’s findings when an older one answers late', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    await show();
    const change = (state: string) =>
      listen.mock.calls.forEach(([event, tell]) => event === 'change' && (tell as (s: string) => void)(state));
    const answer = jest.mocked(global.fetch).getMockImplementation() as typeof fetch;
    const held: (() => void)[] = [];
    jest.mocked(global.fetch).mockImplementation((input) => {
      const now = answer(input);
      return String(input).includes('/physique?') ? new Promise((resolve) => held.push(() => resolve(now))) : now;
    });
    // Two refreshes: the older one's answer, with the large gap, arrives last.
    const goAndReturn = () => act(() => ['background', 'active'].forEach(change));
    goAndReturn();
    res = physique({ largeGap: false });
    goAndReturn();
    await waitFor(() => expect(held).toHaveLength(2));
    expect(screen.getByText('Refreshing…')).toBeTruthy();
    await act(async () => held[1]?.());
    await waitFor(() => expect(screen.queryAllByText(PHYSIQUE_PROFESSIONAL_NOTE).length).toBe(0));
    await act(async () => held[0]?.());
    expect(screen.queryAllByText(PHYSIQUE_PROFESSIONAL_NOTE).length).toBe(0);
    expect(screen.queryByText('Refreshing…')).toBeNull();
  });

  it('reads again on coming back to the app, keeping the findings on screen if that fails', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener');
    await show();
    // react-native may listen too, so tell every listener, as the phone does.
    const change = (state: string) =>
      listen.mock.calls.forEach(([event, tell]) => event === 'change' && (tell as (s: string) => void)(state));
    act(() => change('inactive'));
    act(() => change('active'));
    expect(physiqueReads()).toHaveLength(1);

    res = physique({ largeGap: false });
    act(() => change('background'));
    act(() => change('active'));
    // A count, not toBeNull: each failed check would print the whole React tree, which takes seconds.
    await waitFor(() => expect(screen.queryAllByText(PHYSIQUE_PROFESSIONAL_NOTE).length).toBe(0));
    expect(physiqueReads()).toHaveLength(2);

    failing = 'physique';
    act(() => change('background'));
    act(() => change('active'));
    expect(await screen.findByText('Couldn’t refresh. These findings may be out of date.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Findings' })).toBeTruthy();
    // Outside the scrolled page, so it is seen wherever the lifter had scrolled to.
    const page = screen.UNSAFE_getByType(ScrollView);
    expect(within(page).queryByText(/^Couldn’t refresh/)).toBeNull();
  });
});
