'use client';

import { ApiClientError } from '@lifting-logbook/api-client';
import Link from 'next/link';
import { useState } from 'react';
import { downloadDataExport } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import BusyButton from './BusyButton';
import { failureMessage, saveFile } from './saveFile';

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
      const fileName = `lifting-logbook-export-${localToday()}.zip`;
      saveFile(archive, fileName);
      setSaved(`Your download has started: ${fileName}.`);
    } catch (err) {
      logClientError('downloadDataExport', err);
      // The API refuses a second download while one is being built (#1188). Said in the past
      // tense, so it still reads true after that other download has finished (#1869).
      if (err instanceof ApiClientError && err.status === 429) {
        setError(
          'Another download, perhaps in another tab, was still being prepared, so this one didn’t start. Check your downloads, or try again in a minute.',
        );
        return;
      }
      setError(
        failureMessage(
          err,
          'Your download took too long, so nothing was saved. Please try again in a moment.',
          'Failed to download your data.',
        ),
      );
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
        <li>
          <code>custom-lifts.csv</code> has the lifts you added. Upload it first: the other files
          name these lifts, and find them only once your account has them.
        </li>
        <li>
          <code>lift-records.csv</code> has every set you logged, in every program. A long
          history is split into numbered parts, which you upload oldest first.
        </li>
        <li>
          <code>training-maxes.csv</code>, <code>strength-goals.csv</code> and{' '}
          <code>program-spec.csv</code> cover your active program. Any other program has its
          own folder under <code>other-programs</code>.
        </li>
        <li>
          <code>day-groups.csv</code>, beside a program&apos;s other files, has the supersets and
          circuits you made for every week of one of its days. Upload it after that
          program&apos;s spec, so its days exist.
        </li>
        <li>
          <code>complexes.csv</code> has your barbell complexes. Upload it before a program that
          plans one, so the program finds them.
        </li>
        <li>
          <code>groups.csv</code> has your saved supersets and circuits.
        </li>
        <li>
          <code>equipment.csv</code> has the equipment you ticked. It&apos;s left out if you
          haven&apos;t saved a list.
        </li>
        <li>
          <code>logbook.json</code>{' '}
          is the complete record. Importing doesn&apos;t read it, so it&apos;s the only copy of what the CSV files leave out, such as a custom
          program&apos;s name and description.
        </li>
      </ul>
      <p>
        Your supplements and focus blocks are only in <code>logbook.json</code>, so importing
        doesn&apos;t bring them back. On a new account, add them again by hand.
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
