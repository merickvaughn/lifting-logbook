'use client';

import { useEffect, useRef, useState } from 'react';
import type { EquipmentResponse, FocusBlockResponse, FocusTarget } from '@lifting-logbook/types';
import {
  CHOOSE_START_DATE_FIRST,
  FOCUS_FORM_INTRO,
  FOCUS_STEP_INTRO,
  NO_FOCUS_BLOCKS,
  focusBlockLines,
  focusBlockRequest,
  focusListHeading,
  focusNotSavedText,
  focusSaveAgainText,
  focusSavedText,
  focusStartOptions,
  focusUnconfirmedText,
  prefilledFocusBlock,
  suggestedArea,
  triedBlockStored,
  type FocusLength,
  type UnconfirmedBlock,
} from '@lifting-logbook/view-models';
import buttons from '@/components/button.module.css';
import NewFocusBlockForm from '@/app/(authed)/programs/focus/NewFocusBlockForm';
import { createFocusBlock, fetchFocusBlocks } from '@/lib/client-api';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { useRereadOnReturn, type Loaded } from '@/lib/useLoaded';
import { SettingsLink, StepCard, WhenLoaded } from './StepCard';
import styles from './NextMacrocycleForm.module.css';

/** The blocks that run during the macrocycle, each with where it stands on the start date. */
export function FocusBlockList({
  blocks,
  startDate,
  lastDay,
}: {
  blocks: readonly FocusBlockResponse[];
  startDate: string;
  lastDay: string | null;
}) {
  const lines = focusBlockLines(blocks, startDate, lastDay, formatDay);
  if (lines.length === 0) return <>{NO_FOCUS_BLOCKS}</>;
  return (
    <ul className={styles.maxList}>
      {lines.map((line) => (
        <li key={line.id}>
          {line.text}
          <span className={styles.muted}> ({line.when})</span>
        </li>
      ))}
    </ul>
  );
}

export type { UnconfirmedBlock };

/**
 * Lists the focus blocks that run during the macrocycle and adds one (#2318), with the new-block
 * form Programs → Focus uses. Lifts, deloads and priority are changed there.
 */
export default function FocusStep({
  read,
  equipment,
  today,
  startDate,
  lastDay,
  unconfirmed,
  onUnconfirmed,
  headingLevel,
  onBack,
}: {
  read: Loaded<FocusBlockResponse[]>;
  /** The lifter's equipment, which a new block's lifts are picked from (#2289). */
  equipment: Loaded<EquipmentResponse>;
  today: string;
  /** The macrocycle's start date, or '' while the date field is empty. */
  startDate: string;
  /** Its last workout day; null when the program plans no workouts. */
  lastDay: string | null;
  /** Kept by the form, so leaving this step doesn't let the block be saved twice. */
  unconfirmed: UnconfirmedBlock | null;
  onUnconfirmed: (block: UnconfirmedBlock | null) => void;
  headingLevel: 'h2' | 'h3';
  onBack: () => void;
}) {
  const [area, setArea] = useState<FocusTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  // The last save failed, and the list read since shows it wasn't stored.
  const [notSaved, setNotSaved] = useState(false);
  const [status, setStatus] = useState('');
  useRereadOnReturn(read, saving || checking || unconfirmed !== null);
  // A lifter who changes their equipment in another tab gets new blocks picked from the new list.
  useRereadOnReturn(equipment, false);
  // Undefined with no saved list, which counts as owning everything; also while the read is out or
  // after it failed, since the equipment only narrows a new block's lifts (#2289).
  const owned = equipment.data?.equipment ?? undefined;
  // A new block's lifts come from the equipment, so the step waits for it, but no longer than the
  // other screens do: then it goes on with every lift, and a list that arrives later still counts.
  const equipmentPending = equipment.data === null && !equipment.failed;
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    if (!equipmentPending || waitedOut) return;
    const timer = setTimeout(() => {
      console.warn('[FocusStep] equipment read slow, using every lift');
      setWaitedOut(true);
    }, EQUIPMENT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [equipmentPending, waitedOut]);
  const blocksAndEquipment = {
    data: equipmentPending && !waitedOut ? null : read.data,
    failed: read.failed,
    retry: () => {
      read.retry();
      if (equipment.failed) equipment.retry();
    },
  };

  // The button just pressed goes away or is disabled, so focus moves on once its target is there.
  const addButton = useRef<HTMLButtonElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const listHeading = useRef<HTMLParagraphElement>(null);
  const focusNext = useRef<'add' | 'check' | 'list' | null>(null);
  useEffect(() => {
    if (focusNext.current === null || saving || checking) return;
    const target = { add: addButton, check: checkButton, list: listHeading }[focusNext.current].current;
    if (!target || (target instanceof HTMLButtonElement && target.disabled)) return;
    focusNext.current = null;
    target.focus();
  });

  function close() {
    focusNext.current = 'add';
    setArea(null);
    setNotSaved(false);
  }

  const savedText = (chosen: FocusTarget, start: string) => focusSavedText(chosen, start, formatDay);

  /** Reads the blocks again to see whether `tried` was stored, before another can be sent. */
  async function check(tried: UnconfirmedBlock) {
    setChecking(true);
    try {
      const fresh = await fetchFocusBlocks(today);
      read.setData(fresh);
      onUnconfirmed(null);
      if (triedBlockStored(fresh, tried)) {
        setStatus(savedText(tried.area, tried.start));
        close();
      } else if (area === null) {
        setStatus(focusNotSavedText(tried.area));
        focusNext.current = 'add';
      } else {
        setNotSaved(true);
        focusNext.current = 'list';
      }
    } catch (err) {
      // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
      logClientError('fetchFocusBlocks', err, { after: 'createFocusBlock' });
      focusNext.current = 'check';
    } finally {
      setChecking(false);
    }
  }

  async function save(blocks: FocusBlockResponse[], chosen: FocusTarget, start: string, length: FocusLength) {
    setSaving(true);
    setNotSaved(false);
    setStatus('');
    const request = focusBlockRequest(prefilledFocusBlock(chosen, start, today, owned), length, startDate);
    try {
      const created = await createFocusBlock(request, today);
      // A repeat of a create that was stored without an answer returns the block already listed (#2404).
      read.setData([...blocks.filter((b) => b.id !== created.id), created]);
      setStatus(savedText(chosen, start));
      close();
    } catch (err) {
      logClientError('createFocusBlock', err, { area: chosen });
      const tried = { area: chosen, start, knownIds: blocks.map((b) => b.id) };
      onUnconfirmed(tried);
      await check(tried);
    } finally {
      setSaving(false);
    }
  }

  const starts = focusStartOptions(startDate, today);

  return (
    <StepCard title="Focus blocks" headingLevel={headingLevel} onBack={onBack} unsaved={area !== null} saving={saving || checking}>
      <p className={styles.text}>{FOCUS_STEP_INTRO}</p>
      {startDate === '' ? (
        <p className={styles.text}>{CHOOSE_START_DATE_FIRST}</p>
      ) : (
        <div className={styles.text}>
          <WhenLoaded read={blocksAndEquipment} what="Your focus blocks">
            {(blocks) => (
              <div className={styles.stack}>
                <p className={styles.current} ref={listHeading} tabIndex={-1}>
                  {focusListHeading(startDate, lastDay, formatDay)}
                </p>
                <div className={styles.current}>
                  <FocusBlockList blocks={blocks} startDate={startDate} lastDay={lastDay} />
                </div>
                {area === null ? (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      ref={addButton}
                      className={buttons.button}
                      disabled={unconfirmed !== null}
                      onClick={() => {
                        setStatus('');
                        setArea(suggestedArea(blocks, startDate > today ? startDate : today));
                      }}
                    >
                      Add a focus block
                    </button>
                  </div>
                ) : (
                  <NewFocusBlockForm
                    area={area}
                    today={today}
                    owned={owned}
                    starts={starts}
                    lengths={{ macrocycleEnd: lastDay }}
                    intro={FOCUS_FORM_INTRO}
                    headingLevel={headingLevel === 'h2' ? 'h3' : 'h4'}
                    focusOnOpen
                    disabled={saving || unconfirmed !== null}
                    checking={checking}
                    holdCancel={saving || checking}
                    failure={
                      notSaved ? () => focusSaveAgainText(area) : null
                    }
                    onArea={(next) => {
                      setArea(next);
                      setNotSaved(false);
                    }}
                    onSave={(chosen, start, length) => void save(blocks, chosen, start, length)}
                    onCancel={close}
                  />
                )}
                {unconfirmed && !saving && (
                  <>
                    {!checking && (
                      <p className={styles.error} role="alert">
                        {focusUnconfirmedText(unconfirmed.area)}
                      </p>
                    )}
                    <div className={styles.actions}>
                      <button
                        type="button"
                        ref={checkButton}
                        className={buttons.button}
                        disabled={checking}
                        onClick={() => void check(unconfirmed)}
                      >
                        {checking ? 'Checking…' : 'Check again'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </WhenLoaded>
        </div>
      )}
      <p role="status" className={styles.text}>
        {status}
      </p>
      <p className={styles.text}>
        Change a block’s lifts, deload or priority on{' '}
        <SettingsLink href="/programs/focus">Programs → Focus</SettingsLink>.
      </p>
    </StepCard>
  );
}
