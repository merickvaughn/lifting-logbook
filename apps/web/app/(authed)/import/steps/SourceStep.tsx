import Link from 'next/link';
import { importTargetLabel } from '@lifting-logbook/view-models/import';
import { SheetTabsStep } from '../SheetTabsStep';
import type { ImportWizardController } from '../wizard/useImportWizard';
import styles from '../import.module.css';

/** Choosing the program, and the CSV or Google Sheet to import into it (#1111). */
export function SourceStep({ w }: { w: ImportWizardController }) {
  const { state, dispatch, model, props, source } = w;
  const { programs, programsLoadFailed } = props;
  return (
    <>
      <h2 className={styles.stepTitle}>Choose a file and program</h2>
      <p className={styles.stepHint}>
        Drop in any CSV — lift history, training maxes, strength goals, or a program.
        We&apos;ll figure out what it is.
      </p>
      {programsLoadFailed && (
        <p className={styles.errorNote}>
          We couldn&apos;t load all of your programs, so this list may be incomplete. Reload
          the page to try again.
        </p>
      )}
      {programs.length === 0 ? (
        !programsLoadFailed && (
          // Analyze stays off with no program to import into, so say why (#1964).
          <p className={styles.infoBox}>
            Analyze needs a program to import into, and you don&apos;t have one yet. On{' '}
            <Link href="/programs">Programs</Link>, choose one under Browse Programs or build your
            own under My Programs, then come back here.
          </p>
        )
      ) : (
        <div className={styles.field}>
          <label htmlFor="import-program" className={styles.fieldLabel}>
            Program
          </label>
          <select
            id="import-program"
            className={styles.select}
            value={state.programId}
            onChange={(e) => source.selectProgram(e.target.value)}
          >
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {importTargetLabel(p)}
              </option>
            ))}
          </select>
        </div>
      )}
      <fieldset className={`${styles.field} ${styles.sourceFieldset}`}>
        <legend className={styles.fieldLabel}>Import from</legend>
        <div className={styles.chipRow}>
          <label>
            <input
              type="radio"
              name="import-source"
              // A radio with no value reports "on", which some assistive tools read out (#1964).
              value="file"
              checked={state.sourceMode === 'file'}
              onChange={() => dispatch({ type: 'sourceModeSet', mode: 'file' })}
            />{' '}
            Upload a CSV
          </label>
          <label>
            <input
              type="radio"
              name="import-source"
              value="sheet"
              checked={state.sourceMode === 'sheet'}
              onChange={() => dispatch({ type: 'sourceModeSet', mode: 'sheet' })}
            />{' '}
            Google Sheets
          </label>
        </div>
      </fieldset>
      {state.sourceMode === 'file' ? (
        <div className={styles.field}>
          <label htmlFor="import-file" className={styles.fieldLabel}>
            CSV file
          </label>
          <input
            id="import-file"
            type="file"
            accept=".csv"
            className={styles.fileInput}
            onChange={(e) => dispatch({ type: 'set', patch: { file: e.target.files?.[0] ?? null } })}
          />
        </div>
      ) : (
        <>
          <div className={styles.field}>
            <label htmlFor="import-sheet-url" className={styles.fieldLabel}>
              Google Sheets link
            </label>
            <input
              id="import-sheet-url"
              type="url"
              className={styles.select}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              value={state.sheetUrl}
              disabled={state.busy}
              onChange={(e) => dispatch({ type: 'sheetUrlChanged', url: e.target.value })}
            />
            <p className={styles.stepHint}>
              The sheet must be shared as &ldquo;Anyone with the link&rdquo; (Viewer) so we
              can read it. Anyone holding the link can then view it — you can turn sharing
              back off after importing.
            </p>
          </div>
          {state.sheetTabs && (
            <SheetTabsStep
              workbookId={state.workbookId}
              programId={state.programId}
              tabs={state.sheetTabs}
              kinds={model.availableKinds}
              choices={state.tabChoices}
              onChange={(choices) => dispatch({ type: 'tabChoicesChanged', choices })}
              previews={state.tabPreviews}
              onPreview={(key, preview) => dispatch({ type: 'tabPreviewSet', key, preview })}
              onClearFailedPreviews={(keys) => dispatch({ type: 'failedTabPreviewsCleared', keys })}
            />
          )}
        </>
      )}
      {state.error && <p role="alert" className={styles.errorNote}>{state.error}</p>}
    </>
  );
}
