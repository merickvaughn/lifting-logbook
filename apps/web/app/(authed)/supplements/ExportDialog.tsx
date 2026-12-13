'use client';

import { useState } from 'react';
import {
  DEFAULT_EXPORT_COLUMNS,
  EXPORT_HEADER,
  SUPPLEMENT_EXPORT_COLUMNS,
  supplementExportRows,
  toCsv,
  toReadableText,
  toTsv,
} from '@lifting-logbook/core';
import type { SupplementExportColumn } from '@lifting-logbook/core';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import type { Stack } from '@/lib/supplementsView';
import { BulkDialog } from './BulkDialogs';
import styles from './supplements.module.css';

/** The columns last chosen on this device (#2213, decision 4). */
export const EXPORT_COLUMNS_KEY = 'll.supplements.exportColumns.v1';

/**
 * The stored columns, or the owner's minimum set when none are stored or storage can't be read.
 * Unknown names are dropped, so a renamed column can't break the dialog.
 */
export function storedColumns(): SupplementExportColumn[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(EXPORT_COLUMNS_KEY) ?? 'null');
    if (Array.isArray(parsed)) return SUPPLEMENT_EXPORT_COLUMNS.filter((c) => parsed.includes(c));
  } catch {
    // Storage disabled or the value isn't JSON: start from the minimum set.
  }
  return [...DEFAULT_EXPORT_COLUMNS];
}

function storeColumns(columns: SupplementExportColumn[]) {
  try {
    window.localStorage.setItem(EXPORT_COLUMNS_KEY, JSON.stringify(columns));
  } catch {
    // Storage full or disabled: the choice holds for this visit only.
  }
}

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/**
 * Export the supplement list (#2215): pick the columns, then download a CSV or copy the list for a
 * spreadsheet (tab-separated) or as readable text. One row per item (#2213, decision 3).
 */
export default function ExportDialog({ stack, onClose }: { stack: Stack; onClose: () => void }) {
  const [columns, setColumns] = useState<SupplementExportColumn[]>(storedColumns);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const count = stack.items.length;
  const none = columns.length === 0;

  const rows = () => supplementExportRows(stack, columns);

  function toggle(column: SupplementExportColumn, on: boolean) {
    const next = SUPPLEMENT_EXPORT_COLUMNS.filter((c) => (c === column ? on : columns.includes(c)));
    setColumns(next);
    storeColumns(next);
  }

  function download() {
    const name = `supplements-${localToday()}.csv`;
    // A byte-order mark so Excel reads the file as UTF-8 (×, µ and curly quotes survive).
    const url = URL.createObjectURL(new Blob(['\u{FEFF}', toCsv(rows())], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    setError('');
    setStatus(`Downloaded ${name}.`);
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setError('');
      setStatus(`Copied ${plural(count)} ${what}.`);
    } catch (err) {
      // Usually the browser refusing (permission denied, page not focused); reported so a
      // browser that always refuses shows up in Grafana (#2215).
      logClientError('supplements.exportCopy', err, { format: what, columns: columns.length });
      setStatus('');
      setError('Couldn’t copy: the browser blocked the clipboard. Download the CSV instead, or try again.');
    }
  }

  return (
    <BulkDialog id="supp-export-title" title="Export your supplements" subtitle={`${plural(count)}, one row each.`} busy={false} onCancel={onClose}>
      <div className={styles.form}>
        <fieldset>
          <legend>Columns</legend>
          <div className={styles.exportColumns}>
            {SUPPLEMENT_EXPORT_COLUMNS.map((c) => (
              <label key={c} className={styles.check}>
                <input type="checkbox" checked={columns.includes(c)} onChange={(e) => toggle(c, e.target.checked)} />
                {EXPORT_HEADER[c]}
              </label>
            ))}
          </div>
          {none && <p className={styles.muted}>Tick at least one column.</p>}
        </fieldset>
        <div className={styles.exportButtons}>
          <button type="button" disabled={none} onClick={download}>
            Download CSV
          </button>
          <button type="button" disabled={none} onClick={() => copy(toTsv(rows()), 'for a spreadsheet')}>
            Copy for a spreadsheet
          </button>
          <button type="button" disabled={none} onClick={() => copy(toReadableText(rows()), 'as text')}>
            Copy as text
          </button>
        </div>
        <p role="status">{status}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    </BulkDialog>
  );
}
