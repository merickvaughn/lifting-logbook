'use client';

import { shortDate, type PhaseFocusSuggestion } from '@lifting-logbook/view-models';
import { focusBlockSummary } from '@/lib/focusDisplay';
import { stretchLabel } from '@/lib/phases';
import { AreaDot } from './FocusBlockCard';
import styles from './focus.module.css';

/** Offers the focus block a current or coming training phase suggests (#2478). The parent saves. */
export default function PhaseSuggestion({
  suggestion: { stretch, block },
  today,
  held,
  onAdd,
  onDismiss,
}: {
  suggestion: PhaseFocusSuggestion;
  today: string;
  /**
   * While another create is unanswered or the blocks are out of date, so one click can't add two.
   * The button is `aria-disabled`, not `disabled`, so keyboard focus stays on it (#2518); the
   * parent ignores a press while held.
   */
  held: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const phase = `${stretchLabel(stretch)} phase`;
  return (
    <section className={styles.prompt} aria-label={`Focus block for your ${phase}`}>
      <p className={styles.promptTitle}>
        <AreaDot area={block.area} />
        Your {phase} {stretch.startDate <= today ? 'started' : 'starts'} {shortDate(stretch.startDate)}
      </p>
      <p className={styles.promptBody}>
        A {block.area} focus block would go with it. {focusBlockSummary(block)}
      </p>
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary} focus-ring`}
          aria-disabled={held || undefined}
          onClick={onAdd}
        >
          Add {block.area} focus block
        </button>
        <button type="button" className={`${styles.btn} ${styles.btnGhost} focus-ring`} onClick={onDismiss}>
          Don’t suggest for this phase
        </button>
      </div>
    </section>
  );
}
