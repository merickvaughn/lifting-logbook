'use client';

import { useEffect, useRef } from 'react';
import type { GoogleSheetTab, ImportKind } from '@lifting-logbook/types';
import { localToday } from '@/lib/calendarDay';
import { previewImport } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import {
  IMPORT_KIND_LABEL,
  initialTabKind,
  nextTabToPreview,
  previewKey,
  tabPreviewColumns,
  tabPreviewKeys,
  toggleTabChoice,
  uncheckedTabReason,
  type SheetTabChoices,
  type TabPreview,
  type TabPreviews,
} from '@lifting-logbook/view-models/import';
import { tabFileName } from '@lifting-logbook/view-models/importWizard';
import styles from './import.module.css';

/**
 * A CSV `File` as the Smart Import endpoints expect it. The wizard's tab queue builds its files with
 * this too (its `csvFile` port), so the overview's preview of a tab matches the file Review sends.
 */
export function csvFile(csv: string, name: string): File {
  return new File([csv], name, { type: 'text/csv' });
}

/** Builds the CSV `File` the Smart Import endpoints expect from a fetched tab. */
export function tabFile(tab: Pick<GoogleSheetTab, 'name' | 'csv'>): File {
  return csvFile(tab.csv ?? '', tabFileName(tab));
}

/**
 * Workbook overview for a Google Sheets import (#1111): every importable tab
 * with what it was detected as, and — for each checked tab — a live preview
 * from the regular Smart Import endpoint (column mapping and create/skip
 * counts), so you can see what will be imported before stepping through each
 * tab's review.
 */
export function SheetTabsStep({
  workbookId,
  programId,
  tabs,
  kinds,
  choices,
  onChange,
  previews,
  onPreview,
  onClearFailedPreviews,
}: {
  /** Changes on every workbook fetch, so a response for an earlier workbook is never shown for this one. */
  workbookId: number;
  programId: string;
  tabs: GoogleSheetTab[];
  /**
   * What the selected program can take. A tab detected as anything else can't be
   * checked. A tab that is only a best guess can, since the guess may be wrong.
   */
  kinds: ImportKind[];
  choices: SheetTabChoices;
  onChange: (next: SheetTabChoices) => void;
  previews: TabPreviews;
  /** Records the preview for `key`: loading, ready or failed. */
  onPreview: (key: string, preview: TabPreview) => void;
  /** Drops the failed previews among `keys`, so they are fetched again. */
  onClearFailedPreviews: (keys: string[]) => void;
}) {
  const importable = tabs.filter((t) => t.csv !== null);
  const skipped = tabs.filter((t) => t.csv === null);
  // Guards against a second request for the same key before the 'loading' entry
  // has rendered (React StrictMode runs effects twice on mount).
  const inFlight = useRef<string | null>(null);
  const keyFor = (tabName: string, kind: ImportKind) => previewKey(workbookId, programId, tabName, kind);

  // Preview the checked tabs under their chosen kinds, one request at a time (`nextTabToPreview`).
  useEffect(() => {
    if (inFlight.current) return;
    const next = nextTabToPreview(tabs, choices, previews, workbookId, programId);
    if (!next) return;
    const { key, tab, kind } = next;
    inFlight.current = key;
    onPreview(key, { status: 'loading' });
    previewImport(programId, tabFile(tab), kind, { today: localToday() })
      .then((res) => onPreview(key, { status: 'ready', res }))
      .catch((e: unknown) => {
        logClientError('previewImport', e, { programId, source: 'google-sheet' });
        onPreview(key, { status: 'error', message: e instanceof Error ? e.message : 'Preview failed' });
      })
      .finally(() => {
        inFlight.current = null;
      });
  }, [choices, previews, workbookId, programId, tabs, onPreview]);

  // A failed preview is not retried automatically (it would loop on a persistent
  // error); toggling the tab or changing its kind clears it so it is fetched again.
  function clearFailedPreviews(tabName: string) {
    onClearFailedPreviews(tabPreviewKeys(workbookId, programId, tabName));
  }

  function toggle(tab: GoogleSheetTab, checked: boolean) {
    clearFailedPreviews(tab.name);
    onChange(toggleTabChoice(choices, tab, checked, kinds));
  }

  return (
    <>
      <h2 className={styles.stepTitle}>Choose tabs to import</h2>
      {importable.length === 0 ? (
        <p className={styles.infoBox}>
          No tab in this workbook looks like lift history, training maxes, strength goals or a
          program.
        </p>
      ) : (
        <>
          <p className={styles.stepHint}>
            Each checked tab is reviewed and committed on its own, in the order listed.
          </p>
          {/* Cards rather than columns at phone width, so nothing scrolls sideways (#3504). */}
          <table className={`${styles.mappingTable} ${styles.sheetTabsTable}`}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Import</th>
                <th scope="col">Tab</th>
                <th scope="col">Import as</th>
                <th scope="col">Rows</th>
                <th scope="col">Preview</th>
              </tr>
            </thead>
            <tbody>
              {importable.map((tab, i) => {
                const kind = choices[tab.name];
                const checkboxId = `sheet-tab-${i}`;
                const p = kind ? previews[keyFor(tab.name, kind)] : undefined;
                const detected = tab.classification.type;
                const unavailableKind = kind === undefined && detected && !kinds.includes(detected) ? detected : null;
                const reason = kind === undefined && unavailableKind === null ? uncheckedTabReason(tab, tabs) : null;
                return (
                  <tr key={tab.name}>
                    <td className={styles.tabNumCell}>{i + 1}</td>
                    <td>
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={kind !== undefined}
                        disabled={unavailableKind !== null}
                        onChange={(e) => toggle(tab, e.target.checked)}
                      />
                    </td>
                    <td>
                      <label htmlFor={checkboxId} className={styles.sourceHeaderCell}>
                        {tab.name}
                      </label>
                      {reason && <p className={styles.stepHint}>{reason}</p>}
                    </td>
                    <td data-label="Import as">
                      {unavailableKind ? (
                        <span className={styles.stepHint}>
                          {IMPORT_KIND_LABEL[unavailableKind]}: needs a custom program
                        </span>
                      ) : (
                        <select
                          className={styles.mappingSelect}
                          aria-label={`Import ${tab.name} as`}
                          value={kind ?? initialTabKind(tab, kinds)}
                          disabled={kind === undefined}
                          onChange={(e) => {
                            const picked = kinds.find((k) => k === e.target.value);
                            if (!picked) return;
                            clearFailedPreviews(tab.name);
                            onChange({ ...choices, [tab.name]: picked });
                          }}
                        >
                          {kinds.map((k) => (
                            <option key={k} value={k}>
                              {IMPORT_KIND_LABEL[k]}
                              {k === tab.suggestedKind
                                ? ` (${tab.classification.type ? 'detected' : 'best guess'}, ${Math.round(tab.classification.confidence * 100)}%)`
                                : ''}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td data-label="Rows">{Math.max(tab.rowCount - 1, 0)}</td>
                    <td data-label="Preview">{kind === undefined ? '—' : <PreviewCell preview={p} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {skipped.length > 0 && (
        <details>
          <summary className={styles.stepHint}>
            {skipped.length} tab{skipped.length === 1 ? '' : 's'} not importable
          </summary>
          <ul className={styles.reasonList}>
            {skipped.map((t) => (
              <li key={t.name}>
                {t.name}
                {t.skipReason ? ` — ${t.skipReason}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function PreviewCell({ preview }: { preview: TabPreview | undefined }) {
  if (!preview || preview.status === 'loading') return <span className={styles.stepHint}>Previewing…</span>;
  if (preview.status === 'error') return <span className={styles.errorNote}>{preview.message}</span>;
  const { res } = preview;
  const { matched: mapped, missing: unmapped, summary } = tabPreviewColumns(res);
  return (
    <div>
      {res.preview ? (
        <span>
          {res.preview.creates} new · {res.preview.updates} updated · {res.preview.skips} skipped
          {res.preview.unresolved > 0 ? ` · ${res.preview.unresolved} to review` : ''}
        </span>
      ) : (
        <span className={styles.errorNote}>
          {res.errorTotal} row error{res.errorTotal === 1 ? '' : 's'} to fix in review
        </span>
      )}
      <details>
        <summary className={styles.stepHint}>
          {summary}
        </summary>
        <ul className={styles.reasonList}>
          {mapped.map((m) => (
            <li key={m.sourceHeader}>
              {m.sourceHeader} → {m.destinationField} ({Math.round(m.confidence * 100)}%)
            </li>
          ))}
          {unmapped.map((m) => (
            <li key={`missing-${m.destinationField}`}>{m.destinationField}: not found</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
