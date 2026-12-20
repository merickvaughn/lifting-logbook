import { notFound } from 'next/navigation';

/**
 * A browser title (#2523): the page's own name first, then what contains it, then the app, as
 * Settings writes "Units — Settings — Lifting Logbook". The tab, the history list and a screen
 * reader then say which page it is (WCAG 2.2 SC 2.4.2).
 */
export function pageTitle(...parts: string[]): string {
  return [...parts, 'Lifting Logbook'].join(' — ');
}

/**
 * A workout's or macrocycle's number from the URL, for a title. One its page answers "not found"
 * for, not a whole number from 1, is "not found" here too, so the tab keeps that page's title
 * rather than saying "Workout NaN".
 */
export function titleNumber(param: string): number {
  const num = Number(param);
  if (!Number.isInteger(num) || num < 1) notFound();
  return num;
}
