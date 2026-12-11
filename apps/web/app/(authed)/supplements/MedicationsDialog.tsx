'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MEDICATION_CLASSES, MEDICATION_NAME_MAX } from '@lifting-logbook/types/values';
import type { Medication, MedicationClass } from '@lifting-logbook/types';
import { createMedication, deleteMedication, updateMedication } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { BulkDialog } from './BulkDialogs';
import styles from './supplements.module.css';

export const CLASS_LABEL: Record<MedicationClass, string> = {
  'quinolone-antibiotic': 'Quinolone antibiotic',
  anticoagulant: 'Anticoagulant (blood thinner)',
  other: 'Other',
};

/**
 * `Medications`: the lifter's private list (#1382). Each change is its own request; the page
 * refreshes after it, so the flags on the rows follow the list. Medications are used only to flag
 * interactions on this page, and are never sent to an AI suggestion.
 */
export default function MedicationsDialog({ medications, onCancel }: { medications: Medication[]; onCancel: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [drugClass, setDrugClass] = useState<MedicationClass>('other');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const run = async (op: string, write: () => Promise<unknown>, ctx: Record<string, string>) => {
    setBusy(true);
    setError(undefined);
    try {
      await write();
      router.refresh();
      return true;
    } catch (err) {
      logClientError(op, err, ctx);
      setError('Couldn’t save that change. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await run('medications.create', () => createMedication({ name: trimmed, drugClass }), { drugClass })) setName('');
  };

  return (
    <BulkDialog
      id="medications-title"
      title="Medications"
      subtitle="Private to you. Used only to flag supplement interactions here; never sent to an AI suggestion."
      busy={busy}
      onCancel={onCancel}
    >
      <div className={styles.form}>
        {medications.length === 0 && <p className={styles.muted}>No medications yet.</p>}
        {medications.map((m) => (
          <MedicationRow key={m.id} medication={m} busy={busy} run={run} />
        ))}
        <form onSubmit={(e) => void add(e)} className={styles.dayRow}>
          <label>
            Name
            <input required maxLength={MEDICATION_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Drug class
            <ClassSelect value={drugClass} onChange={setDrugClass} />
          </label>
          <button type="submit" disabled={busy}>
            Add medication
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
        <p className={styles.muted}>Flags are a prompt to ask, not advice. Confirm with a pharmacist.</p>
        <div className={styles.formButtons}>
          <button type="button" disabled={busy} onClick={onCancel}>
            Done
          </button>
        </div>
      </div>
    </BulkDialog>
  );
}

function ClassSelect({ value, onChange, label }: { value: MedicationClass; onChange: (c: MedicationClass) => void; label?: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as MedicationClass)}>
      {MEDICATION_CLASSES.map((c) => (
        <option key={c} value={c}>
          {CLASS_LABEL[c]}
        </option>
      ))}
    </select>
  );
}

function MedicationRow({
  medication,
  busy,
  run,
}: {
  medication: Medication;
  busy: boolean;
  run: (op: string, write: () => Promise<unknown>, ctx: Record<string, string>) => Promise<boolean>;
}) {
  const [name, setName] = useState(medication.name);
  const [drugClass, setDrugClass] = useState(medication.drugClass);
  const changed = name.trim() !== medication.name || drugClass !== medication.drugClass;
  return (
    <div className={styles.dayRow}>
      <input
        aria-label={`Name of ${medication.name}`}
        maxLength={MEDICATION_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <ClassSelect label={`Drug class of ${medication.name}`} value={drugClass} onChange={setDrugClass} />
      <button
        type="button"
        disabled={busy || !changed || !name.trim()}
        onClick={() => void run('medications.update', () => updateMedication(medication.id, { name: name.trim(), drugClass }), { id: medication.id })}
      >
        Save
      </button>
      <button
        type="button"
        className={styles.removeDay}
        aria-label={`Remove ${medication.name}`}
        disabled={busy}
        onClick={() => void run('medications.delete', () => deleteMedication(medication.id), { id: medication.id })}
      >
        ×
      </button>
    </div>
  );
}
