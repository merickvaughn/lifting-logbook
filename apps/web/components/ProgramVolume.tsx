'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { formatSetCount, toVolumeTable, type WeeklyVolume } from '@lifting-logbook/core';
import {
  programMuscleWeeks,
  programVolume,
  volumeInputNotes,
  type VolumeResolverInputs,
  type VolumeSpecRow,
} from '@lifting-logbook/view-models/volume';
import VolumeSummary from './VolumeSummary';
import styles from './ProgramVolume.module.css';

interface Props {
  /** The program's spec rows, untiled: its repeating block, not every week of the cycle. */
  specs: readonly VolumeSpecRow[];
  /** The lifter's muscle settings and custom lifts. Absent, every lift counts by its built-in muscles. */
  inputs?: VolumeResolverInputs;
  /** Say which muscle counts an edit changed, for screen readers (#1975): set where the counts change as the lifter types. */
  announceChanges?: boolean;
}

/** Changes named in one announcement; the rest are counted. */
const MAX_NAMED_CHANGES = 3;
/** How long the counts must stay put before a change is announced: a pause in typing. */
export const ANNOUNCE_DELAY_MS = 600;

/** Each muscle's sets in each week, from the per-week counts (not the merged columns, whose labels shift). */
function setsByMuscle(weeks: readonly WeeklyVolume[]): Map<string, Map<number, number>> {
  const table = toVolumeTable(weeks, 'muscle');
  return new Map(table.rows.map((row) => [row.key, new Map(weeks.map((w, i) => [w.week, row.sets[i] ?? 0]))]));
}

/**
 * "Weekly sets: Chest: was 0, now 3; Triceps, Week 2: was 1.5, now 2.5." — the muscle counts an edit changed, or
 * null when none did. A change that is the same in every week names no week.
 */
export function describeVolumeChange(before: readonly WeeklyVolume[], after: readonly WeeklyVolume[]): string | null {
  const was = setsByMuscle(before);
  const now = setsByMuscle(after);
  const allWeeks = [...new Set([...before, ...after].map((w) => w.week))].sort((a, b) => a - b);
  const changes: string[] = [];
  for (const muscle of new Set([...was.keys(), ...now.keys()])) {
    // The weeks whose count changed, grouped by the change they share.
    const byChange = new Map<string, number[]>();
    for (const week of allWeeks) {
      const from = was.get(muscle)?.get(week) ?? 0;
      const to = now.get(muscle)?.get(week) ?? 0;
      if (from === to) continue;
      const change = `was ${formatSetCount(from)}, now ${formatSetCount(to)}`;
      byChange.set(change, [...(byChange.get(change) ?? []), week]);
    }
    for (const [change, weeks] of byChange) {
      const where =
        weeks.length === allWeeks.length ? '' : `, ${weeks.length === 1 ? 'Week' : 'Weeks'} ${weeks.join(', ')}`;
      changes.push(`${muscle}${where}: ${change}`);
    }
  }
  if (changes.length === 0) return null;
  // Emptying the program would otherwise list every muscle and week and trail off in "and N more".
  const anyLeft = [...now.values()].some((weeks) => [...weeks.values()].some((sets) => sets > 0));
  if (!anyLeft) return 'Weekly sets: every muscle is now at 0.';
  const named = changes.slice(0, MAX_NAMED_CHANGES).join('; ');
  const more = changes.length - MAX_NAMED_CHANGES;
  return `Weekly sets: ${named}${more > 0 ? `; and ${more} more` : ''}.`;
}

/**
 * Weekly working sets of a program, per muscle group and per movement pattern (#1018). Counted
 * here, from the serializable inputs, because the resolvers are closures that can't cross from
 * a server page. The counting is shared with the phone (`programVolume`, #3241).
 */
export default function ProgramVolume({ specs, inputs, announceChanges = false }: Props) {
  const { muscles, patterns } = useMemo(() => programVolume(specs, inputs), [specs, inputs]);
  const muscleWeeks = useMemo(() => programMuscleWeeks(specs, inputs), [specs, inputs]);

  // The counts the next change is compared with. The counts on opening are only recorded, so loading a
  // program says nothing; a new program's first lift then reads "Chest: was 0, now 3".
  // A change is said once typing pauses, against the counts last said, so typing "10" is read as one
  // change to 10, not first as a change to 1.
  const previous = useRef<readonly WeeklyVolume[] | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  useEffect(() => {
    if (!announceChanges) return;
    if (!previous.current) {
      previous.current = muscleWeeks;
      return;
    }
    const timer = setTimeout(() => {
      const said = previous.current && describeVolumeChange(previous.current, muscleWeeks);
      previous.current = muscleWeeks;
      if (said) setAnnouncement(said);
    }, ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [muscleWeeks, announceChanges]);

  // The live region keeps one place in the page, with or without lifts, so a screen reader keeps
  // watching the same element: the change that adds the first lift or empties the program is read too.
  return (
    <>
      {announceChanges && (
        <p role="status" className={styles.srOnly}>
          {announcement}
        </p>
      )}
      {specs.length > 0 && (
        <div className={styles.volume}>
          <VolumeSummary caption="Weekly working sets" muscles={muscles} patterns={patterns} />
          {volumeInputNotes(inputs).map((note) => (
            <p key={note} className={styles.note}>
              {note}
            </p>
          ))}
        </div>
      )}
    </>
  );
}
