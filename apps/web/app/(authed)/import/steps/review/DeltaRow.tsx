import { memo } from 'react';
import type { ImportDelta, LiftClassification } from '@lifting-logbook/types';
import { LIFT_CLASSIFICATIONS } from '@lifting-logbook/view-models/import';
import type { WizardDispatch } from '../../wizard/types';
import type { ImportWizardController } from '../../wizard/useImportWizard';
import styles from '../../import.module.css';
import { RememberCheckbox } from './LiftMapField';

/**
 * What one row shows, read from the wizard. Every value is a primitive or an object the wizard
 * keeps until that row changes, so a keystroke in one row leaves the others' props equal and
 * `memo` skips them: the table has up to 5,000 rows (#916).
 */
export function deltaRowValues(w: ImportWizardController, d: ImportDelta) {
  const { state, model } = w;
  const rowIndex = d.rowIndex;
  // rawLiftValue (untrimmed) drives the controlled input's `value`: trimming it there would eat a
  // just-typed trailing space on every keystroke, breaking multi-word names. The trimmed value is
  // for comparisons only (empty-check, known-name lookup).
  const storedLiftValue = model.rowLiftText(d);
  const liftText = model.lifts.customNames.get(storedLiftValue) ?? storedLiftValue;
  const trimmed = liftText.trim();
  const spelling = d.originalLift;
  return {
    d,
    // The API names a lift once, so rows spelling it differently would read the same. They read
    // as the file wrote them (#1169).
    label: (rowIndex !== undefined && model.goalRowSpellings.get(rowIndex)) || d.label,
    excluded: state.excludedKeys.has(d.key),
    selected: state.selectedKeys.has(d.key),
    liftText,
    suggested: spelling !== undefined && trimmed !== '' && model.suggestedNames.get(spelling) === trimmed,
    // Case-insensitive: an exact-case-only check let a case variant of a valid name create a
    // shadowed duplicate.
    known: model.lifts.canonical.has(trimmed.toLowerCase()),
    // A different row creating the same submitted name.
    nameBusy: model.busyLiftNames.has(trimmed),
    draft: rowIndex !== undefined ? state.createDrafts.get(rowIndex) : undefined,
    // Whether "Remember for future imports" shows, and if so whether it is ticked (#1574).
    remember:
      model.rememberRowKeys.has(d.key) && spelling !== undefined && model.rememberableLifts.has(spelling)
        ? !state.forgottenLifts.has(spelling)
        : undefined,
  };
}

export type DeltaRowProps = ReturnType<typeof deltaRowValues> & {
  dispatch: WizardDispatch;
  /** Stable across renders, so it doesn't defeat `memo`. */
  onSelectClick: (key: string, shift: boolean) => void;
  /** Stable across renders, so it doesn't defeat `memo`. */
  onCreateLift: (name: string, originalLift: string, rowIndex: number, classification: LiftClassification) => void;
};

/**
 * One row of Review's table. An ambiguous row takes a lift name, and offers to create it when no
 * lift matches (#911).
 */
export const DeltaRow = memo(function DeltaRow({
  d,
  label: rowLabel,
  excluded,
  selected,
  liftText: rawLiftValue,
  suggested: suggestedLift,
  known,
  nameBusy,
  draft,
  remember,
  dispatch,
  onSelectClick,
  onCreateLift,
}: DeltaRowProps) {
  const isAmbiguous = d.status === 'ambiguous';
  const rowIndex = d.rowIndex;
  const currentLiftValue = rawLiftValue.trim();
  const suggestedId = `row-suggested-${d.rowIndex}`;
  const showCreateNew =
    isAmbiguous &&
    !excluded &&
    rowIndex !== undefined &&
    // ImportDelta.originalLift is typed string | undefined. validateLiftImportSoft never produces
    // undefined (a blank cell and a missing Lift column both normalize to ''), but a future
    // preview-building path could, and without this guard typing any name into such a row would
    // enable an always-no-op Create button (#911 review, second and fourth passes).
    d.originalLift !== undefined &&
    currentLiftValue !== '' &&
    !known;

  return (
    <tr
      className={[
        excluded ? styles.deltaExcluded : '',
        d.status === 'incomplete' ? styles.deltaIncomplete : '',
        isAmbiguous ? styles.deltaAmbiguous : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <td>
        <input
          type="checkbox"
          className={styles.deltaCheckbox}
          checked={selected}
          readOnly
          onClick={(e) => onSelectClick(d.key, e.shiftKey)}
          aria-label={`Select ${rowLabel}`}
        />
      </td>
      <td className={styles.deltaLabel}>
        {isAmbiguous && !excluded ? (
          <>
            <input
              type="text"
              list="lift-catalog"
              className={styles.ambiguousInput}
              // Disabled while this row's own create is in flight: a mid-flight retype would
              // otherwise be silently overwritten on resolve (#911 review, sixth pass).
              disabled={draft?.busy ?? false}
              // Controlled (not defaultValue) so a programmatic resolution (batch-resolve on
              // create, or the 409 self-heal) is always visibly reflected, and can never silently
              // diverge from what's submitted at commit. A keystroke re-renders only this row,
              // since the others' props don't change (#916).
              value={rawLiftValue}
              placeholder="Type a lift name…"
              aria-label={`Lift name for row ${d.rowIndex}`}
              aria-describedby={suggestedLift ? suggestedId : undefined}
              onChange={(e) => {
                if (d.rowIndex === undefined) return;
                // Always set, including '', never delete: the input is controlled off
                // liftOverrides, so deleting the entry made the field snap back to the file's
                // text and it could never be cleared (#911 review, second pass). A cleared row
                // stays unresolved, which blocks the commit until it's fixed or excluded. A prior
                // create error is about the old value, so the reducer clears it (third pass).
                dispatch({ type: 'liftTextChanged', rowIndex: d.rowIndex, text: e.target.value });
              }}
            />
            {suggestedLift && (
              <span id={suggestedId} className={styles.stepHint}>
                Suggested for &quot;{d.originalLift}&quot;
              </span>
            )}
            {remember !== undefined && d.originalLift !== undefined && (
              <RememberCheckbox spelling={d.originalLift} checked={remember} dispatch={dispatch} />
            )}
            {showCreateNew && rowIndex !== undefined && (
              <div className={styles.createLiftAffordance}>
                <span className={styles.createLiftPrompt}>
                  No match — create &quot;{currentLiftValue}&quot; as a
                  new lift
                </span>
                <div className={styles.chipRow}>
                  {LIFT_CLASSIFICATIONS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className={`${styles.chip} ${draft?.classification === c.value ? styles.chipActive : ''}`}
                      aria-pressed={draft?.classification === c.value}
                      // Disabled while busy for the same reason the remap input is: a mid-flight
                      // change here would show a classification the in-flight POST doesn't carry.
                      disabled={draft?.busy ?? false}
                      onClick={() => dispatch({ type: 'createDraftClassified', rowIndex, classification: c.value })}
                    >
                      {c.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={styles.createLiftConfirm}
                    disabled={
                      !draft?.classification ||
                      // This row's own in-flight create, and a different row creating the same
                      // submitted name.
                      draft?.busy ||
                      nameBusy
                    }
                    aria-label={`Create "${currentLiftValue}" as a new lift`}
                    onClick={() => {
                      // Guarded rather than falling back to currentLiftValue, which would
                      // silently match no row at all (#911 review).
                      if (!draft?.classification || d.originalLift === undefined) return;
                      onCreateLift(currentLiftValue, d.originalLift, rowIndex, draft.classification);
                    }}
                  >
                    {draft?.busy ? 'Creating…' : 'Create'}
                  </button>
                </div>
                {draft?.error && (
                  <span className={styles.createLiftError}>{draft.error}</span>
                )}
              </div>
            )}
          </>
        ) : (
          rowLabel
        )}
      </td>
      <td>
        <span
          className={`${styles.kindBadge} ${
            d.kind === 'create'
              ? styles.deltaKindCreate
              : d.kind === 'update'
                ? styles.deltaKindUpdate
                : styles.deltaKindSkip
          }`}
        >
          {/* Strikethrough alone didn't say the row is left out (#1948). */}
          {excluded ? 'excluded' : (d.status ?? d.kind)}
        </span>
      </td>
      <td className={styles.deltaChange}>
        {d.kind === 'update'
          ? `${d.before} → ${d.after}`
          : d.kind === 'create'
            ? // An incomplete row has no value to show, so its reason goes here instead of an
              // empty cell (#1402).
              (d.after ?? d.message)
            : // A skipped complex says why (#1514).
              (d.message ?? 'unchanged')}
        {d.message && d.after && d.kind !== 'skip' && !d.status && (
          <span className={styles.deltaMessage}>{d.message}</span>
        )}
      </td>
      <td>
        {!excluded ? (
          <button
            type="button"
            className={styles.maxEditRemove}
            aria-label={`Exclude ${rowLabel}`}
            onClick={() => dispatch({ type: 'rowExcluded', key: d.key })}
          >
            ×
          </button>
        ) : (
          <button
            type="button"
            className={styles.undoExclude}
            aria-label={`Re-include ${rowLabel}`}
            onClick={() => dispatch({ type: 'rowIncluded', key: d.key })}
          >
            ↩
          </button>
        )}
      </td>
    </tr>
  );
});
