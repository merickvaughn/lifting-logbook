'use client';

import type { ReactNode, Ref } from 'react';
import styles from './WorkoutLogger.module.css';

/** What a complex does to training maxes (#1744), which only a complex's card says. */
export const COMPLEX_MAXES_NOTE = 'One weight for every lift. Doesn’t change your training maxes.';

/** What a superset or circuit does to training maxes (#1744). */
export const GROUP_MAXES_NOTE = 'Each lift at its own weight. Moves your training maxes as usual.';

/**
 * The card every kind of group is logged on (#1744): a superset, a circuit or a complex (#1496). It
 * names the group, says what its kind does to training maxes, and holds the group's controls and
 * its body: a complex's rounds at one weight, or a superset's or circuit's rounds of each lift's own
 * sets. A region named by its heading, which takes focus when the group is made.
 */
export default function GroupCard({
  id,
  heading,
  level = 3,
  kind,
  maxesNote,
  headingRef,
  controls,
  children,
}: {
  /** The heading's id, which names the region. */
  id: string;
  heading: string;
  /** 2 where the card is a position of the logger, a peer of a lift's heading; 3 under a section. */
  level?: 2 | 3;
  /** The kind as the lifter reads it, where the heading doesn't say it: "Complex". */
  kind?: string;
  maxesNote: string;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The group's own controls, such as Ungroup. */
  controls?: ReactNode;
  children: ReactNode;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section className={styles.complexCard} aria-labelledby={id}>
      <Heading
        id={id}
        className={styles.complexName}
        ref={headingRef}
        tabIndex={-1}
        // The logger moves focus to the heading of the position it shows.
        {...(level === 2 && { 'data-position-heading': '' })}
      >
        {heading}
      </Heading>
      <p className={styles.complexNote}>
        {kind && <>{kind}. </>}
        {maxesNote}
      </p>
      {controls}
      {children}
    </section>
  );
}
