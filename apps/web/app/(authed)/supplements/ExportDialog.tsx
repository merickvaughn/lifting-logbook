'use client';

import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EXPORT_COLUMNS, EXPORT_HEADER, SUPPLEMENT_EXPORT_COLUMNS, supplementExportRows, toCsv, toReadableText, toTsv } from '@lifting-logbook/core';
import type { SupplementExportColumn } from '@lifting-logbook/core';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import type { Stack } from '@lifting-logbook/view-models/supplements';
import { saveFile } from '../settings/data/saveFile';
import { BulkDialog } from './BulkDialogs';
import styles from './supplements.module.css';

/** The columns last chosen on this device (#2213, decision 4). */
export const EXPORT_COLUMNS_KEY = 'll.supplements.exportColumns.v1';

/**
 * The stored columns, or the owner's minimum set when none are stored or storage can't be read
 * (disabled, or not JSON). Unknown names are dropped, so a renamed column can't break the dialog.
 */
function storedColumns(): SupplementExportColumn[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(EXPORT_COLUMNS_KEY) ?? 'null');
    if (Array.isArray(parsed)) return SUPPLEMENT_EXPORT_COLUMNS.filter((c) => parsed.includes(c));
  } catch {
    // Covered by "starts from the minimum set when storage can't be read" in ExportDialog.test.tsx.
  }
  return [...DEFAULT_EXPORT_COLUMNS];
}

function storeColumns(columns: SupplementExportColumn[]) {
  try {
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(columns));
  } catch {
    // Storage full or disabled: the choice holds for this visit only. Covered by the same test.
  }
}

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/**
 * The preview: one item as Copy as text writes it, the one that fills the most of the ticked
 * columns (the first on a tie), so ticking a column shows its line whenever any item has it
 * (#2246 usability: the first item had no maker, so ticking Manufacturer seemed to do nothing).
 */
function previewText(stack: Stack, columns: readonly SupplementExportColumn[]): string {
  // Filled cells, not lines: the maker shares the name's line. Only called with at least one item.
  const one = (item: Stack['items'][number]) => ({ items: [item], dayTypes: stack.dayTypes });
  const filled = (item: Stack['items'][number]) =>
    supplementExportRows(one(item), columns)
      .slice(1)
      .flat()
      .filter((cell) => cell.trim() !== '').length;
  const best = stack.items.reduce((b, item) => (filled(item) > filled(b) ? item : b));
  return toReadableText(one(best), columns);
}

/**
 * The ticked columns no item fills, which the copy leaves out (#2246 usability: with no maker
 * recorded, a ticked Manufacturer added nothing, and nothing said why).
 */
function unfilledColumns(stack: Stack, columns: readonly SupplementExportColumn[]): string[] {
  const [header = [], ...rows] = supplementExportRows(stack, columns);
  return header.filter((_, i) => rows.every((row) => (row[i] ?? '').trim() === ''));
}

/** "A", "A and B", "A, B and C". */
const listWords = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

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
  const unfilled = unfilledColumns(stack, columns);

  function choose(next: readonly SupplementExportColumn[]) {
    const ordered = SUPPLEMENT_EXPORT_COLUMNS.filter((c) => next.includes(c));
    setColumns(ordered);
    storeColumns(ordered);
  }

  function say(text: string, error = false) {
    setMessage((m) => ({ text, error, n: (m?.n ?? 0) + 1 }));
  }

  function download() {
    const name = `supplements-${localToday()}.csv`;
    // A byte-order mark so Excel reads the file as UTF-8 (×, µ and curly quotes survive).
    saveFile(new Blob(['\u{FEFF}', toCsv(supplementExportRows(stack, columns))], { type: 'text/csv;charset=utf-8' }), name);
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
                  {previewText(stack, columns)}
                </pre>
                {unfilled.length > 0 && (
                  <p className={styles.muted}>
                    No item has {listWords(unfilled)} filled in. Copy as text leaves {unfilled.length === 1 ? 'it' : 'them'} out; the CSV and
                    the spreadsheet copy keep {unfilled.length === 1 ? 'it as an empty column' : 'them as empty columns'}.
                  </p>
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
