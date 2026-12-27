/**
 * The app's places outside the tab bar's own screens. `MORE_SECTIONS` is the More list and gives
 * each pushed screen its header title (`app/(authed)/_layout.tsx`), so an entry stays when its
 * place is built. Until then the place is a placeholder (`components/Placeholder.tsx`) naming the
 * mobile parity stream that builds it (#3127). The path is the web page's too, so the placeholder
 * opens the same page on the web, and an App Link to it lands here (#3117).
 * A stream that builds one replaces its placeholder screen file and keeps its entry here.
 */
export type Section = {
  /** The screen's path in the app, and the web page's. */
  path: '/history' | '/programs' | '/calendar' | '/supplements' | '/import' | '/settings' | '/glossary';
  title: string;
  /** What it holds, under its name in the More list. */
  detail: string;
  /** The mobile parity stream that builds it (#3127). */
  stream: string;
};

export const HISTORY: Section = {
  path: '/history',
  title: 'History',
  detail: 'Lift history, charts and weigh-ins',
  stream: 'History and charts',
};

/** The More tab's list, in its order. */
export const MORE_SECTIONS: readonly Section[] = [
  { path: '/programs', title: 'Programs', detail: 'Browse, switch and edit programs', stream: 'Programs and focus' },
  { path: '/calendar', title: 'Calendar', detail: 'Your training calendar', stream: 'Programs and focus' },
  { path: '/supplements', title: 'Supplements', detail: 'What you take and when', stream: 'Supplements and glossary' },
  { path: '/import', title: 'Import', detail: 'Bring in a training log', stream: 'Import' },
  { path: '/settings', title: 'Settings', detail: 'Units, maxes, schedule and more', stream: 'Settings' },
  { path: '/glossary', title: 'Glossary', detail: 'What the training words mean', stream: 'Supplements and glossary' },
];

export function sectionAt(path: Section['path']): Section {
  const section = path === HISTORY.path ? HISTORY : MORE_SECTIONS.find((s) => s.path === path);
  if (section === undefined) throw new Error(`No section at ${path}`);
  return section;
}
