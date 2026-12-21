'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { SupplementDayType, SupplementItem, SupplementSheetTab } from '@lifting-logbook/types';
import {
  EXPORT_HEADER,
  applyImportReview,
  defaultDecisions,
  defaultFileDecisions,
  doseText,
  fileImportBody,
  fileImportConflict,
  mapSupplementSheet,
  readSupplementFile,
} from '@lifting-logbook/core';
import type { FileImportDecision, ImportDecision, SupplementExportColumn, SupplementFileRow, SupplementImportCandidate } from '@lifting-logbook/core';
import { CsvParseError, parseCsvText } from '@lifting-logbook/core/csv';
import { localToday } from '@/lib/calendarDay';
import { fetchSupplementSheet, importSupplements } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { BulkDialog } from './BulkDialogs';
import importStyles from '../import/import.module.css';
import styles from './supplements.module.css';

type Step =
  | { kind: 'source' }
  | { kind: 'link' }
  | { kind: 'tab'; tabs: SupplementSheetTab[] }
  | { kind: 'review'; tabs: SupplementSheetTab[]; tab: string; rows: SupplementImportCandidate[] }
  | { kind: 'file' }
  | { kind: 'fileReview'; source: string; columns: SupplementExportColumn[]; rows: SupplementFileRow[] };

/** The fixed sentence, plus the API's own message when it refused the request (a 4xx), which says why. */
const failure = (err: unknown, fixed: string) =>
  err instanceof ApiClientError && err.status >= 400 && err.status < 500 && err.message ? `${fixed} ${err.message}` : fixed;

const rowCount = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;

const DECISIONS: readonly ImportDecision[] = ['active', 'pending', 'skip', 'merge'];
const FILE_DECISIONS: readonly FileImportDecision[] = ['update', 'active', 'pending', 'skip'];

/** The text fields a file row may set, shown under its dosage in the review, in the export's column order. */
const TEXT_DETAILS = ['manufacturer', 'keyCompound', 'purpose', 'timing', 'shortNote', 'longNote', 'category', 'typicalRange'] as const;

/** A file size well past any supplement list. */
const MAX_FILE_BYTES = 1024 * 1024;

/** `File.text()` is missing from the jsdom the tests run in; FileReader works there and in every browser. */
function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

/**
 * Cells of a CSV file, or of a copy for a spreadsheet, which is tab-separated. A row may be short,
 * as a hand-edited copy's can be: `readSupplementFile` leaves its missing columns as they are.
 */
const cellsOf = (text: string) =>
  parseCsvText(text, { bom: true, relaxColumnCount: true, ...(/^[^\n]*\t/.test(text) ? { delimiter: '\t' } : {}) });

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

  useEffect(() => {
    if (moves > 0) heading.current?.focus();
  }, [moves]);

  const go = (next: Step) => {
    setError(undefined);
    setStep(next);
    setMoves((n) => n + 1);
  };

  const run = async (op: string, fixed: string, ctx: Record<string, unknown>, action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      logClientError(op, err, ctx);
      setError(failure(err, fixed));
    } finally {
      setBusy(false);
    }
  };

  const load = () => {
    if (busy) return;
    return run('supplements.importFetch', 'Couldn’t read that sheet. Check the link and that it’s shared.', {}, async () => {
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
      read = readSupplementFile(cellsOf(text), stack);
    } catch (err) {
      if (err instanceof CsvParseError) {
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
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is larger than 1 MB, more than a supplement list needs. Choose the file the export saved.');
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
    setDecisions((prev) =>
      prev.map((x, j) => (j === i ? d : d === 'skip' && x === 'merge' && rows[j]?.duplicateOf === i ? 'active' : x)),
    );

  const commit = (tab: string, rows: SupplementImportCandidate[]) => {
    if (busy) return;
    const reviewed = applyImportReview(rows, decisions);
    return run('supplements.import', 'Couldn’t import. Nothing was saved.', { rows: rows.length, imported: reviewed.length }, async () => {
      const skipped = decisions.filter((d) => d === 'skip').length;
      await importSupplements({ source: tab, rows: reviewed, skipped }, localToday());
      router.refresh();
      onDone(reviewed.length);
    });
  };

  const commitFile = (source: string, rows: SupplementFileRow[]) => {
    if (busy) return;
    // The body is built inside `run`, so a failure building it is reported like a failed request.
    return run('supplements.importFile', 'Couldn’t import. Nothing was saved.', { rows: rows.length, decisions: fileDecisions.length, updates: fileDecisions.filter((d) => d === 'update').length }, async () => {
      const body = fileImportBody(rows, fileDecisions, source);
      await importSupplements(body, localToday());
      router.refresh();
      onDone(body.rows.length, (body.updates ?? []).length);
    });
  };

  const importing = step.kind === 'review' ? applyImportReview(step.rows, decisions).length : 0;
  // An Update that changes nothing isn't sent, so it isn't counted.
  const fileCount =
    step.kind === 'fileReview' ? fileDecisions.filter((d, i) => d !== 'skip' && !(d === 'update' && step.rows[i]?.unchanged)).length : 0;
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
              const target = r.duplicateOf === undefined ? undefined : step.rows[r.duplicateOf];
              const targetSkipped = r.duplicateOf !== undefined && decisions[r.duplicateOf] === 'skip';
              const id = `import-row-${i}`;
              const described = [`${id}-line`, r.inStack ? `${id}-stack` : '', target ? `${id}-dup` : ''].filter(Boolean).join(' ');
              return (
                <li key={r.index} className={styles.importRow}>
                  <span>
                    <span className={styles.line2}>Row {r.sheetRow}</span> <strong>{r.name}</strong>
                  </span>
                  <span id={`${id}-line`} className={styles.line2}>
                    {[r.amount, r.timing].filter(Boolean).join(' · ') || 'No amount or timing'}
                  </span>
                  {r.inStack && (
                    <p id={`${id}-stack`} className={styles.line2}>
                      Already in your stack.
                    </p>
                  )}
                  {target && (
                    <p id={`${id}-dup`} className={styles.line2}>
                      Same supplement as {target.name} (row {target.sheetRow}).{' '}
                      {targetSkipped
                        ? `Row ${target.sheetRow} is skipped, so this row can’t be merged into it.`
                        : 'Merge it into that row, or keep both.'}
                    </p>
                  )}
                  <select
                    aria-label={`${r.name} (row ${r.sheetRow})`}
                    aria-describedby={described}
                    value={decisions[i]}
                    onChange={(e) => decide(step.rows, i, DECISIONS.find((d) => d === e.target.value) ?? 'active')}
                  >
                    <option value="active">Active</option>
                    <option value="pending">Pending</option>
                    <option value="skip">Skip</option>
                    {target && (
                      <option value="merge" disabled={targetSkipped}>
                        Merge into row {target.sheetRow}
                      </option>
                    )}
                  </select>
                </li>
              );
            })}
          </ul>
          <div className={styles.formButtons}>
            <button type="button" className={styles.primary} disabled={busy || importing === 0} onClick={() => void commit(step.tab, step.rows)}>
              {busy ? 'Importing…' : `Import ${importing} ${importing === 1 ? 'item' : 'items'}`}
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
            From {step.source}, with {step.columns.map((c) => EXPORT_HEADER[c]).join(', ')}. Updating an item changes only these; the rest
            stays as it is.
          </p>
          <ul className={styles.list}>
            {step.rows.map((r, i) => {
              const id = `file-row-${i}`;
              const dosage = r.doses?.map((d) => doseText(d, stack.dayTypes)).join('; ');
              const values = TEXT_DETAILS.map((k) => r.details[k] ?? '')
                .filter((v) => v !== '')
                .join(' · ');
              const described = [`${id}-line`, values ? `${id}-values` : '', `${id}-match`, r.problems.length > 0 ? `${id}-problems` : '']
                .filter(Boolean)
                .join(' ');
              const decision = fileDecisions[i] ?? 'skip';
              return (
                <li key={r.index} className={styles.importRow}>
                  <span>
                    <span className={styles.line2}>Line {r.fileRow}</span> <strong>{r.name}</strong>
                  </span>
                  <span id={`${id}-line`} className={styles.line2}>
                    {dosage || (r.doses ? 'No dosage' : 'Dosage not in the file')}
                  </span>
                  {values && (
                    <span id={`${id}-values`} className={styles.line2}>
                      {values}
                    </span>
                  )}
                  <p id={`${id}-match`} className={styles.line2}>
                    {r.match
                      ? `In your stack as ${r.match.name}.${r.unchanged ? ' The file changes nothing on it.' : r.changes ? ` Updating changes its ${r.changes.map((c) => EXPORT_HEADER[c]).join(', ')}.` : ''}`
                      : 'New: not in your stack.'}
                    {r.repeatOf !== undefined && ` Line ${r.repeatOf} names the same product.`}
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
                    value={r.match && decision !== 'update' && decision !== 'skip' ? 'add' : decision}
                    onChange={(e) =>
                      setFileDecisions((prev) =>
                        prev.map((x, j) =>
                          j !== i ? x : e.target.value === 'add' ? (r.status ?? 'active') : (FILE_DECISIONS.find((d) => d === e.target.value) ?? 'skip'),
                        ),
                      )
                    }
                  >
                    {r.match ? (
                      <>
                        <option value="update">Update</option>
                        <option value="add">Add as new</option>
                      </>
                    ) : (
                      <>
                        <option value="active">Active</option>
                        <option value="pending">Pending</option>
                      </>
                    )}
                    <option value="skip">Skip</option>
                  </select>
                </li>
              );
            })}
          </ul>
          <p role="status">{conflict}</p>
          <div className={styles.formButtons}>
            <button type="button" className={styles.primary} disabled={busy || fileCount === 0 || conflict !== undefined} onClick={() => void commitFile(step.source, step.rows)}>
              {busy ? 'Importing…' : fileCount === 0 ? 'Nothing to import' : `Import ${fileCount} ${fileCount === 1 ? 'row' : 'rows'}`}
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
