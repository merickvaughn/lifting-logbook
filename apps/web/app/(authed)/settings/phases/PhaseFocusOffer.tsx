'use client';

import { useState } from 'react';
import type { CreateFocusBlockRequest, FocusBlockResponse, PhaseStretchResponse } from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import { createFocusBlock } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { focusBlockSummary } from '@/lib/focusDisplay';
import { logClientError } from '@/lib/log-client-error';
import styles from '../groups/GroupsEditor.module.css';
import own from './Phases.module.css';

/**
 * Offers the focus block a training phase suggests, once the phase is saved (#2478). Only Start
 * creates it. "Not now" stores nothing: the Focus page makes the offer again nearer the time (how near is set below), and
 * that one can be turned down for good.
 */
export default function PhaseFocusOffer({
  stretch,
  block,
  disabled,
  onBusy,
  onAdded,
  onDecline,
}: {
  stretch: PhaseStretchResponse;
  block: CreateFocusBlockRequest;
  /** While the editor saves or deletes a phase. */
  disabled: boolean;
  /** Holds the editor while the block is created, so its answer can't close a form opened since. */
  onBusy: (busy: boolean) => void;
  onAdded: (created: FocusBlockResponse) => void;
  onDecline: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setSaving(true);
    onBusy(true);
    setFailed(false);
    try {
      onAdded(await createFocusBlock(block, localToday()));
    } catch (err) {
      logClientError('createFocusBlock', err, { area: block.area, stretchId: stretch.id });
      setFailed(true);
    } finally {
      setSaving(false);
      onBusy(false);
    }
  }

  const question = `Also start a ${block.area} focus block ${block.start === stretch.startDate ? 'from this phase’s start' : 'today'}?`;
  return (
    <section className={own.offer} aria-label={`${block.area} focus block`}>
      <p className={own.question} data-focus="offer" tabIndex={-1}>
        {question}
      </p>
      <p>{focusBlockSummary(block)} You can change it on Focus work.</p>
      {failed && (
        <p role="alert" className={own.error}>
          Couldn’t confirm the focus block was added. Try again: it won’t be added twice.
        </p>
      )}
      <div className={styles.row}>
        <button type="button" className={buttons.primary} disabled={disabled} onClick={() => void start()}>
          {saving ? 'Starting…' : 'Start focus block'}
        </button>
        <button type="button" className={buttons.button} disabled={disabled} onClick={onDecline}>
          Not now
        </button>
      </div>
    </section>
  );
}
