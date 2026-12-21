'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import type { ImportErrorList, SkippedRecord } from '@lifting-logbook/types';
import { importErrorList } from '@lifting-logbook/core';
import { importLiftRecords } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { CappedList } from '@/components/CappedList';
import { isLiftNameError } from '@/lib/import-error-codes';
import styles from './program.module.css';

interface Props {
  program: string;
}

type Status = 'idle' | 'loading' | 'success' | 'error';

interface SuccessState {
  written: number;
  skipped: SkippedRecord[];
  skippedTotal: number;
}

export default function LiftRecordsImportForm({ program }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [successData, setSuccessData] = useState<SuccessState | null>(null);
  const [errors, setErrors] = useState<ImportErrorList | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;

    setStatus('loading');
    setErrors(null);
    setSuccessData(null);

    try {
      const result = await importLiftRecords(program, file);
      if (result.ok) {
        setStatus('success');
        setSuccessData({ written: result.data.written, skipped: result.data.skipped, skippedTotal: result.data.skippedTotal });
      } else {
        setStatus('error');
        setErrors({ errors: result.errors, errorTotal: result.errorTotal, errorCodes: result.errorCodes });
      }
    } catch (err) {
      // importLiftRecords resolves to { ok: false } for row-validation failures, but a
      // network/CORS/5xx error still throws — previously that left the form stuck on
      // "Uploading…" with nothing logged. Surface a generic error and record the cause (#783).
      logClientError('importLiftRecords', err, { program });
      setStatus('error');
      setErrors(importErrorList([{ row: 0, code: 'unexpected-error', message: 'Upload failed. Please try again.' }]));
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
            {successData.skippedTotal > 0 &&
              ` Skipped ${successData.skippedTotal} duplicate${successData.skippedTotal !== 1 ? 's' : ''}.`}
          </strong>
          {successData.skippedTotal > 0 && (
            <details style={{ marginTop: '0.5rem' }}>
              <summary>Skipped rows</summary>
              {/* A large duplicate-heavy re-upload (a realistic retry of a partially-imported
                  file) can skip every row; the server sends the first with their total (#928). */}
              <CappedList
                items={successData.skipped}
                total={successData.skippedTotal}
                kind="skip"
                listClassName={styles.importSkippedList}
                noteClassName={styles.importOverflowNote}
                renderItem={(s) => (
                  <li key={`${s.row}-${s.naturalKey}`}>
                    Row {s.row}: {s.label}
                  </li>
                )}
              />
            </details>
          )}
        </div>
      )}

      {status === 'error' && errors && (
        <div style={{ marginTop: '1rem', color: 'var(--color-error-text)' }}>
          <strong>Upload rejected — fix the following errors and try again:</strong>
          {errors.errorCodes.some((code) => isLiftNameError({ code })) && (
            <p style={{ marginTop: '0.5rem' }}>
              This form can&apos;t map an unrecognized lift name to an existing
              one or create it for you. <Link href="/import">Use the Smart Import
              Wizard</Link> instead — it lets you resolve unrecognized lifts
              interactively before anything is imported.
            </p>
          )}
          {/* This form is all-or-nothing against up to MAX_IMPORT_ROWS rows, and a CSV whose
              exercise column isn't named "Lift" produces one error per row. Placed after (not
              before) the Wizard guidance above, so the most useful next step isn't pushed below
              the fold by the very list its own error most commonly triggers. */}
          <CappedList
            items={errors.errors}
            total={errors.errorTotal}
            kind="error"
            listClassName={styles.importErrorList}
            noteClassName={styles.importOverflowNote}
            renderItem={(err, i) => (
              <li key={i}>
                Row {err.row}
                {err.field ? ` (${err.field})` : ''}: {err.message}
              </li>
            )}
          />
        </div>
      )}
    </section>
  );
}
