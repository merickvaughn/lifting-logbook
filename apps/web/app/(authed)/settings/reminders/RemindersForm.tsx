'use client';

import { useEffect, useId, useState } from 'react';
import { isReminderTime } from '@lifting-logbook/core';
import type { TimerReminders } from '@lifting-logbook/core';
import { saveTimerSettings, syncTimerSettings, timerStorage } from '@/lib/timerSettings';
import styles from './reminders.module.css';

/**
 * Settings → Reminders (#3395): the switch for reminders about a workout left unfinished, and the
 * two times the phone reminds at. Kept in the timer settings, saved here at once and to the server,
 * so the phone uses the same ones.
 */
export default function RemindersForm() {
  // Unknown until read: the settings are in this browser's storage and on the server.
  const [reminders, setReminders] = useState<TimerReminders | null>(null);
  const [status, setStatus] = useState('');
  const morningHint = useId();
  const eveningHint = useId();
  const morningId = useId();
  const eveningId = useId();

  useEffect(() => {
    let cancelled = false;
    void timerStorage.loadSettings().then((local) => {
      if (!cancelled) setReminders(local.reminders);
      return syncTimerSettings().then((server) => {
        if (!cancelled && server) setReminders(server.reminders);
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(next: TimerReminders, what: string) {
    setReminders(next);
    // Read again first, so a timer change made since this page loaded isn't undone.
    const current = await timerStorage.loadSettings();
    await saveTimerSettings({ ...current, reminders: next });
    setStatus(`${what}, saved`);
  }

  function changeTime(field: 'morning' | 'evening', value: string) {
    if (!reminders) return;
    if (!isReminderTime(value)) {
      setReminders({ ...reminders, [field]: value });
      return;
    }
    void save({ ...reminders, [field]: value }, field === 'morning' ? 'Morning time' : 'Evening time');
  }

  return (
    <section>
      <h2>Reminders</h2>
      <p>
        When a workout has logged sets but isn’t finished (Finish workout or End workout not tapped), you’re
        reminded: here, by a banner on your next visit and, if this tab may show notifications, when the timed
        run ends while you’re away from the page; on the phone, by notifications at the times below.
      </p>

      {reminders === null ? (
        <p>Loading…</p>
      ) : (
        <>
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={reminders.on}
              onChange={(event) =>
                void save({ ...reminders, on: event.target.checked }, event.target.checked ? 'Reminders on' : 'Reminders off')
              }
            />
            <span className={styles.label}>Remind me about an unfinished workout</span>
          </label>

          <fieldset className={styles.times} disabled={!reminders.on}>
            <legend className={styles.legend}>Phone notification times</legend>
            <div className={styles.time}>
              <label htmlFor={morningId} className={styles.label}>
                Next morning
              </label>
              <input
                id={morningId}
                type="time"
                value={reminders.morning}
                required
                aria-describedby={morningHint}
                onChange={(event) => changeTime('morning', event.target.value)}
              />
              <span id={morningHint} className={styles.hint}>
                The morning after the workout was left unfinished.
              </span>
            </div>
            <div className={styles.time}>
              <label htmlFor={eveningId} className={styles.label}>
                Evening before the next workout
              </label>
              <input
                id={eveningId}
                type="time"
                value={reminders.evening}
                required
                aria-describedby={eveningHint}
                onChange={(event) => changeTime('evening', event.target.value)}
              />
              <span id={eveningHint} className={styles.hint}>
                The evening before your next scheduled workout, when the macrocycle has dates.
              </span>
            </div>
          </fieldset>
        </>
      )}

      <p role="status" className={styles.status}>
        {status}
      </p>
    </section>
  );
}
