'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { isLiftDoable } from '@lifting-logbook/core';
import { useState, type FormEvent } from 'react';
import type { EquipmentItem } from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import EquipmentChoice from '@/components/equipment/EquipmentChoice';
import GlossaryLink from '@/components/GlossaryLink';
import { putEquipment } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

/** The current program's page and the lifts it plans, for the link after a save (#2534). */
export interface ProgramLifts {
  href: string;
  lifts: string[];
}

/** After a save: what was saved, and how many program lifts the list can't do. */
interface Saved {
  text: string;
  undoable: number;
}

/** Settings > Equipment (#2287). Choosing "I have everything" and saving clears the list. */
export default function EquipmentForm({ initial, program }: { initial: EquipmentItem[] | null; program: ProgramLifts | null }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Saved | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    setSaving(true);
    try {
      const { equipment } = await putEquipment({ equipment: value });
      setStatus({
        text:
          equipment === null
            ? 'Saved: you have everything.'
            : `Saved: ${equipment.length} ${equipment.length === 1 ? 'item' : 'items'}.`,
        undoable: equipment === null ? 0 : (program?.lifts.filter((lift) => !isLiftDoable(lift, equipment)).length ?? 0),
      });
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
        <div role="status">
          {status && (
            <p>
              {status.text}
              {program && status.undoable > 0 && (
                <>
                  {' '}
                  {status.undoable === 1 ?
                    '1 lift in your program needs'
                  : `${status.undoable} lifts in your program need`}{' '}
                  equipment you don’t have. <Link href={program.href}>See them marked, with swaps</Link>
                </>
              )}
            </p>
          )}
        </div>
      </section>
    </form>
  );
}
