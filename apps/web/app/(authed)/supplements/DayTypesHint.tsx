import { isWorkoutSlot } from '@lifting-logbook/core';
import type { SupplementSlot } from '@lifting-logbook/types';
import styles from './supplements.module.css';

/**
 * The note beside a dose's day types. A workout dose needs one ticked, so it asks for one only
 * while none is; once one is ticked a standing "Pick at least one." read like an error (#2223).
 */
export default function DayTypesHint({ slot, ticked }: { slot: SupplementSlot; ticked: number }) {
  if (!isWorkoutSlot(slot)) return <span className={styles.muted}>None ticked = every day.</span>;
  return ticked === 0 ? <span className={styles.muted}>Pick at least one.</span> : null;
}
