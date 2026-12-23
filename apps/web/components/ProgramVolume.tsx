'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildMuscleTargetResolver,
  builtInComplexFor,
  collapseIdenticalWeeks,
  expandComplexSlots,
  formatSetCount,
  movementPatternsFor,
  toVolumeTable,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  type VolumeSlot,
  type WeeklyVolume,
} from '@lifting-logbook/core';
import type { VolumeResolverInputs } from '@/lib/volumeResolvers';
import VolumeSummary from './VolumeSummary';
import { weekColumns } from './SetVolumeTable';
import styles from './ProgramVolume.module.css';

/** The slice of a program spec row the weekly counts read. */
export interface VolumeSpecRow {
  week: number;
  lift: string;
  sets: number;
}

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
 * a server page. Weeks with identical counts share one "Sets / week" column.
 */
export default function ProgramVolume({ specs, inputs, announceChanges = false }: Props) {
  const overrides = inputs?.overrides;
  const customLifts = inputs?.customLifts;
  const { muscleWeeks, muscles, patterns } = useMemo(() => {
    // A built-in complex counts as a set of each of its lifts per round (#1818). The lifter's own
    // complexes, which this component doesn't load, are expanded by the caller (#2082).
    const slots: VolumeSlot[] = expandComplexSlots(
      specs.map(({ week, lift, sets }) => ({ week, lift, sets })),
      (id) => builtInComplexFor(id)?.components.map((c) => c.lift),
    );
    const targetsFor = buildMuscleTargetResolver(overrides ?? [], customLifts ?? []);
    const muscleWeeks = weeklySetsByMuscleGroup(slots, targetsFor);
    return {
      muscleWeeks,
      muscles: weekColumns(collapseIdenticalWeeks(muscleWeeks)),
      patterns: weekColumns(
        collapseIdenticalWeeks(weeklySetsByPattern(slots, (lift) => movementPatternsFor(lift, customLifts ?? []))),
      ),
    };
  }, [specs, overrides, customLifts]);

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
          {inputs?.overridesFailed && (
            <p className={styles.note}>Your muscle settings didn’t load, so lifts are counted by their built-in muscles.</p>
          )}
          {inputs?.customLiftsFailed && (
            <p className={styles.note}>Your custom lifts didn’t load, so they aren’t counted.</p>
          )}
        </div>
      )}
    </>
  );
}
