/**
 * The workout screen's address asks of its timer (#3067), for a link from another page: `start`
 * starts the timed workout, as the dashboard's Start timed workout does; `settings` opens the
 * timer's settings, as the old timer page's Settings tab did. `WorkoutTimerProvider` reads it once
 * and takes it out of the address.
 *
 * Its own module, not the provider's: a server page can't read a value from a client module.
 */
export const TIMER_PARAM = 'timer';

export type TimerAsk = 'start' | 'settings';

/** `path` with the timer's ask added to its query. */
export function withTimerAsk(path: string, ask: TimerAsk): string {
  return `${path}${path.includes('?') ? '&' : '?'}${TIMER_PARAM}=${ask}`;
}

/** The ask a query value makes, or `undefined` for none or one the timer doesn't know. */
export function timerAskOf(value: string | string[] | null | undefined): TimerAsk | undefined {
  return value === 'start' || value === 'settings' ? value : undefined;
}
