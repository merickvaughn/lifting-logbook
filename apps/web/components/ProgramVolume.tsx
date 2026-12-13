'use client';

import { useMemo } from 'react';
import {
  buildMuscleTargetResolver,
  builtInComplexFor,
  collapseIdenticalWeeks,
  expandComplexSlots,
  movementPatternsFor,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  type VolumeSlot,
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
}

/**
 * Weekly working sets of a program, per muscle group and per movement pattern (#1018). Counted
 * here, from the serializable inputs, because the resolvers are closures that can't cross from
 * a server page. Weeks with identical counts share one "Sets / week" column.
 */
export default function ProgramVolume({ specs, inputs }: Props) {
  const overrides = inputs?.overrides;
  const customLifts = inputs?.customLifts;
  const { muscles, patterns } = useMemo(() => {
    // A built-in complex counts as a set of each of its lifts per round (#1818). The lifter's own
    // complexes, which this component doesn't load, are expanded by the caller (#2082).
    const slots: VolumeSlot[] = expandComplexSlots(
      specs.map(({ week, lift, sets }) => ({ week, lift, sets })),
      (id) => builtInComplexFor(id)?.components.map((c) => c.lift),
    );
    const targetsFor = buildMuscleTargetResolver(overrides ?? [], customLifts ?? []);
    return {
      muscles: weekColumns(collapseIdenticalWeeks(weeklySetsByMuscleGroup(slots, targetsFor))),
      patterns: weekColumns(
        collapseIdenticalWeeks(weeklySetsByPattern(slots, (lift) => movementPatternsFor(lift, customLifts ?? []))),
      ),
    };
  }, [specs, overrides, customLifts]);

  if (specs.length === 0) return null;

  return (
    <div className={styles.volume}>
      <VolumeSummary caption="Weekly working sets" muscles={muscles} patterns={patterns} />
      {inputs?.overridesFailed && (
        <p className={styles.note}>Your muscle settings didn’t load, so lifts are counted by their built-in muscles.</p>
      )}
      {inputs?.customLiftsFailed && (
        <p className={styles.note}>Your custom lifts didn’t load, so they aren’t counted.</p>
      )}
    </div>
  );
}
