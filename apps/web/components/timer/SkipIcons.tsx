// The two ways past a paused phase (#2397): skip and start running, or skip and stay paused.
// Both draw the usual "next" mark (a triangle against a bar); staying paused adds the Pause
// button's two bars. Decorative: each button carries its name in words.

// Inline, on the words' line: the app's base styles make an svg a block of its own.
const ICON = {
  width: '1.1em',
  height: '1em',
  'aria-hidden': true,
  focusable: false,
  style: { display: 'inline-block' },
} as const;

/** Next, then run: the "next" mark alone, as on a media player. */
export function SkipAndStartIcon() {
  return (
    <svg {...ICON} viewBox="0 0 18 16" fill="currentColor">
      <path d="M2 2.5 11 8 2 13.5Z" />
      <rect x="12" y="2.5" width="2.5" height="11" rx="0.5" />
    </svg>
  );
}

/** Next, then wait: a smaller "next" mark followed by the two bars of Pause. */
export function SkipStayPausedIcon() {
  return (
    <svg {...ICON} viewBox="0 0 18 16" fill="currentColor">
      <path d="M0.5 3.5 6.5 8 0.5 12.5Z" />
      <rect x="7" y="3.5" width="1.75" height="9" rx="0.4" />
      <rect x="11" y="2.5" width="2.25" height="11" rx="0.5" />
      <rect x="15" y="2.5" width="2.25" height="11" rx="0.5" />
    </svg>
  );
}

/**
 * What the main button does while paused, for its accessible name: "End set and start". Not "and
 * resume", which a search for the Resume button beside it would also find.
 */
export function skipAndStartName(label: string): string {
  return label.startsWith('Start') ? label : `${label} and start`;
}

/**
 * The name of the button that skips and keeps the pause, from the label of what it skips, which is
 * `primaryActionLabel` for a phase not run over: "End set, stay paused", "Skip rest, stay paused".
 */
export function skipStayPausedName(label: string): string {
  return `${label}, stay paused`;
}
