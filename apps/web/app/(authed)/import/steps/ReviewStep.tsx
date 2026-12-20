import { useMemo } from 'react';
import type { ImportPreviewResponse } from '@lifting-logbook/types';
import { ALL_SLOT_MAP_ALIASES, LIFT_CATALOG } from '@lifting-logbook/core';
import { IMPORT_KIND_LABEL } from '@lifting-logbook/view-models/import';
import { MAX_RENDERED_IMPORT_ERRORS } from '@/lib/import-constants';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';
import { RowReview } from './review/RowReview';
import { TrainingMaxReview } from './review/TrainingMaxReview';

/** The file's rows before the commit: exclusions, lift choices and edits. */
export function ReviewStep({ w, preview }: { w: ImportWizardController; preview: ImportPreviewResponse }) {
  const { state, model } = w;
  const { previewBody, destination } = model;
  const { reviewMaxes, assignErrors } = state;
  // Built once per list of custom lifts, not on every keystroke in the table: the same element
  // lets React skip it (#916).
  const liftCatalog = useMemo(
    () => (
      <datalist id="lift-catalog">
        {[...new Set([...ALL_SLOT_MAP_ALIASES, ...LIFT_CATALOG.map((lift) => lift.name), ...state.customLifts.map((lift) => lift.name)])].map(
          (name) => (
            <option key={name} value={name} />
          ),
        )}
      </datalist>
    ),
    [state.customLifts],
  );
  return (
    // Disabled during the dry run: Commit sends the request it previewed, so an edit made while
    // it's in flight would be left out of the commit (#1123).
    <fieldset className={styles.reviewFields} disabled={state.busy}>
      <h2 className={styles.stepTitle}>Review</h2>
      {state.reviewEditsDiscarded && (
        <p className={styles.infoBox}>
          Changing a column reloaded this file&apos;s rows, so your earlier exclusions, lift
          choices and weight edits were cleared.
        </p>
      )}

      {preview.errors.length > 0 ? (
        <div className={styles.errorBox}>
          <strong>This file has {preview.errors.length} problem(s):</strong>
          <ul className={styles.errorList}>
            {preview.errors.slice(0, MAX_RENDERED_IMPORT_ERRORS).map((e, i) => (
              <li key={`${e.row}-${e.field}-${i}`}>
                Row {e.row}
                {e.field ? ` · ${e.field}` : ''}: {e.message}
              </li>
            ))}
          </ul>
          {/* The heading above already shows the true total, so this line is belt-and-suspenders
              here, kept for consistency with the other capped lists, all driven by the one
              shared constant. */}
          {preview.errors.length > MAX_RENDERED_IMPORT_ERRORS && (
            <p className={styles.errorOverflowNote}>
              …and {preview.errors.length - MAX_RENDERED_IMPORT_ERRORS} more error(s) not
              shown.
            </p>
          )}
        </div>
      ) : previewBody ? (
        <>
          {/* Lift catalog datalist for ambiguous lift-history rows and unrecognised training
              maxes (#1512): DEFAULT_SLOT_MAP's names (ALL_SLOT_MAP_ALIASES), every catalog lift's
              display name (#1116), and this user's custom lifts (#911). A catalog id still
              resolves when typed; it isn't listed because each lift would then show up twice.
              Deduplicated on the exact value: a custom lift with a built-in's exact name would
              otherwise list that name twice. A case variant ("squat" vs. "Squat") stays listed,
              because it is a distinct, reachable key on the server (#911 review, third pass). */}
          {liftCatalog}

          {destination === 'training-maxes' && reviewMaxes !== null ? (
            <TrainingMaxReview w={w} previewBody={previewBody} reviewMaxes={reviewMaxes} />
          ) : (
            <RowReview w={w} previewBody={previewBody} />
          )}
        </>
      ) : (
        <p className={styles.infoBox}>
          {destination && `Destination: ${IMPORT_KIND_LABEL[destination]}. `}
          No problems found — continue to preview the changes.
        </p>
      )}
      {assignErrors && (
        // role="alert": the list appears after the Next click resolves, with focus still on Next,
        // so without it the button just stops advancing silently (#1402 review).
        <div className={styles.errorBox} role="alert">
          <strong>
            These rows can&apos;t be grouped into macrocycles. Exclude them above, or fix
            the file and upload it again:
          </strong>
          <ul className={styles.errorList}>
            {assignErrors.slice(0, MAX_RENDERED_IMPORT_ERRORS).map((e, i) => (
              <li key={`${e.row}-${i}`}>
                Row {e.row}: {e.message}
              </li>
            ))}
          </ul>
          {assignErrors.length > MAX_RENDERED_IMPORT_ERRORS && (
            <p className={styles.errorOverflowNote}>
              …and {assignErrors.length - MAX_RENDERED_IMPORT_ERRORS} more error(s) not
              shown.
            </p>
          )}
        </div>
      )}
      {state.error && <p role="alert" className={styles.errorNote}>{state.error}</p>}
    </fieldset>
  );
}
