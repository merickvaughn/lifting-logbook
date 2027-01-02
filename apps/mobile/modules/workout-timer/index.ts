// The workout timer's native side on Android (#3082): a foreground service that shows the run's
// ongoing notification, sends its button taps, and sends a heartbeat once a second so the timer
// keeps ticking in the background; and the timer's sounds. Null where the module isn't built in:
// iOS, the web, Jest, and a development build older than this module.
import type { TimerAudioSession } from '@lifting-logbook/core';
import type { TimerTone } from '@lifting-logbook/view-models/timer';
import { NativeModule, requireOptionalNativeModule } from 'expo';

export interface WorkoutTimerContent {
  title: string;
  body: string;
  /** Epoch ms the phase ends, counted down live; null while paused. */
  endsAt: number | null;
  actions: { id: string; label: string }[];
}

type Events = {
  onButton: (event: { button: string; at: number }) => void;
  onHeartbeat: () => void;
};

declare class WorkoutTimerNative extends NativeModule<Events> {
  /** Starts the service with this notification, or updates the one showing. */
  show(content: WorkoutTimerContent): void;
  /** Ends the service and removes its notification. */
  stop(): void;
  /**
   * Plays a cue's tones (view-models' `TIMER_SOUND_RECIPES`) at `scale`, the volume from 0 to 1,
   * silencing the cue before it. Returns at once; the sound is rendered and played off the JS thread.
   */
  play(tones: readonly TimerTone[], scale: number, session: TimerAudioSession): void;
  /** False when Android's settings turn off the app's notifications or the timer's channel. */
  notificationsEnabled(): boolean;
  /**
   * A heads-up that a phase ended while the app was in the background (#3391), replacing one still
   * showing; cleared when the app comes back. Missing from a development build older than it.
   */
  alert?(title: string, body: string): void;
}

export const WorkoutTimer = requireOptionalNativeModule<WorkoutTimerNative>('WorkoutTimer');
