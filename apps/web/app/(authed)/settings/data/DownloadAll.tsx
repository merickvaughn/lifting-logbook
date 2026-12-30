'use client';

import {
  DATA_EXPORT_CONTENTS,
  DATA_EXPORT_NOT_IMPORTED,
  dataExportFailure,
  dataExportFileName,
  type DataExportTextPart,
} from '@lifting-logbook/view-models/dataExport';
import Link from 'next/link';
import { useState } from 'react';
import { downloadDataExport } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import BusyButton from './BusyButton';
import { saveFile } from './saveFile';

/** A piece of text about the zip, with file and folder names shown as code. */
function ExportText({ parts }: { parts: readonly DataExportTextPart[] }) {
  return <>{parts.map((part, i) => (typeof part === 'string' ? part : <code key={i}>{part.code}</code>))}</>;
}

/** The whole logbook as one zip (#947). */
export default function DownloadAll() {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function handleDownload() {
    setError(null);
    setSaved(null);
    setDownloading(true);
    try {
      const archive = await downloadDataExport();
      const fileName = dataExportFileName(localToday());
      saveFile(archive, fileName);
      setSaved(`Your download has started: ${fileName}.`);
    } catch (err) {
      logClientError('downloadDataExport', err);
      // A 429 is another download still being built (#1188, #1869).
      setError(dataExportFailure(err));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <section>
      <h2>Data</h2>
      <p>
        Downloads one zip file with everything in your logbook. The CSV files open in any
        spreadsheet, and you can upload them on the <Link href="/import">Import</Link> page.
      </p>
      <ul>
        {DATA_EXPORT_CONTENTS.map((item, i) => (
          <li key={i}>
            <ExportText parts={item} />
          </li>
        ))}
      </ul>
      <p>
        <ExportText parts={DATA_EXPORT_NOT_IMPORTED} />
      </p>
      <div>
        <BusyButton onClick={handleDownload} busy={downloading}>
          {downloading ? 'Preparing…' : 'Download my data'}
        </BusyButton>
        <p role="status">{saved}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
