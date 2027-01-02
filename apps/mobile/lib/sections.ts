/**
 * The app's places outside the tab bar's own screens. `MORE_SECTIONS` is the More list and gives
 * each pushed screen its header title (`app/(authed)/_layout.tsx`), so an entry stays when its
 * place is built. Each path is the web page's too, so an App Link to it lands here (#3117).
 */
export type Section = {
  /** The screen's path in the app, and the web page's (Proposed additions is in the app only: on
   * the web it's part of the program editor). */
  path:
    | '/history'
    | '/programs'
    | '/programs/focus'
    | '/proposed-additions'
    | '/calendar'
    | '/supplements'
    | '/import'
    | '/settings'
    | '/glossary';
  title: string;
  /** What it holds, under its name in the More list. */
  detail: string;
};

export const HISTORY: Section = {
  path: '/history',
  title: 'History',
  detail: 'Lift history, charts and weigh-ins',
};

/** The More tab's list, in its order. */
export const MORE_SECTIONS: readonly Section[] = [
  { path: '/programs', title: 'Programs', detail: 'Browse, switch and edit programs' },
  // Its own row: a tester looked in More, Settings and Workout before finding it under Programs (#3517).
  { path: '/programs/focus', title: 'Focus work', detail: 'Extra work added to every workout' },
  { path: '/proposed-additions', title: 'Proposed additions', detail: 'Lifts you might add to a program later' },
  { path: '/calendar', title: 'Calendar', detail: 'Your training calendar' },
  { path: '/supplements', title: 'Supplements', detail: 'What you take and when' },
  { path: '/import', title: 'Import', detail: 'Bring in a training log' },
  { path: '/settings', title: 'Settings', detail: 'Units, maxes, schedule, reminders and more' },
  { path: '/glossary', title: 'Glossary', detail: 'What the training words mean' },
];
