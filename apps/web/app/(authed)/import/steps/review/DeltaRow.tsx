import type { ImportDelta } from '@lifting-logbook/types';
import { LIFT_CLASSIFICATIONS } from '@lifting-logbook/view-models/import';
import type { ImportWizardController } from '../../wizard/useImportWizard';
import styles from '../../import.module.css';
import { RememberToggle } from './LiftMapField';

/**
 * One row of Review's table. An ambiguous row takes a lift name, and offers to create it when no
 * lift matches (#911).
 */
export function DeltaRow({ w, d }: { w: ImportWizardController; d: ImportDelta }) {
  const { state, dispatch, model, review } = w;
  const excluded = state.excludedKeys.has(d.key);
  const selected = state.selectedKeys.has(d.key);
  const isAmbiguous = d.status === 'ambiguous';

  // #911: derive "no known match" reactively from the current typed/selected value (liftOverrides
  // holds it once the user has interacted; otherwise it's still the original raw text).
  const rowIndex = d.rowIndex;
  // The API names a lift once, so rows spelling it differently would read the same. They read as
  // the file wrote them (#1169).
  const rowLabel = (rowIndex !== undefined && model.goalRowSpellings.get(rowIndex)) || d.label;
  // rawLiftValue (untrimmed) drives the controlled input's `value`: trimming it there would eat a
  // just-typed trailing space on every keystroke, breaking multi-word names. currentLiftValue
  // (trimmed) is for comparisons only (empty-check, known-name lookup).
  const storedLiftValue = model.rowLiftText(d);
  const rawLiftValue = model.lifts.customNames.get(storedLiftValue) ?? storedLiftValue;
  const currentLiftValue = rawLiftValue.trim();
  const suggestedLift =
    d.originalLift !== undefined && currentLiftValue !== '' && model.suggestedNames.get(d.originalLift) === currentLiftValue;
  const suggestedId = `row-suggested-${d.rowIndex}`;
  const draft = rowIndex !== undefined ? state.createDrafts.get(rowIndex) : undefined;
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
    // Case-insensitive: an exact-case-only check let a case variant of a valid name create a
    // shadowed duplicate.
    !model.lifts.canonical.has(currentLiftValue.toLowerCase());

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
          onClick={(e) =>
            dispatch({
              type: 'rowSelectToggled',
              key: d.key,
              shift: e.shiftKey,
              keys: model.visibleDeltas.map((v) => v.key),
            })
          }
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
              // diverge from what's submitted at commit. Every keystroke here re-renders the
              // delta table (up to 5,000 rows), tracked as #916.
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
            {model.rememberRowKeys.has(d.key) && <RememberToggle w={w} spelling={d.originalLift} />}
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
                      model.busyLiftNames.has(currentLiftValue)
                    }
                    aria-label={`Create "${currentLiftValue}" as a new lift`}
                    onClick={() => {
                      // Guarded rather than falling back to currentLiftValue, which would
                      // silently match no row at all (#911 review).
                      if (!draft?.classification || d.originalLift === undefined) return;
                      void review.handleCreateLift(currentLiftValue, d.originalLift, rowIndex, draft.classification);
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
}
