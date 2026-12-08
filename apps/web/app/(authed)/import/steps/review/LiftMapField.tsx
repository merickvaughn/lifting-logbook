import type { ReactNode } from 'react';
import type { ImportWizardController } from '../../wizard/useImportWizard';
import styles from '../../import.module.css';

/**
 * The box that maps a name a file uses to a lift (#1512, #1575): a "Suggested" note when it holds
 * the catalog suggestion, the Remember toggle, and a hint while it needs fixing, both of which
 * describe the box.
 */
export function LiftMapField({
  name,
  value,
  hint,
  suggested,
  hintId,
  suggestedId,
  remember,
  onChange,
}: {
  name: string;
  value: string;
  hint: string | null;
  suggested: boolean;
  hintId: string;
  suggestedId: string;
  remember: ReactNode;
  onChange: (text: string) => void;
}) {
  const describedBy = [suggested ? suggestedId : null, hint !== null ? hintId : null].filter((id) => id !== null).join(' ') || undefined;
  return (
    <>
      <input
        type="text"
        list="lift-catalog"
        className={styles.maxEditMap}
        value={value}
        placeholder="Map to a lift…"
        aria-label={`Lift for ${name}`}
        aria-invalid={hint !== null}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
      />
      {suggested && (
        <span id={suggestedId} className={styles.stepHint}>
          Suggested
        </span>
      )}
      {remember}
      {hint !== null && (
        <span id={hintId} className={styles.stepHint}>
          {hint}
        </span>
      )}
    </>
  );
}

/** "Remember for future imports" for a file spelling mapped to a lift (#1574); ticked by default. */
export function RememberToggle({ w, spelling }: { w: ImportWizardController; spelling: string | undefined }) {
  if (spelling === undefined || !w.model.rememberableLifts.has(spelling)) return null;
  return (
    <label className={styles.stepHint}>
      <input
        type="checkbox"
        checked={!w.state.forgottenLifts.has(spelling)}
        onChange={(e) => w.dispatch({ type: 'rememberToggled', spelling, remember: e.target.checked })}
      />{' '}
      Remember &quot;{spelling}&quot; for future imports
    </label>
  );
}
