'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import buttons from '@/components/button.module.css';
import type { Loaded } from '@/lib/useLoaded';
import styles from './NextMacrocycleForm.module.css';

/** A step of the next-macrocycle form: its heading, which takes focus as the step opens, and the way back. */
export function StepCard({
  title,
  headingLevel: Heading,
  onBack,
  unsaved = false,
  saving = false,
  children,
}: {
  title: string;
  headingLevel: 'h2' | 'h3';
  onBack: () => void;
  /** Something chosen or typed here isn't saved, so going back drops it and the button says so. */
  unsaved?: boolean;
  /** A save is running. Going back waits for it, so the lifter sees how it went. */
  saving?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className={styles.card} aria-labelledby={id}>
      <Heading id={id} className={styles.heading} ref={heading} tabIndex={-1}>
        {title}
      </Heading>
      {children}
      <button
        type="button"
        className={unsaved ? buttons.button : buttons.primary}
        disabled={saving}
        onClick={onBack}
      >
        {unsaved ? 'Back without saving' : 'Back to review'}
      </button>
    </section>
  );
}

/** A link to the page that owns a step's setting. A new tab, so the choices made in the form stay. */
export function SettingsLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <>
      <Link href={href} target="_blank" rel="noopener">
        {children}
      </Link>{' '}
      (opens in a new tab)
    </>
  );
}

/** A read that failed, on Review or in a step. None of these reads holds up Start, and it says so. */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <span className={styles.errorInline} role="alert">
      {what} couldn’t be loaded. You can still start.{' '}
      <button type="button" className={styles.linkButton} onClick={onRetry} aria-label={`Try again to load ${what}`}>
        Try again
      </button>
    </span>
  );
}

/** Joins names as a sentence does: "a, b and c". */
const inWords = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * Tells a screen reader once that the reads on screen have finished, whose values replace
 * "Loading…" without a sound (#2449). It names those that loaded, as a failed one is an alert of
 * its own. It says nothing when everything had loaded before it opened, as on coming back to Review.
 */
export function LoadedStatus({ reads }: { reads: [name: string, read: Pick<Loaded<unknown>, 'data' | 'failed'>][] }) {
  const pending = reads.some(([, read]) => read.data === null && !read.failed);
  const [waited, setWaited] = useState(pending);
  if (pending && !waited) setWaited(true);
  const loaded = inWords(reads.filter(([, read]) => read.data !== null).map(([name]) => name));
  return (
    <p role="status" className={styles.srOnly}>
      {waited && !pending && loaded && `${loaded.charAt(0).toUpperCase()}${loaded.slice(1)} loaded.`}
    </p>
  );
}

/** What was read, or where the read stands. */
export function WhenLoaded<T>({
  read,
  what,
  children,
}: {
  read: Pick<Loaded<T>, 'data' | 'failed' | 'retry'>;
  /** The thing read, as it starts a sentence: "Your focus blocks". */
  what: string;
  children: (data: T) => ReactNode;
}) {
  if (read.failed) return <LoadError what={what} onRetry={read.retry} />;
  if (read.data === null) return <>Loading…</>;
  return <>{children(read.data)}</>;
}
