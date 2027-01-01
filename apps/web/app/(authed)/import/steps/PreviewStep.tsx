import { IMPORT_KIND_LABEL, trainingMaxPreviewLines } from '@lifting-logbook/view-models/import';
import { CappedList } from '@/components/CappedList';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';

/** What the commit would do, from the dry run of the lifter's Review choices (#1123). */
export function PreviewStep({ w }: { w: ImportWizardController }) {
  const { plannedCommit, commitErrors } = w.state;
  const { unresolvedCount, changedCount } = w.model;
  const excludedCount = (w.model.previewBody?.deltas ?? []).filter((d) => w.state.excludedKeys.has(d.key)).length;
  // Which max each row writes and what it replaces, so a row under another spelling of a stored
  // lift reads as that lift (#3303).
  const maxLines =
    plannedCommit && w.model.destination === 'training-maxes' && w.state.reviewMaxes
      ? trainingMaxPreviewLines(w.state.reviewMaxes, w.model.previewBody?.deltas ?? [], w.state.excludedKeys, {
          mappedMaxLifts: w.model.mappedMaxLifts,
          maxLiftText: w.state.maxLiftText,
        })
      : [];
  return (
    <>
      <h2 className={styles.stepTitle}>Preview changes</h2>
      <div className={styles.countRow} data-testid="import-counts">
        {plannedCommit && (
          <>
            <div className={styles.countPill}>
              <span className={styles.countValue}>{plannedCommit.counts.created}</span>
              <span className={styles.countLabel}>Create</span>
            </div>
            <div className={styles.countPill}>
              <span className={styles.countValue}>{plannedCommit.counts.updated}</span>
              <span className={styles.countLabel}>Update</span>
            </div>
            <div className={styles.countPill}>
              <span className={styles.countValue}>{plannedCommit.counts.skipped}</span>
              <span className={styles.countLabel}>Skip</span>
            </div>
            {/* Rows the lifter left out at Review, which the counts above don't include (#1948). */}
            {excludedCount > 0 && (
              <div className={styles.countPill}>
                <span className={styles.countValue}>{excludedCount}</span>
                <span className={styles.countLabel}>Excluded</span>
              </div>
            )}
          </>
        )}
        {unresolvedCount > 0 && (
          <div className={styles.countPill}>
            <span className={styles.countValue}>{unresolvedCount}</span>
            <span className={styles.countLabel}>Unresolved</span>
          </div>
        )}
      </div>

      {plannedCommit && excludedCount > 0 && (
        <p className={styles.stepHint} data-testid="import-excluded-note">
          {excludedCount === 1 ? 'The row you excluded is' : `The ${excludedCount} rows you excluded are`} left
          out. The counts above are the rows this import will write or skip.
        </p>
      )}

      {maxLines.length > 0 && (
        <div>
          <p id="import-preview-maxes" className={styles.deltaWeekHeading}>
            Training maxes this import writes
          </p>
          <ul className={styles.previewMaxList} aria-labelledby="import-preview-maxes">
            {maxLines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {unresolvedCount > 0 && (
        <p className={styles.errorNote}>
          This file can&apos;t be imported until {unresolvedCount === 1 ? 'that row is' : 'those rows are'}{' '}
          fixed or excluded. Go back to Review to resolve {unresolvedCount === 1 ? 'it' : 'them'}.
        </p>
      )}

      {changedCount > 0 && (
        <p className={styles.stepHint} data-testid="import-changed-note">
          {changedCount} skipped {changedCount === 1 ? 'row differs' : 'rows differ'} from the set
          already stored, in weight or reps. The stored {changedCount === 1 ? 'set stays' : 'sets stay'} as{' '}
          {changedCount === 1 ? 'it is' : 'they are'}, so this upload won&apos;t apply{' '}
          {changedCount === 1 ? 'that change' : 'those changes'}.
        </p>
      )}

      {plannedCommit?.counts.split && (
        <div className={styles.splitCard}>
          <p className={styles.stepHint}>
            Also routing to {IMPORT_KIND_LABEL[plannedCommit.counts.split.destination]}:
          </p>
          <div className={styles.countRow} data-testid="import-split-counts">
            <div className={styles.countPill}>
              <span className={styles.countValue}>{plannedCommit.counts.split.created}</span>
              <span className={styles.countLabel}>Create</span>
            </div>
            <div className={styles.countPill}>
              <span className={styles.countValue}>{plannedCommit.counts.split.updated}</span>
              <span className={styles.countLabel}>Update</span>
            </div>
            <div className={styles.countPill}>
              <span className={styles.countValue}>{plannedCommit.counts.split.skipped}</span>
              <span className={styles.countLabel}>Skip</span>
            </div>
          </div>
        </div>
      )}

      {commitErrors && (
        <div role="alert" className={styles.errorBox}>
          <strong>{plannedCommit ? 'Commit failed:' : "This file can't be imported yet:"}</strong>
          <CappedList
            items={commitErrors.errors}
            total={commitErrors.errorTotal}
            kind="error"
            listClassName={styles.errorList}
            noteClassName={styles.errorOverflowNote}
            renderItem={(e, i) => (
              <li key={`${e.row}-${i}`}>
                Row {e.row}: {e.message}
              </li>
            )}
          />
        </div>
      )}
    </>
  );
}
