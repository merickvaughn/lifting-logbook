'use client';

import { useMemo } from 'react';
import {
  programVolume,
  volumeInputNotes,
  type VolumeResolverInputs,
  type VolumeSpecRow,
} from '@lifting-logbook/view-models/volume';
import VolumeSummary from './VolumeSummary';
import styles from './ProgramVolume.module.css';

export type { VolumeSpecRow };

interface Props {
  /** The program's spec rows, untiled: its repeating block, not every week of the cycle. */
  specs: readonly VolumeSpecRow[];
  /** The lifter's muscle settings and custom lifts. Absent, every lift counts by its built-in muscles. */
  inputs?: VolumeResolverInputs;
}

/**
 * Weekly working sets of a program, per muscle group and per movement pattern (#1018). Counted
 * here, from the serializable inputs, because the resolvers are closures that can't cross from
 * a server page. The counting is shared with the phone (`programVolume`, #3241).
 */
export default function ProgramVolume({ specs, inputs }: Props) {
  const { muscles, patterns } = useMemo(() => programVolume(specs, inputs), [specs, inputs]);

  if (specs.length === 0) return null;

  return (
    <div className={styles.volume}>
      <VolumeSummary caption="Weekly working sets" muscles={muscles} patterns={patterns} />
      {volumeInputNotes(inputs).map((note) => (
        <p key={note} className={styles.note}>
          {note}
        </p>
      ))}
    </div>
  );
}
