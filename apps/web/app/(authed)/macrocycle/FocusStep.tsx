'use client';

import { useEffect, useRef, useState } from 'react';
import { rangeLabel } from '@lifting-logbook/core';
import type { CreateFocusBlockRequest, EquipmentResponse, FocusBlockResponse, FocusPeriod, FocusTarget } from '@lifting-logbook/types';
import { focusBlocksBetween, prefilledFocusBlock, suggestedArea } from '@lifting-logbook/view-models';
import buttons from '@/components/button.module.css';
import NewFocusBlockForm, { type FocusStartOption } from '@/app/(authed)/programs/focus/NewFocusBlockForm';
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
  const during = focusBlocksBetween(blocks, startDate, lastDay);
  if (during.length === 0) return <>None during this macrocycle</>;
  return (
    <ul className={styles.maxList}>
      {during.map((block) => (
        <li key={block.id}>
          {block.area}, {rangeLabel(block)}
          <span className={styles.muted}>
            {' '}
            ({block.rangeStart <= startDate ? 'active at the start' : `starts ${formatDay(block.rangeStart)}`})
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A block whose save got no answer: it may be stored, so another isn't sent until the list says. */
export interface UnconfirmedBlock {
  area: FocusTarget;
  start: string;
  /** The blocks there were before it, so an older one like it isn't taken for it. */
  knownIds: readonly string[];
}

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

  const savedText = (chosen: FocusTarget, start: string) =>
    `Saved the ${chosen} focus block, starting ${formatDay(start)}.`;

  /** Reads the blocks again to see whether `tried` was stored, before another can be sent. */
  async function check(tried: UnconfirmedBlock) {
    setChecking(true);
    try {
      const fresh = await fetchFocusBlocks(today);
      read.setData(fresh);
      onUnconfirmed(null);
      if (fresh.some((b) => b.area === tried.area && b.rangeStart === tried.start && !tried.knownIds.includes(b.id))) {
        setStatus(savedText(tried.area, tried.start));
        close();
      } else if (area === null) {
        setStatus(`The ${tried.area} focus block wasn’t saved.`);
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

  async function save(blocks: FocusBlockResponse[], chosen: FocusTarget, start: string, length: FocusPeriod) {
    setSaving(true);
    setNotSaved(false);
    setStatus('');
    const prefilled = prefilledFocusBlock(chosen, start, today, owned);
    // A macrocycle block lasts for the macrocycle starting on `startDate`; the API keeps its end
    // in step with that macrocycle once it starts (#2672).
    const request: CreateFocusBlockRequest =
      length === 'macrocycle' && lastDay !== null
        ? { ...prefilled, period: 'macrocycle', macrocycleStart: startDate, end: lastDay }
        : { ...prefilled, period: length === 'macrocycle' ? 'quarterly' : length };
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

  // The macrocycle's start comes first, as the likeliest; a past one can't start a block.
  const todayOption: FocusStartOption = { label: 'Today', date: today };
  const starts: [FocusStartOption, ...FocusStartOption[]] =
    startDate > today ? [{ label: 'With the macrocycle', date: startDate }, todayOption] : [todayOption];

  return (
    <StepCard title="Focus blocks" headingLevel={headingLevel} onBack={onBack} unsaved={area !== null} saving={saving || checking}>
      <p className={styles.text}>
        A focus block adds extra work for one area or strength quality, on top of your program. It is saved as soon as you
        save it here, not when you start the macrocycle.
      </p>
      {startDate === '' ? (
        <p className={styles.text}>Choose a start date for the macrocycle first.</p>
      ) : (
        <div className={styles.text}>
          <WhenLoaded read={blocksAndEquipment} what="Your focus blocks">
            {(blocks) => (
              <div className={styles.stack}>
                <p className={styles.current} ref={listHeading} tabIndex={-1}>
                  {lastDay === null
                    ? `Focus blocks from ${formatDay(startDate)} on:`
                    : `Focus blocks between ${formatDay(startDate)} and ${formatDay(lastDay)}, the macrocycle’s last workout:`}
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
                    intro="Filled in for this macrocycle and not saved yet. Check it, then press Save focus block."
                    headingLevel={headingLevel === 'h2' ? 'h3' : 'h4'}
                    focusOnOpen
                    disabled={saving || unconfirmed !== null}
                    checking={checking}
                    holdCancel={saving || checking}
                    failure={
                      notSaved ? () => `The ${area} focus block wasn’t saved. Press Save focus block to try again.` : null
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
                        Couldn’t confirm the {unconfirmed.area} focus block was saved. Press Check again to see
                        whether it was.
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
