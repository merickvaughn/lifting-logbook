'use client';

import type { EquipmentItem } from '@lifting-logbook/types';
import EquipmentChoice from '@/components/equipment/EquipmentChoice';
import styles from '../onboarding.module.css';

/** The optional equipment step (#2287). Skipping it saves nothing, which counts as having everything. */
export function StepEquipment({
  value,
  onChange,
  saving,
  error,
}: {
  value: EquipmentItem[] | null;
  onChange: (value: EquipmentItem[] | null) => void;
  saving: boolean;
  error: string | null;
}) {
  return (
    <>
      <h2 className={styles.stepTitle}>Your equipment</h2>
      <p className={styles.stepHint}>
        Optional. You can set or change this any time in Settings → Equipment.
      </p>
      <EquipmentChoice value={value} onChange={onChange} disabled={saving} />
      {error && (
        <div role="alert" className={`${styles.infoBox} ${styles.infoBoxError}`}>
          {error}
        </div>
      )}
    </>
  );
}
