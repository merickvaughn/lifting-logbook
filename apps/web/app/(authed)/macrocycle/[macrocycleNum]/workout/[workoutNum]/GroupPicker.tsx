'use client';

import { useEffect, useRef, useState } from 'react';
import type { DayLiftChoice, GroupChoice } from '@lifting-logbook/view-models';
import type { CustomLiftOption } from '@/app/(authed)/settings/groups/LiftSelect';
import type { GroupMade, MadePairing, UnplannedWorkout, WorkoutRef } from './groupMade';
import NewGroupForm from './NewGroupForm';
import SavedGroups from './SavedGroups';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

export type { GroupMade, MadePairing } from './groupMade';

/**
 * + Group (#1744), which replaces + Complex: the lifter's saved complexes, saved supersets and
 * circuits, and **New group**, which asks for the lifts and **One bar, one weight for every lift?**
 * Yes makes a complex, saved to Settings → Groups and added for today as + Complex added one. No
 * makes a superset or circuit of the lifts, for this workout only (kept on the device, `onPair`) or
 * for every Day *N* of the program (a program-day group). A lift the day doesn't have is added for
 * the day only, as + Lift adds one. `startWith` opens **New group** with that lift chosen, which is
 * how a lift's **Superset with…** opens it. Opening **New group** moves focus to its heading, so the
 * jump to the form is followed.
 */
export default function GroupPicker({
  workout,
  lifts,
  customLifts,
  offset,
  dayNumber,
  startWith,
  onPair,
  onChanged,
  onClose,
  unplanned,
}: {
  /** Set on a workout no program plans (#1745). */
  unplanned?: UnplannedWorkout;
  workout: WorkoutRef;
  lifts: readonly DayLiftChoice[];
  customLifts: readonly CustomLiftOption[];
  /** The workout's day in the program week, which a program-day group is for; `null`/absent for none. */
  offset: number | null | undefined;
  /** The Day N that day is called, as the program editor numbers it; absent for none. */
  dayNumber: number | undefined;
  /** The occurrence key of a lift to open **New group** with. */
  startWith?: string;
  onPair: (pairing: MadePairing) => void;
  /** A change was written: reload the page with it, and announce what was made. */
  onChanged: (made?: GroupMade) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<{ choice: GroupChoice; notice?: string | undefined } | null>(
    startWith === undefined ? null : { choice: { chosen: [startWith], extras: [] } },
  );
  const title = form ? 'New group' : 'Add a group';
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = form !== null;
  useEffect(() => {
    if (!opened) return;
    heading.current?.focus();
    heading.current?.scrollIntoView?.({ block: 'start' });
  }, [opened]);
  return (
    <section className={styles.dayPicker} aria-label={title}>
      <header className={styles.dayPickerHeader}>
        <h3 ref={heading} tabIndex={-1} className={styles.dayPickerTitle}>
          {title}
        </h3>
        <button className={rowStyles.cancelBtn} type="button" onClick={onClose}>
          Cancel
        </button>
      </header>
      {form ?
        <NewGroupForm
          workout={workout}
          lifts={lifts}
          customLifts={customLifts}
          offset={offset}
          dayNumber={dayNumber}
          initial={form.choice}
          notice={form.notice}
          onPair={onPair}
          onChanged={onChanged}
          unplanned={unplanned}
        />
      : <SavedGroups
          unplanned={unplanned}
          workout={workout}
          lifts={lifts}
          customLifts={customLifts}
          onChanged={onChanged}
          onNew={(choice, notice) => setForm({ choice, notice })}
        />
      }
    </section>
  );
}
