'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiClientError } from '@lifting-logbook/api-client';
import { acceptedSubstitutions, markIsCurrent, type LiftEquipmentMark } from '@lifting-logbook/view-models';
import LiveStatus from '@/components/LiveStatus';
import { fetchAllLiftMetadata, patchLiftMetadata } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import buttons from '../button.module.css';
import styles from './EquipmentSwaps.module.css';

/** How many suggestions show before "Show all". */
const FIRST_SUGGESTIONS = 5;

interface Swaps {
  /** The slot whose choices are open. */
  open: string | null;
  setOpen: (slot: string | null) => void;
  busy: boolean;
  error: string | null;
  /** The last save's message, and the slot it changed, where the message shows. */
  saved: { slot: string; text: string } | null;
  save: (slot: string, mark: LiftEquipmentMark, substitutions: string[], saved: string) => Promise<void>;
}

const SwapsContext = createContext<Swaps | null>(null);

/** "A, B and C". */
function listText(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Holds what outlives a lift's row when a swap renames it (#2288): the save, its message and the
 * keyboard's place. Wrap the list whose rows have an {@link EquipmentNote}.
 */
export function EquipmentSwapsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpenSlot] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ slot: string; text: string } | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const savedSlot = useRef<string | null>(null);
  const savedStatus = useRef<string | null>(null);
  // Counts saves, so the effect below runs after one even if the refresh never shows as pending.
  const [saves, setSaves] = useState(0);

  // The message waits for the refreshed page, so it never says one thing while the row says
  // another. The choice just pressed is gone by then, so focus goes to its slot's button, unless
  // the lifter has moved on meanwhile.
  useEffect(() => {
    if (refreshing || savedSlot.current === null) return;
    const slot = savedSlot.current;
    savedSlot.current = null;
    setStatus(savedStatus.current === null ? null : { slot, text: savedStatus.current });
    savedStatus.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !active.closest('[hidden]')) return;
    const notes = root.current?.querySelectorAll<HTMLElement>('[data-equipment-slot]') ?? [];
    // Without scrolling: the button is in the row just used, and a jump moved a tap at phone size.
    [...notes].find((note) => note.dataset.equipmentSlot === slot)?.querySelector('button')?.focus({ preventScroll: true });
  }, [refreshing, saves]);

  const setOpen = (slot: string | null) => {
    if (saving || refreshing) return;
    setOpenSlot(slot);
    setError(null);
    setStatus(null);
  };

  async function save(slot: string, mark: LiftEquipmentMark, substitutions: string[], saved: string) {
    if (saving || refreshing) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    const changed = () => {
      setError('This lift’s substitutions changed since the page loaded. They now show as saved; please choose again.');
      startRefresh(() => router.refresh());
    };
    try {
      // The list is saved whole, so one changed since the page loaded would be overwritten: show
      // it instead, and save nothing. The read catches the lift now reading another row; the save
      // names the list it replaces, which the API checks as it writes (#2536).
      if (!markIsCurrent(mark, await fetchAllLiftMetadata())) {
        changed();
        return;
      }
      await patchLiftMetadata(mark.metadataLift, { substitutions, expectedSubstitutions: mark.substitutions });
      savedSlot.current = slot;
      savedStatus.current = saved;
      setOpenSlot(null);
      setSaves((n) => n + 1);
      startRefresh(() => router.refresh());
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'lift-substitutions-changed') {
        changed();
        return;
      }
      logClientError('saveEquipmentSwap', err, { lift: mark.metadataLift });
      setError('Couldn’t save the swap. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SwapsContext.Provider value={{ open, setOpen, busy: saving || refreshing, error, saved: status, save }}>
      <div ref={root}>
        {children}
        {/* Read out from here, a region in the page from the start; shown under the lift it changed,
            which can be far from here on a long list. */}
        <LiveStatus className={styles.announced}>{status?.text}</LiveStatus>
      </div>
    </SwapsContext.Provider>
  );
}

/**
 * Marks a lift the lifter's equipment can't do with what it needs, and offers swaps for it (#2288).
 * A swap is saved to the lift's `substitutions`, and counts in every program.
 */
export default function EquipmentNote({
  slot,
  mark,
  name,
  stoodIn = false,
  locked = false,
  manageHref,
}: {
  /** The row's place in its list, unique within the provider and the same after a swap. */
  slot: string;
  mark: LiftEquipmentMark;
  /** What to show the program's lift as. */
  name: string;
  /** The row is headed by the swap, not by the program's lift. */
  stoodIn?: boolean;
  /** Shows the mark with no way to change it, as while the timer runs. */
  locked?: boolean;
  /** Where to swap the lift instead, for a slot changed by hand in this workout, which a saved swap doesn't reach. */
  manageHref?: string;
}) {
  const swaps = useContext(SwapsContext);
  const panelId = useId();
  const [showAll, setShowAll] = useState(false);
  const choices = useRef<HTMLDivElement>(null);
  const shownAll = useRef(false);
  // "Show all" goes once pressed, so the keyboard moves on to the first lift it showed.
  useEffect(() => {
    if (!showAll || !shownAll.current) return;
    shownAll.current = false;
    choices.current?.querySelectorAll('button')[FIRST_SUGGESTIONS]?.focus();
  }, [showAll]);
  if (!swaps) throw new Error('EquipmentNote needs an EquipmentSwapsProvider');
  const { swap, needs, suggestions } = mark;
  const open = swaps.open === slot;
  const shown = showAll ? suggestions : suggestions.slice(0, FIRST_SUGGESTIONS);
  // Going back takes off every substitution that could stand in, the lifter's own ones too.
  const lost = mark.substitutions.filter((s) => s !== swap && !mark.withoutSwaps.includes(s));

  let text = `Needs ${needs}.`;
  if (stoodIn) text = `In place of ${name}, which needs ${needs}.`;
  else if (swap !== undefined && manageHref === undefined) text = `Needs ${needs}. Your workouts use ${swap} instead.`;
  const changeable = !locked && manageHref === undefined && (swap !== undefined || suggestions.length > 0);

  return (
    <div className={styles.note} data-equipment-slot={slot}>
      <p className={swap !== undefined && manageHref === undefined ? `${styles.text} ${styles.settled}` : styles.text}>
        {text}
        {manageHref !== undefined && !locked && (
          <>
            {' '}
            <Link href={manageHref}>Swap it in Manage Lifts</Link>
          </>
        )}
        {swap === undefined && suggestions.length === 0 && ' No lift for the same muscles fits the equipment you have.'}
      </p>
      {changeable && (
        <button
          type="button"
          className={buttons.button}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={swap === undefined ? `Choose a swap for ${name}` : `Change swap for ${name}`}
          aria-disabled={swaps.busy}
          onClick={() => swaps.setOpen(open ? null : slot)}
        >
          {swap === undefined ? 'Choose a swap' : 'Change swap'}
        </button>
      )}
      {changeable && (
        <div id={panelId} hidden={!open} role="group" aria-label={`Swaps for ${name}`} className={styles.panel}>
          {swap !== undefined && <p>Now {swap} takes its place.</p>}
          <p>
            Your pick takes {name}’s place in every program, in workouts with nothing logged yet. {name} comes back if
            you add what it needs to your <Link href="/settings/equipment">equipment</Link>.
          </p>
          <div className={styles.choices} ref={choices}>
            {shown.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className={buttons.button}
                aria-disabled={swaps.busy}
                onClick={() =>
                  void swaps.save(
                    slot,
                    mark,
                    acceptedSubstitutions(mark, suggestion),
                    `Saved: ${suggestion} takes ${name}’s place.`,
                  )
                }
              >
                {suggestion}
              </button>
            ))}
            {!showAll && suggestions.length > FIRST_SUGGESTIONS && (
              <button
                type="button"
                className={styles.more}
                onClick={() => {
                  shownAll.current = true;
                  setShowAll(true);
                }}
              >
                Show all {suggestions.length}
              </button>
            )}
          </div>
          {swap !== undefined && lost.length > 0 && (
            <p>
              Going back also takes {listText(lost)} off {name}’s substitutions, since {lost.length > 1 ? 'each' : 'it'}{' '}
              would take its place.
            </p>
          )}
          {swap !== undefined && (
            <button
              type="button"
              className={buttons.button}
              aria-disabled={swaps.busy}
              onClick={() => void swaps.save(slot, mark, mark.withoutSwaps, `Saved: ${name} is back in your workouts.`)}
            >
              Go back to {name}
            </button>
          )}
          {swaps.error && <p role="alert">{swaps.error}</p>}
        </div>
      )}
      {swaps.saved?.slot === slot && (
        <p className={styles.saved} aria-hidden="true">
          {swaps.saved.text}
        </p>
      )}
    </div>
  );
}
