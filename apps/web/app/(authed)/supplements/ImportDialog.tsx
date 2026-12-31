'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SupplementDayType, SupplementItem, SupplementSheetTab } from '@lifting-logbook/types';
import { applyImportReview, defaultDecisions, defaultFileDecisions, fileImportBody, fileImportConflict, mapSupplementSheet, readSupplementFile } from '@lifting-logbook/core';
import type { FileImportDecision, ImportDecision, SupplementExportColumn, SupplementFileRow, SupplementImportCandidate } from '@lifting-logbook/core';
import {
  DelimitedTextError,
  FILE_TOO_LARGE,
  MAX_IMPORT_FILE_BYTES,
  SHEET_READ_FAILED,
  decideSheetRow,
  fileChoiceOf,
  fileChoiceOptions,
  fileDecisionOf,
  fileImportCount,
  fileImportLabel,
  fileReviewHint,
  fileRowDosage,
  fileRowMatchText,
  fileRowValues,
  importFailure,
  importMayHaveSaved,
  importSaveFailure,
  parseDelimitedText,
  rowCount,
  sheetDecisionOptions,
  sheetImportCount,
  sheetImportLabel,
  sheetRowDuplicate,
  sheetRowLine,
} from '@lifting-logbook/view-models/supplements';
import { localToday } from '@/lib/calendarDay';
import { fetchSupplementSheet, importSupplements } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { BulkDialog } from './BulkDialogs';
import importStyles from '../import/import.module.css';
import styles from './supplements.module.css';

const DECISIONS: readonly ImportDecision[] = ['active', 'pending', 'skip', 'merge'];

type Step =
  | { kind: 'source' }
  | { kind: 'link' }
  | { kind: 'tab'; tabs: SupplementSheetTab[] }
  | { kind: 'review'; tabs: SupplementSheetTab[]; tab: string; rows: SupplementImportCandidate[] }
  | { kind: 'file' }
  | { kind: 'fileReview'; source: string; columns: SupplementExportColumn[]; rows: SupplementFileRow[] };


/** `File.text()` is missing from the jsdom the tests run in; FileReader works there and in every browser. */
function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

interface Props {
  /** The stack: its items, so a row already in it is flagged, and its day types, which a Dosage names. */
  stack: { items: readonly SupplementItem[]; dayTypes: readonly SupplementDayType[] };
  /** ×, or Esc: nothing was imported. */
  onCancel: () => void;
  /** The import added `added` items and updated `updated` (a file import's; 0 for a sheet's). */
  onDone: (added: number, updated?: number) => void;
}

/**
 * Import supplements (#1379, #2216): pick where from, then the steps for it. From Google Sheets:
 * paste a link, pick the tab, review each row (active, pending or skip; a repeat can be merged into
 * its first row). From a CSV file or pasted copy, as the export writes them: choose the file or
 * paste, then review each row (a row naming an item in the stack updates it, or adds a new one).
 * Each step's heading takes focus when the step changes, and Back keeps what was entered.
 */
export default function ImportDialog({ stack, onCancel, onDone }: Props) {
  const router = useRouter();
  const { items } = stack;
  const [step, setStep] = useState<Step>({ kind: 'source' });
  // Counts step changes, so the new step's heading takes focus after it renders (not on open).
  const [moves, setMoves] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const [url, setUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [decisions, setDecisions] = useState<ImportDecision[]>([]);
  const [fileDecisions, setFileDecisions] = useState<FileImportDecision[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // An import whose answer was lost may have saved, so Import stays off: sending again could add the rows twice.
  const [lost, setLost] = useState(false);

  useEffect(() => {
    if (moves > 0) heading.current?.focus();
  }, [moves]);

  const go = (next: Step) => {
    setError(undefined);
    setStep(next);
    setMoves((n) => n + 1);
  };

  const run = async (op: string, failure: (err: unknown) => string, ctx: Record<string, unknown>, action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      logClientError(op, err, ctx);
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  };

  const load = () => {
    if (busy) return;
    return run('supplements.importFetch', (err) => importFailure(err, SHEET_READ_FAILED), {}, async () => {
      const { tabs } = await fetchSupplementSheet(url.trim());
      go({ kind: 'tab', tabs });
    });
  };

  const pick = (tabs: SupplementSheetTab[], tab: SupplementSheetTab) => {
    const rows = mapSupplementSheet(tab, items);
    if (rows.length === 0) {
      setError(`“${tab.name}” has no Compound column with rows. Pick another tab.`);
      return;
    }
    setDecisions(defaultDecisions(rows));
    go({ kind: 'review', tabs, tab: tab.name, rows });
  };

  /** Reads the file's or the pasted text's rows, and goes to the review. Nothing is sent yet. */
  const readText = (text: string, source: string) => {
    let read;
    try {
      read = readSupplementFile(parseDelimitedText(text), stack);
    } catch (err) {
      if (err instanceof DelimitedTextError) {
        setError(`Couldn’t read ${source}. ${err.message}`);
      } else {
        // Not the file's fault: a reader bug, so it's reported.
        logClientError('supplements.importReadText', err, { length: text.length });
        setError(`Couldn’t read ${source}.`);
      }
      return;
    }
    if (!read.ok) {
      setError(read.error);
      return;
    }
    setFileDecisions(defaultFileDecisions(read.rows));
    go({ kind: 'fileReview', source, columns: read.columns, rows: read.rows });
  };

  const chooseFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    // Cleared, so choosing the same file again still reads it.
    input.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError(FILE_TOO_LARGE);
      return;
    }
    try {
      readText(await readFileText(file), file.name);
    } catch (err) {
      logClientError('supplements.importReadFile', err, { size: file.size });
      setError('Couldn’t open that file. Try choosing it again.');
    }
  };

  /** Sets row `i`'s decision; a row merging into a row now skipped goes back to Active. */
  const decide = (rows: SupplementImportCandidate[], i: number, d: ImportDecision) =>
    setDecisions((prev) => decideSheetRow(prev, rows, i, d));

  /** What a failed import says; one that may have saved reloads the list and keeps Import off. */
  const saveFailure = (err: unknown, sent: boolean, updating: boolean) => {
    if (importMayHaveSaved(err, sent)) {
      setLost(true);
      router.refresh();
    }
    return importSaveFailure(err, sent, updating);
  };

  const commit = (tab: string, rows: SupplementImportCandidate[]) => {
    if (busy) return;
    const reviewed = applyImportReview(rows, decisions);
    let sent = false;
    return run('supplements.import', (err) => saveFailure(err, sent, false), { rows: rows.length, imported: reviewed.length }, async () => {
      const skipped = decisions.filter((d) => d === 'skip').length;
      sent = true;
      await importSupplements({ source: tab, rows: reviewed, skipped }, localToday());
      router.refresh();
      onDone(reviewed.length);
    });
  };

  const commitFile = (source: string, rows: SupplementFileRow[]) => {
    if (busy) return;
    // The body is built inside `run`, so a failure building it is reported like a failed request.
    let sent = false;
    let updating = false;
    return run('supplements.importFile', (err) => saveFailure(err, sent, updating), { rows: rows.length, decisions: fileDecisions.length, updates: fileDecisions.filter((d) => d === 'update').length }, async () => {
      const body = fileImportBody(rows, fileDecisions, source);
      updating = (body.updates ?? []).length > 0;
      sent = true;
      await importSupplements(body, localToday());
      router.refresh();
      onDone(body.rows.length, (body.updates ?? []).length);
    });
  };

  const importing = step.kind === 'review' ? sheetImportCount(step.rows, decisions) : 0;
  const fileCount = step.kind === 'fileReview' ? fileImportCount(step.rows, fileDecisions) : 0;
  const conflict = step.kind === 'fileReview' ? fileImportConflict(step.rows, fileDecisions) : undefined;

  return (
    <BulkDialog id="import-title" title="Import supplements" subtitle="Add or update items from a Google Sheet or a CSV file." busy={busy} onCancel={onCancel}>
      {step.kind === 'source' && (
        <>
          <h3 ref={heading} tabIndex={-1} className={importStyles.stepTitle}>
            Where from?
          </h3>
          <div className={styles.importSources}>
            <button type="button" onClick={() => go({ kind: 'link' })}>
              From Google Sheets
            </button>
            <button type="button" onClick={() => go({ kind: 'file' })}>
              From a CSV file or pasted copy
            </button>
          </div>
          <p className={importStyles.stepHint}>A CSV file or copy is read the way Export writes it, so an exported list comes back as it was.</p>
        </>
      )}
      {step.kind === 'link' && (
        <>
          <h3 ref={heading} tabIndex={-1} className={importStyles.stepTitle}>
            Paste a link
          </h3>
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              void load();
            }}
          >
            <label>
              Google Sheets link
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
            </label>
            <div className={styles.formButtons}>
              <button type="submit" className={styles.primary} disabled={busy || url.trim() === ''}>
                {busy ? 'Reading…' : 'Read sheet'}
              </button>
              <button type="button" disabled={busy} onClick={() => go({ kind: 'source' })}>
                Back
              </button>
            </div>
          </form>
        </>
      )}
      {step.kind === 'tab' && (
        <>
          <h3 ref={heading} tabIndex={-1} className={importStyles.stepTitle}>
            Pick a tab
          </h3>
          {step.tabs.length === 0 ? (
            <p className={importStyles.infoBox}>That sheet has no tabs with rows.</p>
          ) : (
            <ul className={styles.list}>
              {step.tabs.map((t) => (
                <li key={t.name} className={styles.importRow}>
                  {t.skipReason === null ? (
                    <span>
                      <button type="button" onClick={() => pick(step.tabs, t)}>
                        {t.name}
                      </button>{' '}
                      <span className={styles.line2}>{rowCount(mapSupplementSheet(t).length)}</span>
                    </span>
                  ) : (
                    <span>
                      {t.name} <span className={styles.line2}>Not importable: {t.skipReason}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className={styles.formButtons}>
            <button type="button" onClick={() => go({ kind: 'link' })}>
              Back
            </button>
          </div>
        </>
      )}
      {step.kind === 'review' && (
        <>
          <h3 ref={heading} tabIndex={-1} className={importStyles.stepTitle}>
            Review rows
          </h3>
          <p className={importStyles.stepHint}>
            From “{step.tab}”. Mark each row Active, Pending or Skip.
          </p>
          <ul className={styles.list}>
            {step.rows.map((r, i) => {
              const dup = sheetRowDuplicate(step.rows, decisions, i);
              const id = `import-row-${i}`;
              const described = [`${id}-line`, r.inStack ? `${id}-stack` : '', dup ? `${id}-dup` : ''].filter(Boolean).join(' ');
              return (
                <li key={r.index} className={styles.importRow}>
                  <span>
                    <span className={styles.line2}>Row {r.sheetRow}</span> <strong>{r.name}</strong>
                  </span>
                  <span id={`${id}-line`} className={styles.line2}>
                    {sheetRowLine(r)}
                  </span>
                  {r.inStack && (
                    <p id={`${id}-stack`} className={styles.line2}>
                      Already in your stack.
                    </p>
                  )}
                  {dup && (
                    <p id={`${id}-dup`} className={styles.line2}>
                      {dup.text}
                    </p>
                  )}
                  <select
                    aria-label={`${r.name} (row ${r.sheetRow})`}
                    aria-describedby={described}
                    value={decisions[i]}
                    onChange={(e) => decide(step.rows, i, DECISIONS.find((d) => d === e.target.value) ?? 'active')}
                  >
                    {sheetDecisionOptions(step.rows, decisions, i).map((o) => (
                      <option key={o.value} value={o.value} disabled={o.disabled}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
          <div className={styles.formButtons}>
            <button type="button" className={styles.primary} disabled={busy || lost || importing === 0} onClick={() => void commit(step.tab, step.rows)}>
              {busy ? 'Importing…' : sheetImportLabel(importing)}
            </button>
            <button type="button" disabled={busy} onClick={() => go({ kind: 'tab', tabs: step.tabs })}>
              Back
            </button>
          </div>
        </>
      )}
      {step.kind === 'file' && (
        <>
          <h3 ref={heading} tabIndex={-1} className={importStyles.stepTitle}>
            Choose a file or paste
          </h3>
          <div className={styles.form}>
            <label>
              CSV file
              <input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" onChange={(e) => void chooseFile(e.currentTarget)} />
            </label>
            <label>
              Or paste rows copied from a spreadsheet, or CSV text
              <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={5} />
            </label>
            <div className={styles.formButtons}>
              <button type="button" className={styles.primary} disabled={pasted.trim() === ''} onClick={() => readText(pasted, 'the pasted copy')}>
                Read pasted copy
              </button>
              <button type="button" onClick={() => go({ kind: 'source' })}>
                Back
              </button>
            </div>
          </div>
        </>
      )}
      {step.kind === 'fileReview' && (
        <>
          <h3 ref={heading} tabIndex={-1} className={importStyles.stepTitle}>
            Review rows
          </h3>
          <p className={importStyles.stepHint}>
            {fileReviewHint(step.source, step.columns)}
          </p>
          <ul className={styles.list}>
            {step.rows.map((r, i) => {
              const id = `file-row-${i}`;
              const values = fileRowValues(r);
              const described = [`${id}-line`, values ? `${id}-values` : '', `${id}-match`, r.problems.length > 0 ? `${id}-problems` : '']
                .filter(Boolean)
                .join(' ');
              const decision = fileDecisions[i] ?? 'skip';
              const options = fileChoiceOptions(r);
              return (
                <li key={r.index} className={styles.importRow}>
                  <span>
                    <span className={styles.line2}>Line {r.fileRow}</span> <strong>{r.name}</strong>
                  </span>
                  <span id={`${id}-line`} className={styles.line2}>
                    {fileRowDosage(r, stack.dayTypes)}
                  </span>
                  {values && (
                    <span id={`${id}-values`} className={styles.line2}>
                      {values}
                    </span>
                  )}
                  <p id={`${id}-match`} className={styles.line2}>
                    {fileRowMatchText(r)}
                  </p>
                  {r.problems.length > 0 && (
                    <ul id={`${id}-problems`} className={styles.importProblems}>
                      {r.problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}
                  <select
                    aria-label={`${r.name} (line ${r.fileRow})`}
                    aria-describedby={described}
                    value={fileChoiceOf(r, decision)}
                    onChange={(e) => {
                      const choice = options.find((o) => o.value === e.target.value)?.value ?? 'skip';
                      setFileDecisions((prev) => prev.map((x, j) => (j !== i ? x : fileDecisionOf(r, choice))));
                    }}
                  >
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
          <p role="status">{conflict}</p>
          <div className={styles.formButtons}>
            <button type="button" className={styles.primary} disabled={busy || lost || fileCount === 0 || conflict !== undefined} onClick={() => void commitFile(step.source, step.rows)}>
              {busy ? 'Importing…' : fileImportLabel(fileCount)}
            </button>
            <button type="button" disabled={busy} onClick={() => go({ kind: 'file' })}>
              Back
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </BulkDialog>
  );
}
