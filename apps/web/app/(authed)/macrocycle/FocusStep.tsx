'use client';

import { useEffect, useRef, useState } from 'react';
import { rangeLabel } from '@lifting-logbook/core';
import type { FocusArea, FocusBlockResponse } from '@lifting-logbook/types';
import { focusBlocksBetween, prefilledFocusBlock, suggestedArea } from '@lifting-logbook/view-models';
import buttons from '@/components/button.module.css';
import NewFocusBlockForm, { type FocusStartOption } from '@/app/(authed)/programs/focus/NewFocusBlockForm';
import { createFocusBlock, fetchFocusBlocks } from '@/lib/client-api';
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

/**
 * Lists the focus blocks that run during the macrocycle and adds one (#2318), with the new-block
 * form Programs → Focus uses. Lifts, deloads and priority are changed there.
 */
export default function FocusStep({
  read,
  today,
  startDate,
  lastDay,
  headingLevel,
  onBack,
}: {
  read: Loaded<FocusBlockResponse[]>;
  today: string;
  /** The macrocycle's start date, or '' while the date field is empty. */
  startDate: string;
  /** Its last workout day; null when the program plans no workouts. */
  lastDay: string | null;
  headingLevel: 'h2' | 'h3';
  onBack: () => void;
}) {
  const [area, setArea] = useState<FocusArea | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  // A failed save, and whether the list could be read again to show if it was stored after all.
  const [failure, setFailure] = useState<'list-fresh' | 'list-stale' | null>(null);
  const [status, setStatus] = useState('');
  useRereadOnReturn(read, saving || checking || failure !== null);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (area !== null || !returnFocus.current) return;
    returnFocus.current = false;
    addButton.current?.focus();
  }, [area]);

  function close() {
    returnFocus.current = true;
    setArea(null);
    setFailure(null);
  }

  /** Reads the blocks again after a save that may have been stored, before another can be sent. */
  async function recheck() {
    setChecking(true);
    try {
      read.setData(await fetchFocusBlocks(today));
      setFailure('list-fresh');
    } catch (err) {
      // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
      logClientError('fetchFocusBlocks', err, { after: 'createFocusBlock' });
      setFailure('list-stale');
    } finally {
      setChecking(false);
    }
  }

  async function save(blocks: FocusBlockResponse[], chosen: FocusArea, start: string) {
    setSaving(true);
    setFailure(null);
    setStatus('');
    try {
      const created = await createFocusBlock(prefilledFocusBlock(chosen, start, today), today);
      read.setData([...blocks, created]);
      setStatus(`Saved the ${chosen} focus block, starting ${formatDay(start)}.`);
      close();
    } catch (err) {
      logClientError('createFocusBlock', err, { area: chosen });
      await recheck();
    } finally {
      setSaving(false);
    }
  }

  // The macrocycle's start comes first, as the likeliest; a past one can't start a block.
  const todayOption: FocusStartOption = { label: 'Today', date: today };
  const starts: [FocusStartOption, ...FocusStartOption[]] =
    startDate > today ? [{ label: 'With the macrocycle', date: startDate }, todayOption] : [todayOption];

  return (
    <StepCard title="Focus blocks" headingLevel={headingLevel} onBack={onBack} unsaved={area !== null}>
      <p className={styles.text}>
        A focus block adds extra work for one area, on top of your program. It is saved as soon as you
        save it here, not when you start the macrocycle.
      </p>
      {startDate === '' ? (
        <p className={styles.text}>Choose a start date for the macrocycle first.</p>
      ) : (
        <div className={styles.text}>
          <WhenLoaded read={read} what="Your focus blocks">
            {(blocks) => (
              <div className={styles.stack}>
                <p className={styles.current}>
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
                    starts={starts}
                    intro="Filled in for this macrocycle and not saved yet. Check it, then press Save focus block."
                    headingLevel={headingLevel === 'h2' ? 'h3' : 'h4'}
                    focusOnOpen
                    disabled={saving || failure === 'list-stale'}
                    checking={checking}
                    failure={
                      failure === null || checking
                        ? null
                        : () =>
                            failure === 'list-stale'
                              ? `Couldn’t confirm the ${area} focus block was saved, and your focus blocks couldn’t be reloaded. Press Check again to see whether it was.`
                              : `Couldn’t confirm the ${area} focus block was saved. If it isn’t listed above, press Save focus block again.`
                    }
                    onArea={(next) => {
                      setArea(next);
                      setFailure(null);
                    }}
                    onSave={(chosen, start) => void save(blocks, chosen, start)}
                    onCancel={close}
                  />
                )}
                {failure === 'list-stale' && (
                  <div className={styles.actions}>
                    <button type="button" className={buttons.button} disabled={checking} onClick={() => void recheck()}>
                      Check again
                    </button>
                  </div>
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
