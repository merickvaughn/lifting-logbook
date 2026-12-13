'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import type { ImportError, SkippedRecord } from '@lifting-logbook/types';
import { importLiftRecords } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { MAX_RENDERED_IMPORT_ERRORS, MAX_RENDERED_IMPORT_SKIPS } from '@/lib/import-constants';
import { isLiftNameError } from '@/lib/import-error-codes';
import styles from './program.module.css';

interface Props {
  program: string;
}

type Status = 'idle' | 'loading' | 'success' | 'error';

interface SuccessState {
  written: number;
  skipped: SkippedRecord[];
}

export default function LiftRecordsImportForm({ program }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [successData, setSuccessData] = useState<SuccessState | null>(null);
  const [errors, setErrors] = useState<ImportError[]>([]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;

    setStatus('loading');
    setErrors([]);
    setSuccessData(null);

    try {
      const result = await importLiftRecords(program, file);
      if (result.ok) {
        setStatus('success');
        setSuccessData({ written: result.data.written, skipped: result.data.skipped });
      } else {
        setStatus('error');
        setErrors(result.errors);
      }
    } catch (err) {
      // importLiftRecords resolves to { ok: false } for row-validation failures, but a
      // network/CORS/5xx error still throws — previously that left the form stuck on
      // "Uploading…" with nothing logged. Surface a generic error and record the cause (#783).
      logClientError('importLiftRecords', err, { program });
      setStatus('error');
      setErrors([{ row: 0, code: 'unexpected-error', message: 'Upload failed. Please try again.' }]);
    }
  }

  return (
    <section style={{ marginTop: '2rem' }}>
      {/* An h2 under the page's h1 (#2230), at the size it had as an h3. */}
      <h2 style={{ fontSize: '1.17em' }}>Import Historical Lift Records</h2>
      <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
        Upload a CSV file exported from Google Sheets. All rows are validated before
        any data is written — if any row fails, the entire upload is rejected.
      </p>
      <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
        The first row names the columns: <code>Program</code>, <code>Macrocycle #</code>,{' '}
        <code>Workout #</code>, <code>Date</code>, <code>Lift</code>, <code>Set #</code>,{' '}
        <code>Weight</code>, <code>Reps</code> and <code>Notes</code>. It&apos;s the layout
        of <code>lift-records.csv</code> from Settings → Data.
      </p>
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
        <input
          ref={fileRef}
          type="file"
          accept=".csv"
          disabled={status === 'loading'}
          aria-label="CSV file"
          style={{ minWidth: 0, maxWidth: '100%' }}
          required
        />
        <button type="submit" className={styles.uploadButton} disabled={status === 'loading'}>
          {status === 'loading' ? 'Uploading…' : 'Upload'}
        </button>
      </form>

      {status === 'success' && successData && (
        <div style={{ marginTop: '1rem', color: 'var(--color-success-text)' }}>
          <strong>
            Imported {successData.written} record{successData.written !== 1 ? 's' : ''}.
            {successData.skipped.length > 0 &&
              ` Skipped ${successData.skipped.length} duplicate${successData.skipped.length !== 1 ? 's' : ''}.`}
          </strong>
          {successData.skipped.length > 0 && (
            <details style={{ marginTop: '0.5rem' }}>
              <summary>Skipped rows</summary>
              {/* Capped like the error list above — a large duplicate-heavy re-upload (a
                  realistic retry of a partially-imported file) can skip every row, up to
                  MAX_IMPORT_ROWS. Being inside <details> only hides this via UA styling;
                  it does not stop React from creating every <li> on render (#911 review,
                  ninth pass). */}
              <ul style={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>
                {successData.skipped.slice(0, MAX_RENDERED_IMPORT_SKIPS).map((s) => (
                  <li key={`${s.row}-${s.naturalKey}`}>
                    Row {s.row}: {s.label}
                  </li>
                ))}
              </ul>
              {successData.skipped.length > MAX_RENDERED_IMPORT_SKIPS && (
                <p style={{ marginTop: '0.5rem', fontStyle: 'italic' }}>
                  …and {successData.skipped.length - MAX_RENDERED_IMPORT_SKIPS} more skipped row(s)
                  not shown.
                </p>
              )}
            </details>
          )}
        </div>
      )}

      {status === 'error' && errors.length > 0 && (
        <div style={{ marginTop: '1rem', color: 'var(--color-error-text)' }}>
          <strong>Upload rejected — fix the following errors and try again:</strong>
          {errors.some(isLiftNameError) && (
            <p style={{ marginTop: '0.5rem' }}>
              This form can&apos;t map an unrecognized lift name to an existing
              one or create it for you. <Link href="/import">Use the Smart Import
              Wizard</Link> instead — it lets you resolve unrecognized lifts
              interactively before anything is imported.
            </p>
          )}
          {/* Capped like ImportWizard.tsx's own commitErrors list — this
              form is all-or-nothing against up to MAX_IMPORT_ROWS rows, and
              a CSV whose exercise column isn't named "Lift" produces one
              error per row, so an uncapped list can run to thousands of
              <li> nodes in one render. Placed after (not before) the Wizard
              guidance above, so the most useful next step isn't pushed
              below the fold by the very list its own error most commonly
              triggers. The "N more" line below is required, not cosmetic —
              without it, a user who fixes exactly the visible rows and
              re-uploads is rejected again with no indication more errors
              exist (#911 review, eighth pass). */}
          <ul style={{ fontFamily: 'monospace', fontSize: '0.85rem', marginTop: '0.5rem' }}>
            {errors.slice(0, MAX_RENDERED_IMPORT_ERRORS).map((err, i) => (
              <li key={i}>
                Row {err.row}
                {err.field ? ` (${err.field})` : ''}: {err.message}
              </li>
            ))}
          </ul>
          {errors.length > MAX_RENDERED_IMPORT_ERRORS && (
            <p style={{ marginTop: '0.5rem', fontStyle: 'italic' }}>
              …and {errors.length - MAX_RENDERED_IMPORT_ERRORS} more error(s) not shown.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
