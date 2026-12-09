import styles from './PhaseTag.module.css';

/**
 * The diet and training phases a date falls in, as a small muted tag such as "Cut · Strength"
 * (#1564). The text comes from `phaseTag` in `@/lib/phases`. A screen reader hears "Phases:" first,
 * so the bare words aren't read out of context. Renders nothing when no phase holds the date.
 */
export default function PhaseTag({ tag }: { tag: string | null }) {
  if (tag === null) return null;
  return (
    <span className={styles.tag} data-testid="phase-tag">
      <span className={styles.srOnly}>Phases: </span>
      {tag}
    </span>
  );
}
