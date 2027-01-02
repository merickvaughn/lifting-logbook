import { ApiClientError } from '@lifting-logbook/api-client';
import { localToday } from '@lifting-logbook/core';
import type { CreateFocusBlockRequest, FocusBlockResponse, PhaseStretchResponse } from '@lifting-logbook/types';
import { focusBlockSummary, focusOfferQuestion } from '@lifting-logbook/view-models/phaseFocus';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { FOCUS_BLOCK_CREATE, forgetIdempotencyKey, idempotencyKeyFor } from '../../lib/idempotencyKeys';
import { useTheme } from '../../theme';
import { Button } from '../Button';

type Props = {
  stretch: PhaseStretchResponse;
  block: CreateFocusBlockRequest;
  /** While the card saves or deletes a phase. */
  disabled: boolean;
  /** Holds the card while the block is created. */
  onBusy: (busy: boolean) => void;
  onAdded: (created: FocusBlockResponse) => void;
  onDecline: () => void;
};

/**
 * Offers the focus block a saved training phase suggests (#2478), as the web's `PhaseFocusOffer`.
 * Only Start creates it, under one idempotency key per block, so a retry can't add it twice. Not
 * now stores nothing: the Focus page makes the offer again nearer the time.
 */
export function PhaseFocusOffer({ stretch, block, disabled, onBusy, onAdded, onDecline }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    const request = [FOCUS_BLOCK_CREATE, block];
    setSaving(true);
    onBusy(true);
    setFailed(false);
    try {
      const created = await client.createFocusBlock(block, localToday(), idempotencyKeyFor(request));
      forgetIdempotencyKey(request);
      onAdded(created);
    } catch (err) {
      // A failed create keeps its key for the retry, unless the API refused the key itself.
      if (err instanceof ApiClientError && err.status === 422) forgetIdempotencyKey(request);
      setFailed(true);
    } finally {
      setSaving(false);
      onBusy(false);
    }
  }

  return (
    <View style={{ gap: 8 }} testID="phase-focus-offer" accessibilityLabel={`${block.area} focus block`}>
      <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: theme.colorText }}>
        {focusOfferQuestion(stretch, block)}
      </Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>{focusBlockSummary(block)} You can change it on Focus work.</Text>
      {failed ?
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorError }}>
          Couldn’t confirm the focus block was added. Try again: it won’t be added twice.
        </Text>
      : null}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Button label={saving ? 'Starting…' : 'Start focus block'} onPress={start} disabled={disabled} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Not now" variant="secondary" onPress={onDecline} disabled={disabled} />
        </View>
      </View>
    </View>
  );
}
