import type { PhysiqueResponse } from '@lifting-logbook/types';
import {
  PHYSIQUE_NOT_A_HEALTH_ASSESSMENT,
  PHYSIQUE_PROFESSIONAL_NOTE,
  physiqueView,
} from '@lifting-logbook/view-models/physique';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, AppState, Linking } from 'react-native';

import AuthedLayout from './app/(authed)/_layout';
import HomeScreen from './app/(authed)/index';
import PhysiqueScreen from './app/(authed)/physique';
import RootLayout from './app/_layout';
import { ENVIRONMENTS } from './config';
import { localToday } from './localToday';
import { ThemeProvider } from './theme';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const WEB = ENVIRONMENTS.staging.webUrl;
const BICEPS_BLOCK = { id: 'block-1', status: 'active' as const, rangeStart: '2026-12-01', rangeEnd: '2026-12-31' };

/** An arm 6.5% apart and a forearm 11.5% apart (or none), a ratio past its band, and two things missing. */
function physique({ largeGap = true, empty = false } = {}): PhysiqueResponse {
  const gap = (
    kind: string,
    leftCm: number,
    rightCm: number,
    focus: PhysiqueResponse['checks']['leftRight']['findings'][number]['focus'],
  ): PhysiqueResponse['checks']['leftRight']['findings'][number] => ({
    kind,
    date: '2026-12-01',
    leftCm,
    rightCm,
    smallerSide: 'left',
    differencePercent: ((rightCm - leftCm) / rightCm) * 100,
    thresholdPercent: 3,
    focus,
    reference: 'Left and right within 3% of the larger side',
    source: 'Tape study, https://example.org/tape.',
  });
  const on = { status: 'on' as const, unavailableReason: null, findings: [], missing: [] };
  return {
    formula: 'male',
    // The screen never reads the settings back; the checks already apply them.
    settings: {} as PhysiqueResponse['settings'],
    checks: {
      leftRight: {
        ...on,
        findings: empty
          ? []
          : [
              gap('upper_arm', 36, 38.5, [
                { area: 'Biceps', block: BICEPS_BLOCK },
                { area: 'Triceps', block: null },
              ]),
              ...(largeGap ? [gap('forearm', 27, 30.5, [{ area: 'Forearms', block: null }])] : []),
            ],
        missing: [{ kind: 'mid_thigh', side: 'left', reason: 'not_recorded' }],
      },
      frame: { ...on, missing: [{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }] },
      ratio: {
        ...on,
        findings: empty
          ? []
          : [
              {
                ratio: 'shoulders_to_waist',
                numeratorKind: 'shoulders',
                denominatorKind: 'natural_waist',
                numeratorCm: 110,
                denominatorCm: 88,
                date: '2026-12-01',
                value: 1.25,
                outside: 'above',
                bandEnd: 1.2,
                focus: [],
                reference: 'Your band',
                source: 'Your settings.',
              } as unknown as PhysiqueResponse['checks']['ratio']['findings'][number],
            ],
      },
      change: { status: 'off', unavailableReason: null, findings: [], missing: [] },
    },
    areas: [
      {
        kind: 'upper_arm',
        focusAreas: [],
        newest: { date: '2026-12-01', cm: 37.25 },
        left: empty ? null : { date: '2026-12-01', cm: 36 },
        right: null,
        frame: null,
        ratios: [],
      },
      { kind: 'neck', focusAreas: [], newest: null, left: null, right: null, frame: null, ratios: [] },
    ],
  };
}

let res: PhysiqueResponse;
/** Makes the physique read fail while true. */
let failing: boolean;
const realFetch = global.fetch;

beforeEach(() => {
  resetClerk();
  res = physique();
  failing = false;
  global.fetch = jest.fn((input: unknown) => {
    const isSettings = String(input).endsWith('/users/me/settings');
    const status = failing && !isSettings ? 500 : 200;
    const body = isSettings ? { unit: 'lbs', lengthUnit: 'in' } : status === 500 ? { code: 'internal-error', message: 'x' } : res;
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

it('reads the day from the phone’s own calendar, not from UTC', () => {
  // A date with only its local parts: reading UTC's would throw.
  const evening = { getFullYear: () => 2026, getMonth: () => 0, getDate: () => 5 } as Date;
  expect(localToday(evening)).toBe('2026-01-05');
});

describe('the Physique screen (#2277)', () => {
  it('opens from home under its own header', async () => {
    const router = renderRouter(
      { _layout: RootLayout, '(authed)/_layout': AuthedLayout, '(authed)/index': HomeScreen, '(authed)/physique': PhysiqueScreen },
      { initialUrl: '/' },
    );
    fireEvent.press(await screen.findByRole('button', { name: 'Physique' }));
    expect(await screen.findByTestId('physique-screen')).toBeTruthy();
    expect(router.getPathname()).toBe('/physique');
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

  it('gives a screen reader every area’s findings as a labelled button, and hides the figures from it', async () => {
    await show();
    const { regions } = physiqueView(res, 'in');
    const withFindings = regions.filter((r) => r.findingIds.length > 0);
    expect(withFindings.map((r) => r.id)).toEqual(['waist', 'upper_arm_left', 'forearm_left']);
    for (const region of withFindings) {
      const button = screen.getByRole('button', { name: region.text });
      expect(button.props.accessibilityState.expanded).toBe(false);
      fireEvent.press(button);
      expect(screen.getByRole('button', { name: region.text }).props.accessibilityState.expanded).toBe(true);
    }
    const without = regions.filter((r) => r.findingIds.length === 0);
    const line = `No findings: ${without.map((r) => r.label).join('; ')}.`;
    expect(screen.getByText(`${line} Some may not be measured yet; see What’s missing.`)).toBeTruthy();

    const figures = screen.getByTestId('body-map-figures', { includeHiddenElements: true });
    expect(figures.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(figures.props.accessibilityElementsHidden).toBe(true);
  });

  it('doesn’t suggest an area may be unmeasured when nothing is missing', async () => {
    for (const check of Object.values(res.checks)) check.missing = [];
    await show();
    expect(screen.getByText(/^No findings: .*Calf, right\.$/)).toBeTruthy();
  });

  it('opens an area from the figure, and says so when it has no findings', async () => {
    await show();
    const tap = (id: string) => fireEvent.press(screen.getByTestId(id, { includeHiddenElements: true }));
    tap('map-front-forearm_left');
    const finding = physiqueView(res, 'in').findings.find((f) => f.title === 'Forearm, left');
    expect(screen.getByText(`${finding?.title}, ${finding?.checkLabel}: ${finding?.summary}`)).toBeTruthy();
    tap('map-back-calf_left');
    expect(screen.getByText('Calf, left: no findings')).toBeTruthy();
    const count = within(screen.getByTestId('map-front-waist', { includeHiddenElements: true }));
    expect(count.getByText('1', { includeHiddenElements: true })).toBeTruthy();
  });

  it('opens focus setup on the web for an area, pre-filled, and the block an area already has', async () => {
    await show();
    fireEvent.press(screen.getByRole('link', { name: 'Start a Forearms focus block' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(`${WEB}/programs/focus?area=Forearms`);
    expect(screen.getByRole('link', { name: 'Start a Forearms focus block' }).props.accessibilityHint).toBe('Opens in your browser');

    expect(screen.getByText('Biceps already has a focus block, running Dec 1 – Dec 31, 2026.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Start a Biceps focus block' })).toBeNull();
    fireEvent.press(screen.getByRole('link', { name: 'Open the Biceps focus block' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(`${WEB}/programs/focus?block=block-1`);
    // Nothing on this screen writes: the only requests are the two reads.
    for (const [, init] of jest.mocked(global.fetch).mock.calls) expect(init?.method ?? 'GET').toBe('GET');
  });

  it('opens the measurement form, the settings and a source’s own page', async () => {
    await show();
    fireEvent.press(screen.getByRole('link', { name: 'Record measurements' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(`${WEB}/history?tab=measurements#measurements-heading`);
    fireEvent.press(screen.getByRole('link', { name: 'Physique settings' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(`${WEB}/settings/physique`);
    fireEvent.press(screen.getAllByText('https://example.org/tape')[0]);
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://example.org/tape');
  });

  it('gives the address when no browser opens', async () => {
    jest.mocked(Linking.openURL).mockRejectedValue(new Error('no browser'));
    await show();
    fireEvent.press(screen.getByRole('link', { name: 'Physique settings' }));
    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith('Couldn’t open your browser', expect.stringContaining(`${WEB}/settings/physique`)),
    );
  });

  it('with no findings, says why, and still lists every area, check and missing item', async () => {
    res = physique({ empty: true });
    await show();
    const view = physiqueView(res, 'in');
    expect(screen.getByText(view.noFindingsText)).toBeTruthy();
    expect(screen.getByText('Newest: 14.7 in, 2026-12-01')).toBeTruthy();
    expect(screen.getByText('No measurements yet')).toBeTruthy();
    expect(screen.getByText('Change over time: Off in Physique settings')).toBeTruthy();
    expect(screen.getByText(/^Mid-thigh, left: Not recorded yet\. Turns on: Left and right\.$/)).toBeTruthy();
    expect(screen.getByText(/^Frame check areas: Choose at least one area/)).toBeTruthy();
  });

  it('shows an error with a retry when the first read fails, and the retry loads it', async () => {
    failing = true;
    render(
      <ThemeProvider>
        <PhysiqueScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText(/^Couldn’t load your physique findings/)).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Findings' })).toBeNull();
    failing = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('header', { name: 'Findings' })).toBeTruthy();
    expect(screen.queryByText(/^Couldn’t/)).toBeNull();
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

    failing = true;
    act(() => change('background'));
    act(() => change('active'));
    expect(await screen.findByText('Couldn’t refresh. These findings may be out of date.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Findings' })).toBeTruthy();
  });
});
