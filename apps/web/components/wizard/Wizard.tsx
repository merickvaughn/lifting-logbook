import type { ReactNode } from 'react';
import styles from './Wizard.module.css';

/**
 * The chrome a step-by-step flow shares (#991): a header with the flow's title, "Step N of M" and
 * a progress dot per step, the current step's body, and an action row of Back/Next buttons. The
 * flow owns its steps and which one is current; the shell only draws them. Used by the import
 * wizard and onboarding.
 */
export function Wizard({
  title,
  steps,
  current,
  progressLabel,
  headerExtra,
  showTotal = true,
  wide = false,
  actions,
  children,
}: {
  title: string;
  /** Every step's label, in order. */
  steps: readonly string[];
  /** The current step's index in `steps`. */
  current: number;
  /** The accessible name of the progress dots, such as "Import progress". */
  progressLabel: string;
  /** Lines shown under the step count, such as which tab of a workbook is being imported. */
  headerExtra?: ReactNode;
  /**
   * Whether "Step N" says "of M" and the dots show the steps to come. A flow whose steps aren't
   * settled yet leaves both out, since the dots give the total too.
   */
  showTotal?: boolean;
  /** A wider column, for a step with tables. */
  wide?: boolean;
  /** The action row's buttons. */
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <div className={wide ? `${styles.shell} ${styles.shellWide}` : styles.shell}>
        <header className={styles.header}>
          <h1 className={styles.headerTitle}>{title}</h1>
          {/* Polite, so a screen reader hears the new step when Back or Next changes it (#1860). */}
          <p className={styles.headerSubtitle} aria-live="polite">
            Step {current + 1}
            {showTotal && ` of ${steps.length}`} · {steps[current]}
          </p>
          {headerExtra}
          {/* A list, so each step's name and the current step reach assistive technology; a named
              <span> has no role, so its label and aria-current were dropped (#1955). */}
          <nav aria-label={progressLabel}>
            <ol className={styles.progressDots}>
              {(showTotal ? steps : steps.slice(0, current + 1)).map((label, i) => (
                <li
                  key={label}
                  className={[styles.dot, i === current ? styles.dotActive : '', i < current ? styles.dotDone : '']
                    .filter(Boolean)
                    .join(' ')}
                  aria-current={i === current ? 'step' : undefined}
                >
                  <span className={styles.srOnly}>
                    {label}
                    {i < current ? ', done' : ''}
                  </span>
                </li>
              ))}
            </ol>
          </nav>
        </header>

        <section className={styles.body}>{children}</section>

        <div className={styles.actionRow}>{actions}</div>
      </div>
    </main>
  );
}

/** A line under the step count, in the header's subtitle style. */
export function WizardHeaderLine({ children }: { children: ReactNode }) {
  return <p className={styles.headerSubtitle}>{children}</p>;
}
