'use client';

import { useState } from 'react';
import type { VolumeRowOrder } from '@lifting-logbook/core';
import { VOLUME_VIEW_LABEL, VOLUME_VIEWS } from '@lifting-logbook/view-models/volume';
import SetVolumeTable, { type VolumeTableColumn } from './SetVolumeTable';
import styles from './VolumeSummary.module.css';

interface Props {
  /** What the sets are, such as "Weekly working sets"; each table's caption adds its view. */
  caption: string;
  /** The same sets counted per muscle group, and per movement pattern. */
  muscles: readonly VolumeTableColumn[];
  patterns: readonly VolumeTableColumn[];
}

/**
 * Weekly working sets with a Muscles / Patterns toggle (#1013). The caller counts both views,
 * since only it knows where the sets come from; this only switches between the tables. The
 * views' words are shared with the phone (`VOLUME_VIEWS`, #3241).
 */
export default function VolumeSummary({ caption, muscles, patterns }: Props) {
  const [view, setView] = useState<VolumeRowOrder>('muscle');
  const shown = VOLUME_VIEWS.find((v) => v.value === view) ?? VOLUME_VIEWS[0];

  return (
    <div className={styles.summary}>
      <div role="group" aria-label={VOLUME_VIEW_LABEL} className={styles.toggle}>
        {VOLUME_VIEWS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={styles.option}
            aria-pressed={view === option.value}
            onClick={() => setView(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <SetVolumeTable
        key={shown.value}
        caption={`${caption} ${shown.by}`}
        rowHeader={shown.rowHeader}
        order={shown.value}
        columns={shown.value === 'muscle' ? muscles : patterns}
      />
    </div>
  );
}
