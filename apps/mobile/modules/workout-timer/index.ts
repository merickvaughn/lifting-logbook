// The workout timer's native side on Android (#3082): a foreground service that shows the run's
// ongoing notification, sends its button taps, and sends a heartbeat once a second so the timer
// keeps ticking in the background. Null where the module isn't built in: iOS, the web, Jest, and a
// development build older than this module.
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
  /** False when Android's settings turn off the app's notifications or the timer's channel. */
  notificationsEnabled(): boolean;
  /**
   * A heads-up that a phase ended while the app was in the background (#3391), replacing one still
   * showing; cleared when the app comes back. Missing from a development build older than it.
   */
  alert?(title: string, body: string): void;
}

export const WorkoutTimer = requireOptionalNativeModule<WorkoutTimerNative>('WorkoutTimer');
