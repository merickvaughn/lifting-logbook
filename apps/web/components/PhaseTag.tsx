import type { PhaseTagText } from '@/lib/phases';
import styles from './PhaseTag.module.css';

/**
 * The diet and training phases a date falls in, as a small muted tag such as "Cut · Strength"
 * (#1564), from `phaseTag` in `@/lib/phases`. The shown text doesn't say which value is the diet
 * phase, so a screen reader hears the spoken form instead ("Diet phase Cut, Training phase
 * Strength"), and a pointer gets it as a tooltip. Renders nothing when no phase holds the date.
 */
export default function PhaseTag({ tag }: { tag: PhaseTagText | null | undefined }) {
  if (!tag) return null;
  return (
    <span className={styles.tag} data-testid="phase-tag" title={tag.spoken}>
      <span className={styles.srOnly}>{tag.spoken}</span>
      <span aria-hidden="true">{tag.text}</span>
    </span>
  );
}
