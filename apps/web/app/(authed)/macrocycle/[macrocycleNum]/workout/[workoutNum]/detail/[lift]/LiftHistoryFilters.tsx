'use client';

import { useState } from 'react';
import { convertWeight, formatWeight } from '@lifting-logbook/core';
import type { LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import { addedLoadNote, loggedTotalLoad } from '@lifting-logbook/view-models';
import { complexTag } from '@/lib/complexTag';
import { modificationSuffix } from '@/lib/liftModifications';
import { setStructureTags } from '@/lib/setStructureTags';
import styles from './lift.module.css';

interface Props {
  records: LiftRecordResponse[];
  unit: WeightUnit;
  /** Each grouped set's other lifts by record id, which `records`, of one lift, can't tell. */
  partners?: Record<string, string[]>;
}

export default function LiftHistoryFilters({ records, unit, partners = {} }: Props) {
  const [minWeight, setMinWeight] = useState('');
  const [dateFilter, setDateFilter] = useState('');

  // records are always stored in lbs; the "min weight" filter is entered in the
  // display unit, so convert each record to that unit before comparing. A bodyweight lift's set is
  // compared as its total load, as it is shown (#2976).
  const filtered = records.filter((r) => {
    if (minWeight !== '' && convertWeight(loggedTotalLoad(r), 'lbs', unit) < Number(minWeight)) return false;
    if (dateFilter !== '' && !r.date.includes(dateFilter)) return false;
    return true;
  });

  return (
    <div>
      <div className={styles.filters}>
        <label className={styles.filterLabel}>
          Min weight ({unit})
          <input
            type="number"
            min={0}
            value={minWeight}
            onChange={(e) => setMinWeight(e.target.value)}
            className={styles.filterInput}
            placeholder="e.g. 135"
          />
        </label>
        <label className={styles.filterLabel}>
          Date contains
          <input
            type="text"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className={styles.filterInput}
            placeholder="e.g. 2026-04"
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <p className={styles.empty}>No sets match the current filters.</p>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Workout</th>
              <th>Set</th>
              <th>Weight</th>
              <th>Reps</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                <td>{r.date}</td>
                <td>{r.workoutNum}</td>
                <td>
                  {r.setNum}
                  {complexTag(r) && <div className={styles.complexTag}>{complexTag(r)}</div>}
                  {setStructureTags(r, partners[r.id] ?? [], unit).map((tag) => (
                    <div key={tag} className={styles.complexTag}>{tag}</div>
                  ))}
                </td>
                <td>
                  {formatWeight(loggedTotalLoad(r), 'lbs', unit)}
                  {r.loggedBodyWeight !== undefined && (
                    <div className={styles.loadNote}>{addedLoadNote(r.weight, unit)}</div>
                  )}
                </td>
                <td>
                  {r.reps}
                  {modificationSuffix(r)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
