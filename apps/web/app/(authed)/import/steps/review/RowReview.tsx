import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { ImportPreview } from '@lifting-logbook/types';
import { writtenGoalRows, type ReviewFilter } from '@lifting-logbook/view-models/import';
import SelectAllCheckbox from '@/components/SelectAllCheckbox';
import SpellingCollisionNotice from '../../SpellingCollisionNotice';
import type { ImportWizardController } from '../../wizard/useImportWizard';
import styles from '../../import.module.css';
import { DeltaRow, deltaRowValues, type DeltaRowProps } from './DeltaRow';
import { LiftMapField, RememberToggle } from './LiftMapField';

/**
 * Every file but a training-max one at Review: names to map, rows to fix, the filter chips, bulk
 * exclusion and the table of rows.
 */
export function RowReview({ w, previewBody }: { w: ImportWizardController; previewBody: ImportPreview }) {
  const { state, dispatch, model, review } = w;
  const { pendingUnknownLifts, needsLiftCount, reviewCounts } = model;
  const { reviewFilter } = state;
  const setFilter = (filter: ReviewFilter) => dispatch({ type: 'set', patch: { reviewFilter: filter } });
  const excludedCount = previewBody.deltas.filter((d) => state.excludedKeys.has(d.key)).length;
  const shownKeys = model.visibleDeltas.map((d) => d.key);
  // One string, so the effect below runs when the shown rows change, not on every render.
  const shownKeyList = JSON.stringify(shownKeys);
  // A row the filter hides is unticked, so Exclude selected never acts on a row out of sight (#2309).
  useEffect(() => {
    dispatch({ type: 'selectionPruned', keys: JSON.parse(shownKeyList) as string[] });
  }, [dispatch, shownKeyList]);
  // The rows' handlers keep one identity across renders, so a keystroke in one row doesn't
  // re-render the rest; each call reads this render's wizard (#916).
  const latest = useRef(w);
  latest.current = w;
  const onSelectClick = useCallback((key: string, shift: boolean) => {
    const { dispatch: send, model: current } = latest.current;
    send({ type: 'rowSelectToggled', key, shift, keys: current.visibleDeltas.map((v) => v.key) });
  }, []);
  const onCreateLift = useCallback<DeltaRowProps['onCreateLift']>((...args) => {
    void latest.current.review.handleCreateLift(...args);
  }, []);
  // What the header checkbox's last click did, for a screen reader (#2309).
  // `n` keys it, so a note the same as the last one is still read.
  const [selectionNote, setSelectionNote] = useState({ text: '', n: 0 });
  return (
    <>
      {/* A program-spec, complexes or goal file's names the app doesn't know, one box per name,
          applied to every row using it (#1575). */}
      {pendingUnknownLifts.length > 0 && (
        <div className={styles.infoBox}>
          <p>
            {pendingUnknownLifts.length === 1
              ? "This file names a lift the app doesn't know."
              : `This file names ${pendingUnknownLifts.length} lifts the app doesn't know.`}{' '}
            Where a catalog lift is close, it&apos;s filled in for you to check. Pick the lift
            each one is, or exclude the rows that use it.
          </p>
          <ul className={styles.maxEditList} aria-label="Lift names to map">
            {pendingUnknownLifts.map(({ spelling }, index) => {
              const mapText = state.unknownLiftText.get(spelling) ?? '';
              return (
                <li key={spelling} className={styles.maxEditRow}>
                  <span className={styles.maxEditLift}>{spelling}</span>
                  <LiftMapField
                    name={spelling}
                    value={mapText}
                    hint={
                      model.mappedUnknownLifts.has(spelling)
                        ? null
                        : mapText.trim() === ''
                          ? 'Pick a lift'
                          : 'No lift matches'
                    }
                    suggested={mapText !== '' && model.suggestedNames.get(spelling) === mapText}
                    hintId={`unknown-lift-hint-${index}`}
                    suggestedId={`unknown-lift-suggested-${index}`}
                    remember={<RememberToggle w={w} spelling={spelling} />}
                    onChange={(text) => dispatch({ type: 'unknownLiftTextChanged', spelling, text })}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {previewBody.goalSpellingCollisions?.map((collision) => (
        <SpellingCollisionNotice
          key={collision.key}
          kind="goal"
          label={collision.label}
          rows={writtenGoalRows(collision, previewBody.deltas, state.excludedKeys)}
          onKeep={(row, name, classification) =>
            review.handleKeepAsCustom('goal', name, classification, (lift) => review.keepGoalRow(row, lift))
          }
        />
      ))}
      {/* These rows can sit at the end of thousands, and the commit rejects the whole file until
          each is fixed or excluded (#1114). */}
      {needsLiftCount > 0 && (
        <div className={styles.infoBox}>
          <p>
            {needsLiftCount === 1 ? '1 row needs a lift' : `${needsLiftCount} rows need a lift`}{' '}
            before this file can be imported. Pick or create a lift for each one,
            or exclude it.
          </p>
          <button
            type="button"
            className={styles.btnSecondary}
            onClick={() => dispatch({ type: 'needsLiftShown', keys: reviewCounts.needsLiftKeys })}
          >
            Show rows that need a lift
          </button>
        </div>
      )}
      {reviewCounts.incomplete > 0 && (
        <div className={styles.infoBox}>
          <p>
            {/* Not "missing a required value": a row is also flagged for a value the import won't
                accept, such as a date before 1970 (#1402). Each row's own reason is in its Value
                cell. */}
            {reviewCounts.incomplete === 1
              ? "1 row can't be imported as it stands"
              : `${reviewCounts.incomplete} rows can't be imported as they stand`}
            . Exclude {reviewCounts.incomplete === 1 ? 'it' : 'them'}, or correct
            the file and upload it again.
          </p>
          <button type="button" className={styles.btnSecondary} onClick={() => setFilter('incomplete')}>
            Show incomplete rows
          </button>
        </div>
      )}

      {/* Filter chips */}
      <div className={styles.reviewFilter} aria-label="Filter rows">
        {(['all', 'new', 'updates', 'skips'] as ReviewFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            className={`${styles.chip} ${reviewFilter === f ? styles.chipActive : ''}`}
            onClick={() => setFilter(f)}
          >
            {f === 'all' ? 'All' : f === 'new' ? 'New' : f === 'updates' ? 'Updates' : 'Skips'}
          </button>
        ))}
        {model.hasIncomplete && (
          <button
            type="button"
            className={`${styles.chip} ${reviewFilter === 'incomplete' ? styles.chipActive : ''}`}
            onClick={() => setFilter('incomplete')}
          >
            Incomplete
          </button>
        )}
        {model.hasAmbiguous && (
          <button
            type="button"
            className={`${styles.chip} ${reviewFilter === 'ambiguous' ? styles.chipActive : ''}`}
            onClick={() => setFilter('ambiguous')}
          >
            Ambiguous
          </button>
        )}
      </div>

      {/* How many rows are left out, as the lifter excludes them (#1948). Always mounted, so the
          change is announced. */}
      <p className={styles.stepHint} aria-live="polite" data-testid="review-excluded-note">
        {excludedCount > 0 &&
          `${excludedCount === 1 ? '1 row is' : `${excludedCount} rows are`} left out of this import. ↩ on a row puts it back.`}
      </p>

      <p className={styles.srOnly} aria-live="polite" data-testid="review-selection-status">
        <span key={selectionNote.n}>{selectionNote.text}</span>
      </p>

      {/* Bulk actions */}
      {state.selectedKeys.size > 0 && (
        <div className={styles.bulkBar}>
          <span>{state.selectedKeys.size} selected</span>
          <button type="button" className={styles.btnSecondary} onClick={() => dispatch({ type: 'selectedExcluded' })}>
            Exclude selected
          </button>
        </div>
      )}

      {/* Delta table */}
      <table className={styles.deltaTable}>
        <thead>
          <tr>
            <th>
              <SelectAllCheckbox
                label="Select all shown rows"
                total={shownKeys.length}
                selected={shownKeys.filter((k) => state.selectedKeys.has(k)).length}
                onChange={(all) => {
                  dispatch({ type: 'shownSelectionSet', keys: shownKeys, selected: all });
                  setSelectionNote((s) => ({ text: all ? `${shownKeys.length} selected` : 'Selection cleared', n: s.n + 1 }));
                }}
              />
            </th>
            <th>Row</th>
            <th>Kind</th>
            <th>Value</th>
            <th aria-label="Exclude" />
          </tr>
        </thead>
        <tbody>
          {/* A program's rows sit under a heading per week (#1948). */}
          {model.visibleDeltas.map((d, i) => (
            <Fragment key={d.key}>
              {d.week !== undefined && d.week !== model.visibleDeltas[i - 1]?.week && (
                <tr className={styles.deltaWeekRow}>
                  {/* A heading, so a screen reader can move between weeks. */}
                  <th colSpan={5} scope="colgroup">
                    <h3 className={styles.deltaWeekHeading}>Week {d.week}</h3>
                  </th>
                </tr>
              )}
              <DeltaRow {...deltaRowValues(w, d)} dispatch={dispatch} onSelectClick={onSelectClick} onCreateLift={onCreateLift} />
            </Fragment>
          ))}
        </tbody>
      </table>

      {model.visibleDeltas.length === 0 && (
        <p className={styles.infoBox}>No rows match the current filter.</p>
      )}
    </>
  );
}
