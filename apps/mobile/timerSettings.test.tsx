import type { ApiClient } from '@lifting-logbook/api-client';
import { TIMER_FIELD_COPY, TIMER_STORAGE_KEY, defaultTimerSettings, type TimerLiftPlan, type TimerPhaseKind, type TimerWorkoutKey } from '@lifting-logbook/core';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import * as Speech from 'expo-speech';

import { SOUNDS_ON_THE_WEB_BUTTON, SPEAK_LABEL, SPEAK_MUTED_HINT, VOICE_LABEL } from './components/timer/TimerSettingsView';
import { WorkoutTimerSheet } from './components/timer/WorkoutTimerSheet';
import { loadTimerVoices, resetTimerVoices } from './lib/timerSpeech';
import { useWorkoutTimer, type WorkoutTimer } from './lib/useWorkoutTimer';
import { ThemeProvider } from './theme';

// The app's document folder, in memory: the timer keeps its settings there.
jest.mock('expo-file-system', () => {
  const mockFiles = new Map<string, string>();
  class MockFile {
    name: string;
    constructor(_dir: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    async text() {
      return mockFiles.get(this.name) ?? '';
    }
    write(value: string) {
      mockFiles.set(this.name, value);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  }
  return { File: MockFile, Paths: { document: 'document' }, files: mockFiles };
});
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { files } = require('expo-file-system') as { files: Map<string, string> };

const putTimerSettings = jest.fn((_body: { settings: Record<string, unknown> }) => Promise.resolve());
const fetchTimerSettings = jest.fn((): Promise<unknown> => Promise.reject(new Error('offline')));
/** A client with no server copy of the settings, so the phone's stand. */
const client = {
  fetchTimerSettings,
  putTimerSettings,
} as unknown as ApiClient;

const WORKOUT: TimerWorkoutKey = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1 };

const LIFTS: TimerLiftPlan[] = toTimerLiftPlans(
  [
    {
      lift: 'Bench Press',
      tm: 200,
      activationMovement: undefined,
      plannedSets: [
        { type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 },
        { type: 'work', setLabel: 'Set 2', weight: 160, reps: 5 },
      ],
    },
  ],
  'lbs',
  [],
  null,
);

let current: WorkoutTimer | null = null;
const onOpenSettings = jest.fn();

function Harness() {
  const timer = useWorkoutTimer(client, LIFTS, WORKOUT);
  current = timer;
  return <WorkoutTimerSheet visible timer={timer} plan="ready" onRetry={() => {}} onClose={() => {}} onOpenSettings={onOpenSettings} />;
}

/** The settings as last saved on the phone. */
function savedOnPhone() {
  const blob = files.get(`${TIMER_STORAGE_KEY}.json`);
  if (!blob) throw new Error('nothing saved on the phone');
  return (JSON.parse(blob) as { settings: ReturnType<typeof defaultTimerSettings> }).settings;
}

async function openSettings() {
  render(
    <ThemeProvider>
      <Harness />
    </ThemeProvider>,
  );
  await waitFor(() => expect(current?.settingsReady).toBe(true));
  fireEvent.press(screen.getByRole('button', { name: 'Timer settings' }));
  expect(screen.getByRole('header', { name: 'Timer settings' })).toBeTruthy();
  // The phone's voices, which the Voice picker lists once read (#3396).
  await act(async () => {
    await loadTimerVoices();
  });
}

const saved = () => screen.getByTestId('timer-settings-saved').props.children as string;
const preset = defaultTimerSettings().presets[defaultTimerSettings().preset];
if (!preset) throw new Error('the default settings have no active preset');

beforeEach(() => {
  files.clear();
  putTimerSettings.mockClear();
  fetchTimerSettings.mockClear();
  onOpenSettings.mockClear();
  current = null;
  resetTimerVoices();
});

// spec: requirement-293
describe('the timer’s settings on the phone (#3374)', () => {
  it('opens from the timer sheet and goes back to the dial', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('button', { name: 'Back to the timer' }));
    expect(screen.queryByRole('header', { name: 'Timer settings' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to workout' })).toBeTruthy();
  });

  it('steps a preset duration, saves it on the phone and to the server, and says so', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('button', { name: 'Increase Between working sets' }));
    const restWork = preset.restWork + TIMER_FIELD_COPY.restWork.step;
    expect(current?.settings.presets[current.settings.preset]?.restWork).toBe(restWork);
    expect(saved()).toMatch(/^Between working sets: \d+:\d\d, saved$/);
    // The Saved line and Back stay in view below the scrolling settings.
    const scrolling = within(screen.getByTestId('timer-settings-sheet'));
    expect(scrolling.queryByTestId('timer-settings-saved')).toBeNull();
    expect(scrolling.queryByRole('button', { name: 'Back to the timer' })).toBeNull();
    await waitFor(() => expect(savedOnPhone().presets[savedOnPhone().preset]?.restWork).toBe(restWork));
    await waitFor(() => expect(putTimerSettings).toHaveBeenCalled());
    const body = putTimerSettings.mock.calls.at(-1)?.[0];
    expect((body?.settings.presets as Record<string, { restWork: number }>)[String(body?.settings.preset)]?.restWork).toBe(restWork);
  });

  it('takes a typed m:ss on leaving the field, and keeps the value for text that isn’t a time', async () => {
    await openSettings();
    const field = screen.getByLabelText('Working set');
    fireEvent.changeText(field, '1:30');
    fireEvent(field, 'blur');
    expect(current?.settings.presets[current.settings.preset]?.workSet).toBe(90);

    fireEvent.changeText(field, 'soon');
    fireEvent(field, 'blur');
    expect(current?.settings.presets[current.settings.preset]?.workSet).toBe(90);
    expect(field.props.value).toBe('1:30');
  });

  it('saves a typed value once when Done is pressed and the field then blurs', async () => {
    await openSettings();
    const field = screen.getByLabelText('Working set');
    fireEvent.changeText(field, '1:40');
    fireEvent(field, 'submitEditing');
    fireEvent(field, 'blur');
    expect(current?.settings.presets[current.settings.preset]?.workSet).toBe(100);
    await waitFor(() => expect(putTimerSettings).toHaveBeenCalledTimes(1));
  });

  it('drops a half-typed value when − or + is pressed, so the step is what stays', async () => {
    await openSettings();
    const field = screen.getByLabelText('Working set');
    fireEvent.changeText(field, '9:00');
    fireEvent.press(screen.getByRole('button', { name: 'Increase Working set' }));
    fireEvent(field, 'blur');
    expect(current?.settings.presets[current.settings.preset]?.workSet).toBe(preset.workSet + TIMER_FIELD_COPY.workSet.step);
  });

  it('saves a half-typed value when the settings close before the field blurs', async () => {
    await openSettings();
    fireEvent.changeText(screen.getByLabelText('Working set'), '1:45');
    fireEvent.press(screen.getByRole('button', { name: 'Back to the timer' }));
    expect(current?.settings.presets[current.settings.preset]?.workSet).toBe(105);
  });

  it('changes nothing until the account’s copy of the settings has been read, then shows it', async () => {
    let answer: (value: unknown) => void = () => undefined;
    fetchTimerSettings.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    render(
      <ThemeProvider>
        <Harness />
      </ThemeProvider>,
    );
    await waitFor(() => expect(current?.hydrated).toBe(true));
    fireEvent.press(screen.getByRole('button', { name: 'Timer settings' }));
    expect(screen.getByText('Loading your saved settings…')).toBeTruthy();
    expect(screen.queryByLabelText('Working set')).toBeNull();
    expect(current?.updateSettings(defaultTimerSettings())).toBeUndefined();
    expect(putTimerSettings).not.toHaveBeenCalled();

    await act(async () => answer({ settings: { ...defaultTimerSettings(), preset: 'Heavy day' } }));
    await waitFor(() => expect(screen.getByLabelText('Working set')).toBeTruthy());
    expect(current?.settings.preset).toBe('Heavy day');
  });

  it('overrides one lift’s rest, says so on its row, and clears it', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('button', { name: /^Bench Press, No overrides/ }));
    fireEvent.press(screen.getByRole('button', { name: 'Increase Between working sets (Bench Press)' }));
    expect(Object.values(current?.settings.overrides ?? {})).toContainEqual({ restWork: preset.restWork + TIMER_FIELD_COPY.restWork.step });
    expect(screen.getByRole('button', { name: 'Bench Press, 1 override' })).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Clear overrides for Bench Press' }));
    expect(current?.settings.overrides).toEqual(defaultTimerSettings().overrides);
    expect(saved()).toBe('Overrides for Bench Press: cleared, saved');
  });

  it('turns on a deload week, keeps counting after a rest, and silences the alert', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('switch', { name: 'Deload week' }));
    expect(current?.settings.context.deloadOn).toBe(true);
    expect(saved()).toBe('Deload week: on, saved');

    fireEvent.press(screen.getByRole('tab', { name: 'Keep counting' }));
    expect(current?.settings.behavior.countUp).toBe(true);

    fireEvent.press(screen.getByRole('tab', { name: 'Silent' }));
    expect(current?.settings.behavior.alert).toBe('Silent');
    expect(saved()).toBe('Alert: Silent, saved');
  });

  it('says what a change did to the phase running now', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('button', { name: 'Back to the timer' }));
    act(() => current?.next());
    const kind = current?.phase?.kind;
    const fieldOf: Record<TimerPhaseKind, keyof typeof TIMER_FIELD_COPY> = {
      prep: 'prep',
      set: 'workSet',
      rest: 'restWork',
      activation: 'activation',
      liftChange: 'liftChange',
    };
    if (!kind) throw new Error('the run has no phase');
    fireEvent.press(screen.getByRole('button', { name: 'Timer settings' }));
    fireEvent.press(screen.getByRole('button', { name: `Increase ${TIMER_FIELD_COPY[fieldOf[kind]].label}` }));
    expect(saved()).toMatch(/, saved\. .+ in progress now ends in \d+:\d\d$/);
  });

  // spec: requirement-337
  it('offers the phone’s voices, Automatic naming the male one it picks, and saves the choice (#3396)', async () => {
    await openSettings();
    expect(screen.getByRole('switch', { name: SPEAK_LABEL })).toBeTruthy();
    const picker = await screen.findByRole('button', { name: `${VOICE_LABEL}: Automatic (English (US) IOM, male)` });
    fireEvent.press(picker);
    fireEvent.press(screen.getByRole('radio', { name: 'English (US) SFG' }));
    expect(saved()).toBe('Voice: English (US) SFG, saved');
    await waitFor(() => expect(savedOnPhone().behavior.voice).toEqual({ web: '', phone: 'en-us-x-sfg-local' }));
    // German voices aren't listed: the app speaks English.
    fireEvent.press(screen.getByRole('button', { name: `${VOICE_LABEL}: English (US) SFG` }));
    expect(screen.queryByRole('radio', { name: /DE/ })).toBeNull();

    jest.mocked(Speech.speak).mockClear();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.press(screen.getByRole('button', { name: 'Preview voice' }));
    expect(Speech.speak).toHaveBeenCalledWith('Get ready: Squat, Set 1', expect.objectContaining({ voice: 'en-us-x-sfg-local' }));
  });

  // The usability test (#3396) found each voice twice and the engine's defaults listed by id.
  it('lists each voice once, online only where the phone has no copy, and names the engine’s default', async () => {
    const voice = (identifier: string, language = 'en-US') =>
      ({ identifier, name: identifier, language, quality: 'Enhanced' }) as Speech.Voice;
    jest
      .mocked(Speech.getAvailableVoicesAsync)
      .mockResolvedValueOnce([
        voice('en-US-language'),
        voice('en-us-x-iom-local'),
        voice('en-us-x-iom-network'),
        voice('en-us-x-tpd-network'),
      ]);
    await openSettings();
    fireEvent.press(await screen.findByRole('button', { name: `${VOICE_LABEL}: Automatic (English (US) IOM, male)` }));
    const names = screen.getAllByRole('radio').map((radio) => radio.props.accessibilityLabel as string);
    // The sheet's voices come last, after the preset radios above it.
    expect(names.slice(names.indexOf('Automatic (English (US) IOM, male)'))).toEqual([
      'Automatic (English (US) IOM, male)',
      'English (US), the engine’s default',
      'English (US) IOM, male',
      'English (US) TPD, male, online',
    ]);
  });

  it('says the voice is silent while Alert mutes it', async () => {
    await openSettings();
    expect(screen.queryByText(SPEAK_MUTED_HINT)).toBeNull();
    fireEvent.press(screen.getByRole('tab', { name: 'Vibrate' }));
    expect(screen.getByText(SPEAK_MUTED_HINT)).toBeTruthy();
  });

  it('hides the voice’s choices while Say the phase aloud is off, and saves that', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('switch', { name: SPEAK_LABEL }));
    expect(screen.queryByRole('button', { name: 'Preview voice' })).toBeNull();
    await waitFor(() => expect(savedOnPhone().behavior.speak).toBe(false));
  });

  it('leaves sounds on the web, behind a link, where the phone can’t play them', async () => {
    await openSettings();
    fireEvent.press(screen.getByRole('link', { name: SOUNDS_ON_THE_WEB_BUTTON }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
