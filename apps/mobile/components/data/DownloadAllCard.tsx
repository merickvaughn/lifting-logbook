import { localToday } from '@lifting-logbook/core';
import { DATA_EXPORT_MIME_TYPE, dataExportFailure, dataExportFileName } from '@lifting-logbook/view-models/dataExport';
import { useState } from 'react';
import { View } from 'react-native';

import { useApiClient } from '../../api';
import { shareFile } from '../../lib/shareFile';
import { Button } from '../Button';
import { Card } from '../Card';
import { Body, Code, Heading, Message } from './text';
import { shareFailure } from './shareFailure';

/** What the zip holds, as the web's Settings > Data lists it. */
const CONTENTS: { file: string; what: string }[] = [
  {
    file: 'custom-lifts.csv',
    what: 'has the lifts you added. Upload it first: the other files name these lifts, and find them only once your account has them.',
  },
  {
    file: 'lift-records.csv',
    what: 'has every set you logged, in every program. A long history is split into numbered parts, which you upload oldest first.',
  },
  {
    file: 'training-maxes.csv, strength-goals.csv and program-spec.csv',
    what: 'cover your active program. Any other program has its own folder under other-programs.',
  },
  {
    file: 'day-groups.csv',
    what: 'beside a program’s other files, has the supersets and circuits you made for every week of one of its days. Upload it after that program’s spec, so its days exist.',
  },
  { file: 'complexes.csv', what: 'has your barbell complexes. Upload it before a program that plans one, so the program finds them.' },
  { file: 'groups.csv', what: 'has your saved supersets and circuits.' },
  { file: 'equipment.csv', what: 'has the equipment you ticked. It’s left out if you haven’t saved a list.' },
  {
    file: 'logbook.json',
    what: 'is the complete record. Importing doesn’t read it, so it’s the only copy of what the CSV files leave out, such as a custom program’s name and description.',
  },
];

/** Download my data (#947, #3233): the whole logbook as one zip, handed to the share sheet. */
export function DownloadAllCard() {
  const client = useApiClient();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ alert: boolean; text: string } | null>(null);

  async function download() {
    setMessage(null);
    setBusy(true);
    const fileName = dataExportFileName(localToday());
    try {
      const archive = await client.downloadDataExport();
      await shareFile(archive, fileName, DATA_EXPORT_MIME_TYPE, 'Save or send your data');
      setMessage({ alert: false, text: `Your data is ready: ${fileName}. Choose where to save or send it.` });
    } catch (err) {
      console.warn('[data] downloadDataExport failed', err);
      setMessage({ alert: true, text: shareFailure(err, dataExportFailure) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card testID="download-all">
      <Heading>Data</Heading>
      <Body>
        Downloads one zip file with everything in your logbook, then lets you save it to Files or
        Drive, or send it. The CSV files open in any spreadsheet, and you can upload them on the
        Import page.
      </Body>
      <View style={{ gap: 8 }}>
        {CONTENTS.map(({ file, what }) => (
          <Body key={file}>
            {'• '}
            <Code>{file}</Code> {what}
          </Body>
        ))}
      </View>
      <Body>
        Your supplements and focus blocks are only in <Code>logbook.json</Code>, so importing doesn’t
        bring them back. On a new account, add them again by hand.
      </Body>
      <Button label={busy ? 'Preparing…' : 'Download my data'} onPress={download} disabled={busy} />
      {message ? <Message alert={message.alert}>{message.text}</Message> : null}
    </Card>
  );
}
