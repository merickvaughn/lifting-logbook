// No imports, so the child process in localDateTime.timezone.test.ts can load this file alone.

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * An ISO timestamp as the lifter's own date and time, `2026-12-29 17:27`, in the zone of the
 * device or browser running this (#3302, #3461). Read from `Date`'s local getters rather than
 * `Intl`, so the phone's JavaScript engine formats it the same way the browser does.
 */
export function localDateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
