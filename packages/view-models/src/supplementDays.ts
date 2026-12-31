import { isClockTime } from '@lifting-logbook/core';
import type { Stack } from './supplementsView';

/*
 * Edit days' rules (#3307), shared by the web dialog and the phone's screen: the rows it edits,
 * the checks a save runs first, the request it sends and what a failed save says.
 */

/** One day type as Edit days edits it. */
export interface DayRow {
  id: string;
  name: string;
  /** 24-hour `HH:MM`, or empty for a day with no session. */
  sessionTime: string;
}

/** What a save sends, and so what the stack has once it succeeds. */
export type DaySettings = Pick<Stack, 'dayTypes' | 'caffeineCutoff'>;

/** A new day type's name, which the name field selects so typing replaces it. */
export const NEW_DAY_NAME = 'New day';

/** The stack's day types as rows to edit. */
export const dayRowsOf = (stack: Pick<Stack, 'dayTypes'>): DayRow[] =>
  stack.dayTypes.map((d) => ({ id: d.id, name: d.name, sessionTime: d.sessionTime ?? '' }));

/** What a row's fields say they belong to: its name, or its place while the name is empty. */
export const dayLabel = (row: DayRow, i: number): string => row.name.trim() || `day type ${i + 1}`;

/**
 * A time as typed on a phone, as the API takes it: `7:30` becomes `07:30`. Anything else is kept
 * as typed, for {@link daySettingsProblem} to name. A browser's time field already gives `HH:MM`.
 */
export function typedClockTime(text: string): string {
  const t = text.trim();
  return /^\d:[0-5]\d$/.test(t) ? `0${t}` : t;
}

/**
 * Why the form can't be saved yet, or undefined. A browser's time field can't hold a time that
 * isn't one, so the time checks only ever speak on the phone, where a time is typed.
 */
export function daySettingsProblem(rows: readonly DayRow[], cutoff: string): string | undefined {
  if (rows.some((r) => r.name.trim() === '')) return 'Every day type needs a name.';
  const badTime = rows.findIndex((r) => r.sessionTime !== '' && !isClockTime(typedClockTime(r.sessionTime)));
  const bad = rows[badTime];
  if (bad) return `The session time for ${dayLabel(bad, badTime)} isn’t a 24-hour time like 07:30. Leave it empty for a day without a session.`;
  if (cutoff.trim() === '') return 'Set a caffeine cutoff time.';
  if (!isClockTime(typedClockTime(cutoff))) return 'The caffeine cutoff isn’t a 24-hour time like 14:00.';
  return undefined;
}

/** The request a save sends. Call it only once {@link daySettingsProblem} finds nothing. */
export function daySettingsBody(rows: readonly DayRow[], cutoff: string): DaySettings {
  return {
    dayTypes: rows.map((r) => {
      const sessionTime = typedClockTime(r.sessionTime);
      return { id: r.id, name: r.name.trim(), ...(sessionTime ? { sessionTime } : {}) };
    }),
    caffeineCutoff: typedClockTime(cutoff),
  };
}

/**
 * What a failed save says: the API's reason when it refused the request (a workout dose left with
 * no day type), else that nothing typed was lost. The save replaces the settings whole, so saving
 * again is safe whether or not the first one reached the API.
 */
export function daySaveFailure(err: unknown): string {
  if (err instanceof Error && 'status' in err && err.status === 400 && err.message) return err.message;
  return 'Couldn’t save the day types. What you entered is still here; try again.';
}
