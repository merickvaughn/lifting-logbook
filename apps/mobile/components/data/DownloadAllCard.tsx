import { localToday } from '@lifting-logbook/core';
import {
  DATA_EXPORT_CONTENTS,
  DATA_EXPORT_MIME_TYPE,
  DATA_EXPORT_NOT_IMPORTED,
  dataExportFailure,
  dataExportFileName,
  type DataExportTextPart,
} from '@lifting-logbook/view-models/dataExport';
import { useState } from 'react';
import { View } from 'react-native';

import { useApiClient } from '../../api';
import { shareFile } from '../../lib/shareFile';
import { Button } from '../Button';
import { Card } from '../Card';
import { Body, Code, Heading, Message } from './text';
import { shareFailure } from './shareFailure';

/** A piece of text about the zip, with file and folder names shown as code. */
function ExportText({ parts }: { parts: readonly DataExportTextPart[] }) {
  return (
    <>
      {parts.map((part, i) => (typeof part === 'string' ? part : <Code key={i}>{part.code}</Code>))}
    </>
  );
}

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
      setMessage({ alert: false, text: `Opened ${fileName} in the share panel. If you closed it without saving the file, download it again.` });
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
        Downloads one zip file with everything in your logbook, then opens your phone's share panel,
        where you can save it to an app such as Drive, or send it. The CSV files open in any
        spreadsheet, and you can upload them on the Import page.
      </Body>
      <View style={{ gap: 8 }}>
        {DATA_EXPORT_CONTENTS.map((item, i) => (
          <Body key={i}>
            {'• '}
            <ExportText parts={item} />
          </Body>
        ))}
      </View>
      <Body>
        <ExportText parts={DATA_EXPORT_NOT_IMPORTED} />
      </Body>
      <Button label={busy ? 'Preparing…' : 'Download my data'} onPress={download} disabled={busy} />
      {message ? <Message alert={message.alert}>{message.text}</Message> : null}
    </Card>
  );
}
