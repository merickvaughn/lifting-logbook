'use client';

import Link from 'next/link';
import { glossaryTerm } from '@lifting-logbook/view-models';
import styles from './SetRows.module.css';

/**
 * The AMRAP set's badge (#2204). It's a disclosure button
 * (https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/), not an `InfoTip`
 * tooltip, because the explanation carries a link: tapping it opens
 * {@link AmrapExplanation} straight after it, so a lifter learns the term
 * without leaving the workout. Its accessible name spells the letters out, so a
 * screen reader says what they mean even while the explanation is closed.
 */
export function AmrapBadge({
  setName,
  expanded,
  controls,
  onToggle,
}: {
  /** The set it's on, named as its other buttons name it (#2413). */
  setName: string;
  expanded: boolean;
  /** The id of the {@link AmrapExplanation} it opens. */
  controls: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.amrapBadge} focus-ring`}
      // Starts with the visible letters, so voice control finds it by them (WCAG 2.5.3).
      aria-label={`AMRAP, as many reps as possible, ${setName}`}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && expanded) {
          e.preventDefault();
          onToggle();
        }
      }}
    >
      AMRAP
    </button>
  );
}

/**
 * The Glossary's AMRAP entry, shown straight after its badge while open. Escape from its link
 * closes it too, and puts focus back on the badge so it isn't lost with the hidden link.
 */
export function AmrapExplanation({ id, hidden, onClose }: { id: string; hidden: boolean; onClose: () => void }) {
  return (
    <p
      id={id}
      className={styles.amrapExplanation}
      hidden={hidden}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        document.querySelector<HTMLElement>(`[aria-controls="${id}"]`)?.focus();
        onClose();
      }}
    >
      {glossaryTerm('amrap').definition}{' '}
      <Link href="/glossary#amrap" className="focus-ring">
        More in the Glossary
      </Link>
    </p>
  );
}
