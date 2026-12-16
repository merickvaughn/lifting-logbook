'use client';

import { useState, type FormEvent } from 'react';
import type { EquipmentItem } from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import EquipmentChoice from '@/components/equipment/EquipmentChoice';
import GlossaryLink from '@/components/GlossaryLink';
import { putEquipment } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

/** Settings > Equipment (#2287). Choosing "I have everything" and saving clears the list. */
export default function EquipmentForm({ initial }: { initial: EquipmentItem[] | null }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    setSaving(true);
    try {
      const { equipment } = await putEquipment({ equipment: value });
      setStatus(
        equipment === null
          ? 'Saved: you have everything.'
          : `Saved: ${equipment.length} ${equipment.length === 1 ? 'item' : 'items'}.`,
      );
    } catch (err) {
      logClientError('putEquipment', err);
      setError('Couldn’t save your equipment, so nothing changed. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Equipment">
      <section>
        <h2>Equipment</h2>
        <p>
          Tell the app what you can train with. It doesn’t change your programs or workouts yet: soon the app will use
          this to point out lifts you can’t do and suggest ones you can. <GlossaryLink id="equipment" />
        </p>
        <EquipmentChoice
          value={value}
          onChange={(next) => {
            setValue(next);
            setStatus(null);
            setError(null);
          }}
        />
        <button type="submit" className={buttons.primary} disabled={saving}>
          {saving ? 'Saving…' : 'Save equipment'}
        </button>
        {error && <p role="alert">{error}</p>}
        {/* Always present, so a screen reader announces the message when it appears (#1889). */}
        <div role="status">{status && <p>{status}</p>}</div>
      </section>
    </form>
  );
}
