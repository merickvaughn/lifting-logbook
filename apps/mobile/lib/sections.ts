/**
 * The app's places outside the tab bar's own screens. `MORE_SECTIONS` is the More list and gives
 * each pushed screen its header title (`app/(authed)/_layout.tsx`), so an entry stays when its
 * place is built. Until then the place is a placeholder (`components/Placeholder.tsx`) that opens
 * the same page on the web, since the path is the web page's too, and an App Link to it lands here
 * (#3117). A stream that builds one (#3127) replaces its placeholder screen file and, in its entry
 * here, drops `webOnly`.
 */
export type Section = {
  /** The screen's path in the app, and the web page's (Proposed additions is in the app only: on
   * the web it's part of the program editor). */
  path: '/history' | '/programs' | '/proposed-additions' | '/calendar' | '/supplements' | '/import' | '/settings' | '/glossary';
  title: string;
  /** What it holds, under its name in the More list. */
  detail: string;
  /** Not built in the app yet: More says it's on the web, before the lifter taps it. */
  webOnly?: true;
};

export const HISTORY: Section = {
  path: '/history',
  title: 'History',
  detail: 'Lift history, charts and weigh-ins',
  webOnly: true,
};

/** The More tab's list, in its order. */
export const MORE_SECTIONS: readonly Section[] = [
  { path: '/programs', title: 'Programs', detail: 'Browse, switch and edit programs', webOnly: true },
  { path: '/proposed-additions', title: 'Proposed additions', detail: 'Lifts you might add to a program later' },
  { path: '/calendar', title: 'Calendar', detail: 'Your training calendar', webOnly: true },
  { path: '/supplements', title: 'Supplements', detail: 'What you take and when', webOnly: true },
  { path: '/import', title: 'Import', detail: 'Bring in a training log', webOnly: true },
  { path: '/settings', title: 'Settings', detail: 'Units, maxes, schedule and more', webOnly: true },
  { path: '/glossary', title: 'Glossary', detail: 'What the training words mean', webOnly: true },
];

export function sectionAt(path: Section['path']): Section {
  const section = path === HISTORY.path ? HISTORY : MORE_SECTIONS.find((s) => s.path === path);
  if (section === undefined) throw new Error(`No section at ${path}`);
  return section;
}
