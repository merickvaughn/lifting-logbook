import type { GoogleSheetLinkView } from '@lifting-logbook/types';
import {
  GOOGLE_PERMISSIONS_URL,
  GOOGLE_SHEET_NOTICES,
  GOOGLE_SHEET_START_PATH,
  GOOGLE_SHEET_TEXT,
  googleSheetErrorName,
  googleSheetFailure,
  googleSheetLinkIn,
  lastSyncedLine,
} from '@lifting-logbook/view-models/dataExport';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';

import { useApiClient } from '../../api';
import { openInBrowser } from '../../open-in-browser';
import { useOpenWeb } from '../../open-web';
import { Button } from '../Button';
import { Card } from '../Card';
import { Body, Heading, Message } from './text';

type Said = { alert: boolean; text: string };

/**
 * Link a Google Sheet that mirrors the lifter's supplements (#3235), as the web's Settings > Data.
 * Google's consent screen returns to the web, so Link opens the web's start route signed in as the
 * app's user, and the card reads the link again when the lifter comes back to the app. Sync now,
 * Create a new sheet and Unlink run here. The card isn't shown when the API has no Google client.
 */
export function GoogleSheetCard() {
  const client = useApiClient();
  const openWeb = useOpenWeb();
  const [link, setLink] = useState<GoogleSheetLinkView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);
  // Read synchronously, so a second tap in the same tick can't start a second action.
  const running = useRef(false);
  // Set once Link has opened the browser: the first return then says whether it linked.
  const linking = useRef(false);
  // Bumped by each read and each action, so a read that answers after a newer one is dropped.
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    const announce = linking.current;
    linking.current = false;
    try {
      const view = await client.fetchGoogleSheetLink();
      if (mine !== generation.current) return;
      if (!view.configured) return setHidden(true);
      setReadFailed(false);
      setLink(view);
      if (announce && view.status === 'linked') {
        setRevokeFailed(false);
        setSaid({ alert: false, text: GOOGLE_SHEET_NOTICES.linked });
      }
    } catch (err) {
      if (mine !== generation.current) return;
      if (googleSheetErrorName(err) === 'google-sheet-unconfigured') return setHidden(true);
      console.warn('[data] fetchGoogleSheetLink failed', err);
      setReadFailed(true);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  // Linking finishes in the browser, so the link is read again when the app comes back from the
  // background (as the Today tab does), but not while an action is running.
  useEffect(() => {
    let left = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') left = true;
      if (state === 'active' && left) {
        left = false;
        if (!running.current) void load();
      }
    });
    return () => subscription.remove();
  }, [load]);

  const run = async (action: string, fn: () => Promise<void>, fallback: string) => {
    if (running.current) return;
    running.current = true;
    generation.current += 1;
    setSaid(null);
    setRevokeFailed(false);
    setBusy(action);
    let reread = false;
    try {
      await fn();
    } catch (err) {
      console.warn(`[data] ${action} failed`, err);
      const { message, status } = googleSheetFailure(err, fallback);
      setSaid({ alert: true, text: message });
      if (status) setLink((l) => (l ? googleSheetLinkIn(l, status) : l));
      // The action may still have finished on the server, and the message says to check the link.
      reread = message === GOOGLE_SHEET_TEXT.timedOut;
    } finally {
      running.current = false;
      setBusy(null);
    }
    if (reread) void load();
  };

  const startLink = () => {
    setSaid(null);
    setRevokeFailed(false);
    linking.current = true;
    openWeb(GOOGLE_SHEET_START_PATH);
  };

  const createSheet = () =>
    run(
      'createGoogleSheetSpreadsheet',
      async () => {
        setLink(await client.createGoogleSheetSpreadsheet());
        setSaid({ alert: false, text: GOOGLE_SHEET_TEXT.created });
      },
      GOOGLE_SHEET_TEXT.createFailed,
    );

  const syncNow = () =>
    run(
      'syncGoogleSheet',
      async () => {
        await client.syncGoogleSheet();
        setSaid({ alert: false, text: GOOGLE_SHEET_TEXT.syncStarted });
      },
      GOOGLE_SHEET_TEXT.syncFailedToStart,
    );

  const unlink = () =>
    run(
      'unlinkGoogleSheet',
      async () => {
        const result = await client.unlinkGoogleSheet();
        setRevokeFailed(!result.revoked);
        setLink((l) => (l ? googleSheetLinkIn(l, 'unlinked') : l));
        setSaid({ alert: false, text: GOOGLE_SHEET_TEXT.unlinked });
      },
      GOOGLE_SHEET_TEXT.unlinkFailed,
    );

  if (hidden) return null;

  const status = link?.status;
  const sheetUrl = link?.spreadsheetUrl;
  const anyBusy = busy !== null;
  const linkButton = <Button label="Link a Google Sheet" opensBrowser onPress={startLink} disabled={anyBusy} />;
  const unlinkButton = (
    <Button label={busy === 'unlinkGoogleSheet' ? 'Unlinking…' : 'Unlink'} variant="secondary" onPress={() => void unlink()} disabled={anyBusy} />
  );

  return (
    <Card testID="google-sheet">
      <Heading>Google Sheet</Heading>
      {readFailed ? (
        <>
          <Message alert>Couldn’t load your Google Sheet link.</Message>
          <Button label="Try again" variant="secondary" onPress={() => void load()} />
        </>
      ) : null}
      {link ? (
        <View style={{ gap: 12 }}>
          <Body>{status === 'linked' ? GOOGLE_SHEET_TEXT.linkedIntro : GOOGLE_SHEET_TEXT.unlinkedIntro}</Body>
          {status === 'linked' ? (
            <>
              {sheetUrl ? (
                <Button label="Open your sheet" variant="secondary" opensBrowser onPress={() => openInBrowser(sheetUrl)} />
              ) : null}
              <Body muted>{lastSyncedLine(link)}</Body>
              {link.syncFailed ? <Message alert={false}>{GOOGLE_SHEET_TEXT.syncFailed}</Message> : null}
              <Button label={busy === 'syncGoogleSheet' ? 'Starting sync…' : 'Sync now'} onPress={() => void syncNow()} disabled={anyBusy} />
              {unlinkButton}
            </>
          ) : status === 'sheet_missing' ? (
            <>
              <Body>{GOOGLE_SHEET_TEXT.sheetMissing}</Body>
              <Button
                label={busy === 'createGoogleSheetSpreadsheet' ? 'Creating…' : 'Create a new sheet'}
                onPress={() => void createSheet()}
                disabled={anyBusy}
              />
              {unlinkButton}
            </>
          ) : status === 'needs_relink' ? (
            <>
              <Body>{GOOGLE_SHEET_TEXT.needsRelink}</Body>
              {linkButton}
              {unlinkButton}
            </>
          ) : (
            linkButton
          )}
        </View>
      ) : null}
      {said ? <Message alert={said.alert}>{said.text}</Message> : null}
      {revokeFailed && status === 'unlinked' ? (
        <>
          <Message alert={false}>{`${GOOGLE_SHEET_TEXT.revokeFailed}${GOOGLE_PERMISSIONS_URL}.`}</Message>
          <Button label="Open Google’s permissions page" variant="secondary" opensBrowser onPress={() => openInBrowser(GOOGLE_PERMISSIONS_URL)} />
        </>
      ) : null}
    </Card>
  );
}
