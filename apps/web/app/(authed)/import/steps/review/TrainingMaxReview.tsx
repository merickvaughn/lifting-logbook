import type { ImportPreview } from '@lifting-logbook/types';
import { formatWeight } from '@lifting-logbook/core';
import { remainingCollisionRows, unchangedMaxesNote, type EditableMax } from '@lifting-logbook/view-models/import';
import SpellingCollisionNotice from '../../SpellingCollisionNotice';
import type { ImportWizardController } from '../../wizard/useImportWizard';
import styles from '../../import.module.css';
import { LiftMapField, RememberToggle } from './LiftMapField';

/** A training-max file's rows as an editable list: weights, lift mappings and removals. */
export function TrainingMaxReview({
  w,
  previewBody,
  reviewMaxes,
}: {
  w: ImportWizardController;
  previewBody: ImportPreview;
  reviewMaxes: EditableMax[];
}) {
  const { state, dispatch, model, review, props } = w;
  const { excludedKeys } = state;
  const exactKnownLiftKeys = model.lifts.exact;
  // Rows stored unchanged aren't listed, so the list says why it's shorter than the file (#3518).
  const unchanged = unchangedMaxesNote(reviewMaxes, previewBody.deltas, excludedKeys);
  return (
    <>
      <p className={styles.stepHint}>Edit weights or remove rows before committing.</p>
      {unchanged && (
        <p className={styles.stepHint} data-testid="import-unchanged-maxes">
          {unchanged}
        </p>
      )}
      {reviewMaxes.some((row) => !excludedKeys.has(row.lift) && !exactKnownLiftKeys.has(row.lift)) && (
        <p className={styles.stepHint}>
          A lift with a box beside it isn&apos;t one the app knows. Where a catalog lift is
          close, it&apos;s filled in for you to check. Pick the lift it is, or leave the box
          empty to keep the name from the file.
        </p>
      )}
      {previewBody.spellingCollisions?.map((collision) => (
        <SpellingCollisionNotice
          key={collision.key}
          label={collision.label}
          kind="max"
          rows={remainingCollisionRows(collision, state.keptSpellings).map((row) => ({
            ...row,
            value: `${row.weight} lbs`,
            date: row.dateUpdated,
          }))}
          onKeep={(row, name, classification) =>
            review.handleKeepAsCustom('max', name, classification, review.keepMaxRow(collision, row))
          }
        />
      ))}
      <ul className={styles.maxEditList} aria-label="Training maxes to import">
        {reviewMaxes
          .filter((row) => !excludedKeys.has(row.lift))
          .map((row, index) => {
            const liftName = row.label;
            // The server keeps a name it doesn't know as written, so offer to map it (#1512).
            const unrecognised = !exactKnownLiftKeys.has(row.lift);
            const mapText = state.maxLiftText.get(row.lift) ?? '';
            const unmatched = mapText.trim() !== '' && !model.mappedMaxLifts.has(row.lift);
            const clash = model.maxLiftClashes.get(row.lift);
            const mapHint = unmatched
              ? 'No lift matches'
              : clash !== undefined
                ? `${clash} is also in this file, and only one max per lift is kept. Map this row to another lift, or remove one of them.`
                : null;
            return (
              <li key={row.lift} className={styles.maxEditRow}>
                <span className={styles.maxEditLift}>{liftName}</span>
                {unrecognised && (
                  <LiftMapField
                    name={liftName}
                    value={mapText}
                    hint={mapHint}
                    suggested={mapText !== '' && model.suggestedNames.get(row.lift) === mapText}
                    hintId={`max-map-hint-${index}`}
                    suggestedId={`max-suggested-${index}`}
                    remember={<RememberToggle w={w} spelling={row.lift} />}
                    onChange={(text) => dispatch({ type: 'maxLiftTextChanged', lift: row.lift, text })}
                  />
                )}
                <input
                  type="number"
                  className={styles.maxEditWeight}
                  value={row.weight}
                  min={1}
                  step="0.01"
                  aria-label={`Weight for ${liftName}`}
                  // An edited max is dated today, not with the file's date.
                  onChange={(e) => dispatch({ type: 'maxWeightChanged', lift: row.lift, weight: e.target.value })}
                />
                <span className={styles.stepHint}>lbs</span>
                {props.unit !== 'lbs' && row.weight !== '' && !isNaN(Number(row.weight)) && (
                  <span className={styles.stepHint}>
                    ≈ {formatWeight(Number(row.weight), 'lbs', props.unit)}
                  </span>
                )}
                <button
                  type="button"
                  className={styles.maxEditRemove}
                  onClick={() => dispatch({ type: 'rowExcluded', key: row.lift })}
                  aria-label={`Remove ${liftName}`}
                >
                  ×
                </button>
              </li>
            );
          })}
      </ul>
      {reviewMaxes.filter((r) => !excludedKeys.has(r.lift)).length === 0 && (
        <p className={styles.infoBox}>
          {model.trainingMaxRowsToSend === 0
            ? 'All rows removed. Nothing will be imported.'
            : 'Every row left matches your stored maxes, so nothing will change.'}
        </p>
      )}
    </>
  );
}
