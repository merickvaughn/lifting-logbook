'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { EquipmentItem } from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import EquipmentChoice from '@/components/equipment/EquipmentChoice';
import GlossaryLink from '@/components/GlossaryLink';
import { putEquipment } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

/** Settings > Equipment (#2287). Choosing "I have everything" and saving clears the list. */
export default function EquipmentForm({ initial }: { initial: EquipmentItem[] | null }) {
  const router = useRouter();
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
      // Back and Forward reuse Next's copy of this page, with the old list, until a refresh (#1773).
      router.refresh();
    } catch (err) {
      logClientError('putEquipment', err);
      setError('Couldn’t confirm your equipment was saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Equipment">
      <section>
        <h2>Equipment</h2>
        <p>
          Tell the app what you can train with. Your program and workouts then mark the lifts you can’t do and suggest
          ones you can. A lift you have saved substitutions for is swapped for the first one you can do.{' '}
          <GlossaryLink id="equipment" />
        </p>
        <EquipmentChoice
          value={value}
          disabled={saving}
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
