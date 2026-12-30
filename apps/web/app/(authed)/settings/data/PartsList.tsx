'use client';

import { useState } from 'react';
import type { LiftRecordExportPartsResponse } from '@lifting-logbook/types';
import {
  SETS_PARTS_ORDER,
  setsListingSummary,
  setsPartButtonLabel,
  setsPartFailure,
  setsPartFileName,
  setsPartRange,
} from '@lifting-logbook/view-models/dataExport';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import BusyButton from './BusyButton';
import { saveFile } from './saveFile';

/**
 * One download per part of a sets download, oldest first (decision 22). `op` names the download
 * in a failure log, and `context` says which one. Callers key it by listing, so listing again
 * starts a fresh one: an old listing's download state and error don't carry over.
 */
export default function PartsList({
  listing,
  download,
  fileNamePrefix = '',
  op,
  context,
}: {
  listing: LiftRecordExportPartsResponse;
  download: (part: number) => Promise<Blob>;
  fileNamePrefix?: string;
  op: string;
  context?: Record<string, string>;
}) {
  const [downloading, setDownloading] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { parts } = listing;

  async function handleDownload(part: number) {
    setError(null);
    setDownloading(part);
    try {
      saveFile(await download(part), setsPartFileName(localToday(), part, parts.length, fileNamePrefix));
    } catch (err) {
      logClientError(op, err, { ...context, part: String(part) });
      setError(setsPartFailure(err));
    } finally {
      setDownloading(null);
    }
  }

  if (parts.length === 0) return <p>No sets to download.</p>;
  return (
    <div>
      <p>{setsListingSummary(listing)}</p>
      {parts.length > 1 && <p>{SETS_PARTS_ORDER}</p>}
      <ol>
        {parts.map((p) => (
          <li key={p.part}>
            <BusyButton onClick={() => handleDownload(p.part)} busy={downloading !== null}>
              {downloading === p.part ? 'Downloading…' : setsPartButtonLabel(p.part, parts.length)}
            </BusyButton>{' '}
            {setsPartRange(p)}
          </li>
        ))}
      </ol>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
