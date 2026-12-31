'use client';

import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EXPORT_COLUMNS, EXPORT_HEADER, SUPPLEMENT_EXPORT_COLUMNS, supplementExportRows, toReadableText, toTsv } from '@lifting-logbook/core';
import type { SupplementExportColumn } from '@lifting-logbook/core';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import {
  EXPORT_COLUMNS_KEY,
  exportCsvText,
  exportFileName,
  exportPreviewText,
  itemCount as plural,
  orderedExportColumns,
  storedExportColumns,
  unfilledExportColumns,
  unfilledNote,
  type Stack,
} from '@lifting-logbook/view-models/supplements';
import { saveFile } from '../settings/data/saveFile';
import { BulkDialog } from './BulkDialogs';
import styles from './supplements.module.css';

export { EXPORT_COLUMNS_KEY };

/** The stored columns; storage that can't be read (disabled) reads as none stored. */
function storedColumns(): SupplementExportColumn[] {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(EXPORT_COLUMNS_KEY);
  } catch {
    // Covered by "starts from the minimum set when storage can't be read" in ExportDialog.test.tsx.
  }
  return storedExportColumns(stored);
}

function storeColumns(columns: SupplementExportColumn[]) {
  try {
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(columns));
  } catch {
    // Storage full or disabled: the choice holds for this visit only. Covered by the same test.
  }
}

/**
 * Export the supplement list (#2215): pick the columns, then download a CSV or copy the list for a
 * spreadsheet (tab-separated) or as readable text. One row per item (#2213, decision 3).
 */
export default function ExportDialog({ stack, onClose }: { stack: Stack; onClose: () => void }) {
  const [columns, setColumns] = useState<SupplementExportColumn[]>(storedColumns);
  // The message after an action. `n` counts them and keys the text, so repeating an action puts a
  // new text node in the live region, which a screen reader announces again.
  const [message, setMessage] = useState<{ text: string; error: boolean; n: number } | null>(null);
  // An error can land below the fold of a phone's dialog (#2246 usability), so it scrolls into view.
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message?.error) alertRef.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);
  const count = stack.items.length;
  const none = columns.length === 0;
  const unfilled = unfilledExportColumns(stack, columns);

  function choose(next: readonly SupplementExportColumn[]) {
    const ordered = orderedExportColumns(next);
    setColumns(ordered);
    storeColumns(ordered);
  }

  function say(text: string, error = false) {
    setMessage((m) => ({ text, error, n: (m?.n ?? 0) + 1 }));
  }

  function download() {
    const name = exportFileName(localToday());
    saveFile(new Blob([exportCsvText(stack, columns)], { type: 'text/csv;charset=utf-8' }), name);
    say(`Saving ${name}. Your browser shows it in its downloads.`);
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      say(`Copied ${plural(count)} ${what}.`);
    } catch (err) {
      // Usually the browser refusing (permission denied, page not focused); reported so a
      // browser that always refuses shows up in Grafana (#2215).
      logClientError('supplements.exportCopy', err, { format: what, columns: columns.length });
      const instead = what === 'as text' ? 'allow clipboard access for this site' : 'download the CSV instead';
      say(`Couldn’t copy: the browser blocked the clipboard. Try again, or ${instead}.`, true);
    }
  }

  return (
    <BulkDialog id="supp-export-title" title="Export your supplements" subtitle={`${plural(count)}, one row each.`} busy={false} onCancel={onClose}>
      <div className={styles.form}>
        <fieldset>
          <legend>
            Columns <span className={styles.muted}>(each button below uses these; remembered on this device)</span>
          </legend>
          <div className={styles.exportShortcuts}>
            <button type="button" onClick={() => choose(SUPPLEMENT_EXPORT_COLUMNS)}>
              Tick all
            </button>
            <button type="button" onClick={() => choose(DEFAULT_EXPORT_COLUMNS)}>
              Back to the usual 8
            </button>
          </div>
          <div className={styles.exportColumns}>
            {SUPPLEMENT_EXPORT_COLUMNS.map((c) => (
              <label key={c} className={styles.check}>
                <input
                  type="checkbox"
                  checked={columns.includes(c)}
                  onChange={(e) => choose(e.target.checked ? [...columns, c] : columns.filter((x) => x !== c))}
                />
                {EXPORT_HEADER[c]}
              </label>
            ))}
          </div>
          {none && <p className={styles.muted}>Tick at least one column.</p>}
        </fieldset>
        {!none && (
          <div className={styles.exportPreview}>
            <p id="supp-export-preview">Preview: the item that fills the most of these columns, as Copy as text writes it</p>
            {count === 0 ? (
              <p className={styles.muted}>Nothing to preview: the list is empty.</p>
            ) : (
              // The same function as Copy as text, given one item, so the two can't differ (#2246).
              // Five lines at most (the CSS); a longer item scrolls, so the box is focusable and named.
              <>
                <pre role="region" aria-labelledby="supp-export-preview" tabIndex={0}>
                  {exportPreviewText(stack, columns)}
                </pre>
                {unfilled.length > 0 && (
                  <p className={styles.muted}>{unfilledNote(unfilled, 'Copy as text', 'the CSV and the spreadsheet copy')}</p>
                )}
              </>
            )}
          </div>
        )}
        <div className={styles.exportButtons}>
          <button type="button" disabled={none} onClick={download}>
            Download CSV
          </button>
          <button type="button" disabled={none} onClick={() => copy(toTsv(supplementExportRows(stack, columns)), 'for a spreadsheet')}>
            Copy for a spreadsheet
          </button>
          <button type="button" disabled={none} onClick={() => copy(toReadableText(stack, columns), 'as text')}>
            Copy as text
          </button>
        </div>
        <div className={styles.exportMessage}>
          <p role="status">{message && !message.error && <span key={message.n}>{message.text}</span>}</p>
          <p ref={alertRef} role="alert" className={styles.exportError}>
            {message?.error && <span key={message.n}>{message.text}</span>}
          </p>
        </div>
      </div>
    </BulkDialog>
  );
}
