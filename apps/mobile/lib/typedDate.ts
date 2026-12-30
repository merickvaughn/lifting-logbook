const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A typed date's problem, or null: empty is "any day", else it must be a real `YYYY-MM-DD` day. */
export function dateError(value: string): string | null {
  if (value === '') return null;
  if (!DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    return 'Enter a date as YYYY-MM-DD, such as 2026-01-31.';
  }
  return null;
}
