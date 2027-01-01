import { buildTimerQueue, defaultTimerSettings, localToday } from '@lifting-logbook/core';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { themes } from '@lifting-logbook/design-tokens';
import { PHYSIQUE_INTRO, PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, physiqueView } from '@lifting-logbook/view-models/physique';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text, useColorScheme, type StyleProp, type ViewStyle } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import MoreScreen from './app/(authed)/(tabs)/more';
import PhysiqueScreen from './app/(authed)/(tabs)/physique';
import { clerkTheme } from './clerk-theme';
import { Button } from './components/Button';
import { PHONE_ALERT_HINT, SOUNDS_ON_THE_WEB } from './components/timer/TimerSettingsView';
import { WorkoutTimerSheet } from './components/timer/WorkoutTimerSheet';
import type { WorkoutTimer } from './lib/useWorkoutTimer';
import { installPhysiqueApi, physique } from './physique.stub';
import { ThemeProvider } from './theme';
import { install as installWorkoutApi } from './workoutApi.stub';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

// A tab reads only while it is the tab shown: the workout tab, or Physique in its own tests.
let mockPath = '/workout';
jest.mock('expo-router', () => ({
  Redirect: () => null,
  usePathname: () => mockPath,
  // Physique reads History's ask to open its measurements form (#3367); none is made here.
  useLocalSearchParams: () => ({}),
  router: { navigate: jest.fn(), push: jest.fn(), setParams: jest.fn() },
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

beforeEach(() => resetClerk());
afterEach(() => jest.mocked(useColorScheme).mockReset());

/** WCAG 2.2 relative luminance of a `#rgb` or `#rrggbb` color. */
function luminance(hex: string): number {
  const digits = hex.replace('#', '');
  const full = digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// #2201: a disabled button faded with opacity left a dark-mode primary label at about 2.5:1
// against its fill. The label has to stay readable, so it says what the button will do.
describe.each([
  ['light', 'navy'],
  ['dark', 'navy-dark'],
] as const)('a disabled button on the %s theme', (scheme, themeName) => {
  it.each(['primary', 'secondary'] as const)('keeps a %s label readable against its fill', (variant) => {
    jest.mocked(useColorScheme).mockReturnValue(scheme);
    render(
      <ThemeProvider>
        <Button label="Sign in" variant={variant} onPress={() => {}} disabled />
      </ThemeProvider>,
    );
    const button = StyleSheet.flatten(screen.getByRole('button', { name: 'Sign in' }).props.style);
    const label = StyleSheet.flatten(screen.getByText('Sign in').props.style);

    // Drawn in solid colors, not faded: opacity would blend the label into the fill.
    expect(button.opacity).toBeUndefined();
    expect(button.backgroundColor).toBe(themes[themeName].colorSurfaceAlt);
    expect(contrast(label.color, button.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });
});

// #2543: the sign-in field's 1 px edge was #ddd on #f8f9fa (1.3:1), so the field was hard to see.
// Since #3104 the field is drawn by Clerk's native view from clerk-theme.json, so its colours are
// checked there: an edge at 3:1 (SC 1.4.11) and text at 4.5:1 (SC 1.4.3).
describe.each([
  ['light', 'colors'],
  ['dark', 'darkColors'],
] as const)("Clerk's sign-in view on the %s theme", (_scheme, key) => {
  const colors = clerkTheme()[key];

  it('gives the email field an edge at 3:1 against the field and the screen', () => {
    expect(contrast(colors.border, colors.input)).toBeGreaterThanOrEqual(3);
    expect(contrast(colors.border, colors.background)).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['text', 'foreground', 'background'],
    ['muted text', 'mutedForeground', 'background'],
    ['typed email', 'inputForeground', 'input'],
    ['primary button label', 'primaryForeground', 'primary'],
    ['secondary button label', 'secondaryButtonForeground', 'secondaryButtonBackground'],
    ['error', 'danger', 'background'],
  ] as const)('keeps its %s at 4.5:1', (_name, fg, bg) => {
    expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

// #3054: the workout screen's text sits on its lift cards and on the screen; a set's fields are
// identified by their edges, as the sign-in fields are (SC 1.4.3, 1.4.11).
describe.each([
  ['light', 'navy'],
  ['dark', 'navy-dark'],
] as const)('the workout screen on the %s theme', (scheme, themeName) => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('keeps its plan, logged, error and footer text readable, and its fields’ edges at 3:1', async () => {
    jest.mocked(useColorScheme).mockReturnValue(scheme);
    const api = installWorkoutApi();
    const theme = themes[themeName];
    render(
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>,
    );
    await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
    api.logAnswer = 'offline';
    fireEvent.press(screen.getByRole('button', { name: 'Log Squat set 1' }));
    await screen.findByText('Couldn’t log this set. Check your connection and try again.');
    api.logAnswer = 'ok';
    fireEvent.press(screen.getByRole('button', { name: 'Log Squat set 2' }));
    await screen.findByText('✓ Logged 5 × 300 lbs');

    // A text shown more than once (each set's plan) is drawn alike, so the first stands for all.
    const color = (text: string) => StyleSheet.flatten(screen.getAllByText(text)[0]?.props.style).color;
    // On a lift card.
    for (const text of [
      'Planned: 5 × 300 lbs',
      '✓ Logged 5 × 300 lbs',
      'Couldn’t log this set. Check your connection and try again.',
      '5 × 120 lbs',
      'Warm-up',
      'In a group with a time cap, whose clock the web runs. Log it on the web for now.',
      // The lift each set row names (#3121).
      ' · Squat',
    ]) {
      // The text in the result, so a failure names which.
      expect([text, contrast(color(text), theme.colorSurface) >= 4.5]).toEqual([text, true]);
    }
    // On the screen.
    expect(contrast(color('Training-max changes after a workout and logging a lift your plan doesn’t have are on the web for now. To add a lift to this workout here, use Manage Lifts at the top.'), theme.colorBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(`Day 1 · Today · ${localToday()}`), theme.colorBg)).toBeGreaterThanOrEqual(4.5);
    const field = StyleSheet.flatten(screen.getByLabelText('Squat set 3 weight (lbs)').props.style);
    expect(field.borderWidth).toBeGreaterThanOrEqual(1);
    expect(contrast(field.borderColor, field.backgroundColor)).toBeGreaterThanOrEqual(3);
    expect(contrast(field.borderColor, theme.colorSurface)).toBeGreaterThanOrEqual(3);
  });
});

// #3110: the timer sheet's words sit on the screen's background, whatever phase it is on (SC 1.4.3).
describe.each([
  ['light', 'navy'],
  ['dark', 'navy-dark'],
] as const)('the timer sheet on the %s theme', (scheme, themeName) => {
  const settings = defaultTimerSettings();
  const queue = buildTimerQueue(
    toTimerLiftPlans(
      [{ lift: 'Bench Press', tm: 200, activationMovement: undefined, plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 }] }],
      'lbs',
      [],
      null,
    ),
    settings,
  );
  const phase = queue.find((p) => p.kind === 'set') ?? null;
  const noop = () => {};
  const timer = {
    queue,
    phase,
    run: null,
    running: true,
    paused: false,
    remaining: 42,
    progress: 0.3,
    overrun: false,
    setOrdinal: { current: 1, total: 1 },
    settings,
    effectiveLifts: [],
    updateSettings: () => undefined,
    settingsReady: true,
    hydrated: true,
    finished: false,
    setIndexOf: () => null,
    next: noop,
    startAtSet: noop,
    skipStayPaused: noop,
    previous: noop,
    restartSet: noop,
    finishSet: noop,
    togglePause: noop,
    nudge: noop,
    reset: noop,
    end: noop,
    notification: { permission: 'unsupported', askPermission: noop },
  } satisfies WorkoutTimer;

  it('keeps the phase, time, lift and notes readable, and the plan’s error', () => {
    jest.mocked(useColorScheme).mockReturnValue(scheme);
    const theme = themes[themeName];
    const view = render(
      <ThemeProvider>
        <WorkoutTimerSheet visible timer={timer} plan="ready" onRetry={noop} onClose={noop} onOpenSettings={noop} />
      </ThemeProvider>,
    );
    const color = (text: string | RegExp) => StyleSheet.flatten(screen.getAllByText(text)[0]?.props.style).color;
    for (const text of [
      'Working set',
      '0:42',
      'Bench Press',
      /^Workout set/,
    ]) {
      expect([String(text), contrast(color(text), theme.colorBg) >= 4.5]).toEqual([String(text), true]);
    }

    // The timer's settings (#3374): headings and notes on the sheet, hints inside a card.
    fireEvent.press(screen.getByRole('button', { name: 'Timer settings' }));
    for (const text of ['Timer settings', 'Per-lift overrides', SOUNDS_ON_THE_WEB]) {
      expect([text, contrast(color(text), theme.colorBg) >= 4.5]).toEqual([text, true]);
    }
    expect(contrast(color(PHONE_ALERT_HINT), theme.colorSurface)).toBeGreaterThanOrEqual(4.5);
    fireEvent.press(screen.getByRole('button', { name: 'Back to the timer' }));

    view.rerender(
      <ThemeProvider>
        <WorkoutTimerSheet visible timer={timer} plan="error" onRetry={noop} onClose={noop} onOpenSettings={noop} />
      </ThemeProvider>,
    );
    expect(contrast(color(/Couldn’t load the timer’s plan/), theme.colorBg)).toBeGreaterThanOrEqual(4.5);
  });
});

// #3111: the Physique screen's text sits on the screen, on its finding cards and on an opened
// body-map area; its weigh-in field and area buttons are found by their edges (SC 1.4.3, 1.4.11).
describe.each([
  ['light', 'navy'],
  ['dark', 'navy-dark'],
] as const)('the physique screen on the %s theme', (scheme, themeName) => {
  const realFetch = global.fetch;
  beforeEach(() => {
    mockPath = '/physique';
  });
  afterEach(() => {
    global.fetch = realFetch;
    mockPath = '/workout';
  });

  it('keeps its text readable on the screen, its cards and an open area, and its edges at 3:1', async () => {
    jest.mocked(useColorScheme).mockReturnValue(scheme);
    installPhysiqueApi();
    const theme = themes[themeName];
    render(
      <ThemeProvider>
        <PhysiqueScreen />
      </ThemeProvider>,
    );
    await screen.findByRole('header', { name: 'Findings' });
    const view = physiqueView(physique(), 'in');
    const finding = view.findings[0];
    const forearm = view.regions.find((r) => r.id === 'forearm_left');
    if (finding === undefined || forearm === undefined) throw new Error('the fixture has no finding');
    fireEvent.press(screen.getByRole('button', { name: forearm.text }));

    const color = (text: string | RegExp) => StyleSheet.flatten(screen.getAllByText(text)[0]?.props.style).color;
    const readable = (text: string | RegExp, background: string) => [String(text), contrast(color(text), background) >= 4.5];
    // On the screen.
    for (const text of [PHYSIQUE_INTRO, 'Findings', PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, 'Newest: 14.7 in, 2026-12-01 (left only)', 'No measurements yet', /^Choose an area, here or on the figures/]) {
      expect(readable(text, theme.colorBg)).toEqual([String(text), true]);
    }
    // On a finding's card.
    for (const text of [`1. ${finding.title}`, finding.summary, finding.checkLabel]) {
      expect(readable(text, theme.colorSurface)).toEqual([text, true]);
    }
    // On an opened area, which is shaded.
    const answer = `${finding.title}, ${finding.checkLabel}: ${finding.summary}`;
    expect(readable(answer, theme.colorBg)).toEqual([answer, true]);
    expect(readable(forearm.text, theme.colorSurfaceAlt)).toEqual([forearm.text, true]);
    // The edges that show where a field and an area's button are.
    const edge = (style: StyleProp<ViewStyle>) => StyleSheet.flatten(style) as { borderColor: string };
    const field = edge(screen.getByLabelText(new RegExp(`^Weight today, `)).props.style);
    expect(contrast(field.borderColor, theme.colorBg)).toBeGreaterThanOrEqual(3);
    const button = edge(screen.getByRole('button', { name: 'Back: no findings' }).props.style);
    expect(contrast(button.borderColor, theme.colorBg)).toBeGreaterThanOrEqual(3);
  });
});

// #2201: a long address wrapped at whatever character fit ("…+clerk" / "_test@example.com").
// It starts its own line, where it fits whole on a phone.
describe('the email address starts its own line', () => {
  const email = 'mobile-signin+clerk_test@example.com';

  it('on the More tab', () => {
    const before = clerk.email;
    clerk.email = email;
    try {
      render(
        <ThemeProvider>
          <MoreScreen />
        </ThemeProvider>,
      );
      expect(screen.getByText(email)).toBeTruthy();
      expect(lineBreakAfter('Signed in as')).toBe(true);
    } finally {
      clerk.email = before;
    }
  });

  it('keeps "Signed in as you" on one line when there is no address', () => {
    const before = clerk.email;
    clerk.email = undefined as unknown as string;
    try {
      render(
        <ThemeProvider>
          <MoreScreen />
        </ThemeProvider>,
      );
      expect(screen.getByText('Signed in as you')).toBeTruthy();
    } finally {
      clerk.email = before;
    }
  });

  /** Whether some Text has `lead` followed directly by a line break, the address coming next. */
  function lineBreakAfter(lead: string): boolean {
    return screen.UNSAFE_getAllByType(Text).some((text) => {
      const children: unknown = text.props.children;
      if (!Array.isArray(children)) return false;
      const at = children.indexOf(lead);
      return at >= 0 && children[at + 1] === '\n';
    });
  }
});
