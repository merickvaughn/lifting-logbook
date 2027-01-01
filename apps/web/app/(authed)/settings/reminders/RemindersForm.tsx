'use client';

import { useEffect, useId, useRef, useState } from 'react';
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
  // What the form shows, unknown until read. A time being typed may not be a whole time yet.
  const [shown, setShown] = useState<TimerReminders | null>(null);
  // The last whole settings, what every save builds on: a half-typed time is never saved.
  const saved = useRef<TimerReminders | null>(null);
  // Once the lifter changes something, a server copy still on its way is older than the change.
  const touched = useRef(false);
  const [status, setStatus] = useState('');
  const switchHint = useId();
  const morningHint = useId();
  const eveningHint = useId();
  const morningId = useId();
  const eveningId = useId();

  useEffect(() => {
    let cancelled = false;
    void timerStorage.loadSettings().then((local) => {
      if (cancelled || touched.current) return;
      saved.current = local.reminders;
      setShown(local.reminders);
      // The server's copy is the lifter's, from any device: kept here too, as the timer keeps it
      // (useWorkoutTimer), so the banner and a later save read it rather than this browser's older one.
      return syncTimerSettings().then(async (server) => {
        if (cancelled || touched.current || !server) return;
        await timerStorage.saveSettings(server);
        saved.current = server.reminders;
        setShown(server.reminders);
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(next: TimerReminders, what: string) {
    touched.current = true;
    saved.current = next;
    // Read again first, so a timer change made since this page loaded isn't undone.
    const current = await timerStorage.loadSettings();
    await saveTimerSettings({ ...current, reminders: next });
    setStatus(`${what}, saved`);
  }

  function changeSwitch(on: boolean) {
    if (!shown || !saved.current) return;
    setShown({ ...shown, on });
    void save({ ...saved.current, on }, on ? 'Reminders on' : 'Reminders off');
  }

  function changeTime(field: 'morning' | 'evening', value: string) {
    if (!shown || !saved.current) return;
    touched.current = true;
    setShown({ ...shown, [field]: value });
    if (isReminderTime(value)) {
      void save({ ...saved.current, [field]: value }, field === 'morning' ? 'Morning time' : 'Evening time');
    }
  }

  return (
    <section>
      <h2>Reminders</h2>
      <p>You’re reminded about a workout that has logged sets but that you haven’t finished:</p>
      <ul className={styles.list}>
        <li>
          In this web app, on any device: by a banner on your next visit, and by a notification when the
          workout’s timer runs out while you’re on another tab or app, if you’ve let the timer show
          notifications (it asks when you first start it).
        </li>
        <li>In the phone app: by notifications at the times below.</li>
      </ul>

      {shown === null ? (
        <p>Loading…</p>
      ) : (
        <>
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={shown.on}
              aria-describedby={switchHint}
              onChange={(event) => changeSwitch(event.target.checked)}
            />
            <span className={styles.label}>Remind me about an unfinished workout</span>
          </label>
          <p id={switchHint} className={`${styles.hint} ${styles.switchHint}`}>Off also hides a reminder banner that’s showing.</p>
          {/* Under the switch, near the change, rather than below the fold on a phone. Mounted with the
              form, before any message, so the first one is announced. */}
          <p role="status" className={styles.status}>
            {status}
          </p>

          <fieldset className={styles.times} disabled={!shown.on}>
            <legend className={styles.legend}>Phone app notification times</legend>
            <div className={styles.time}>
              <label htmlFor={morningId} className={styles.label}>
                Next morning
              </label>
              <input
                id={morningId}
                type="time"
                value={shown.morning}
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
                value={shown.evening}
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

    </section>
  );
}
