import { localToday } from '@lifting-logbook/core';
import type { LiftRecordExportPartsResponse } from '@lifting-logbook/types';
import {
  SETS_EXPORT_MIME_TYPE,
  SETS_PARTS_ORDER,
  setsListingSummary,
  setsPartButtonLabel,
  setsPartFailure,
  setsPartFileName,
  setsPartRange,
} from '@lifting-logbook/view-models/dataExport';
import { useState } from 'react';
import { View } from 'react-native';

import { shareFile } from '../../lib/shareFile';
import { Button } from '../Button';
import { Body, Message } from './text';
import { shareFailure } from './shareFailure';

type Props = {
  listing: LiftRecordExportPartsResponse;
  download: (part: number) => Promise<Blob>;
  /** Starts each file's name: `backup-` for a backup's sets (#3234). */
  fileNamePrefix?: string;
  /** Names the download in a failure log. */
  op?: string;
  /** Told when a part starts and stops downloading, so the caller can hold its own buttons. */
  onBusyChange?: (busy: boolean) => void;
};

/**
 * One download per part of a sets download, oldest first, each handed to the share sheet (#3233),
 * as the web's PartsList. A caller keys it by listing, so listing again starts a fresh one.
 */
export function SetsPartsList({ listing, download, fileNamePrefix = '', op = 'downloadLiftRecordExport', onBusyChange }: Props) {
  const [downloading, setDownloading] = useState<number | null>(null);
  const [message, setMessage] = useState<{ alert: boolean; text: string } | null>(null);
  const { parts } = listing;

  async function handleDownload(part: number) {
    setMessage(null);
    setDownloading(part);
    onBusyChange?.(true);
    const fileName = setsPartFileName(localToday(), part, parts.length, fileNamePrefix);
    try {
      await shareFile(await download(part), fileName, SETS_EXPORT_MIME_TYPE, 'Save or send your sets');
      setMessage({ alert: false, text: `Opened ${fileName} in the share panel. If you closed it without saving the file, download it again.` });
    } catch (err) {
      console.warn(`[data] ${op} failed`, { part }, err);
      setMessage({ alert: true, text: shareFailure(err, setsPartFailure) });
    } finally {
      setDownloading(null);
      onBusyChange?.(false);
    }
  }

  if (parts.length === 0) return <Body>No sets to download.</Body>;
  return (
    <View style={{ gap: 12 }}>
      <Body>{setsListingSummary(listing)}</Body>
      {parts.length > 1 ? <Body>{SETS_PARTS_ORDER}</Body> : null}
      {parts.map((p) => (
        <View key={p.part} style={{ gap: 4 }}>
          <Body muted>{setsPartRange(p)}</Body>
          <Button
            label={downloading === p.part ? 'Downloading…' : setsPartButtonLabel(p.part, parts.length)}
            accessibilityLabel={`${setsPartButtonLabel(p.part, parts.length)}, ${setsPartRange(p)}`}
            variant="secondary"
            disabled={downloading !== null}
            onPress={() => void handleDownload(p.part)}
          />
        </View>
      ))}
      {message ? <Message alert={message.alert}>{message.text}</Message> : null}
    </View>
  );
}
