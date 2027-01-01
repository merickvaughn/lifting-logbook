import { buildTimerQueue, defaultTimerSettings, phaseSubLabel } from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import {
  TIMER_NOTIFICATION_TAG,
  isPhoneTimerAction,
  isTimerNotificationAction,
  phoneTimerNotification,
  phoneTimerPhaseEndAlert,
  timerNotificationContent,
} from './timerNotification';
import { makeRun } from './timerRunFixture.test-support';

const LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    tm: 'TM: 285 lbs',
    sets: [
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
      { type: 'work', setLabel: 'Set 2', spec: '5 × 200 lbs' },
    ],
  },
];

const queue = buildTimerQueue(LIFTS, defaultTimerSettings());
const rest = queue.find((phase) => phase.kind === 'rest');
if (!rest) throw new Error('the fixture plan has a rest');
const START = 1_700_000_000_000;
const clock = (epochMs: number) => `at+${(epochMs - START) / 1000}s`;

// spec: rule-334
describe('timerNotificationContent (#3081)', () => {
  it('names the phase and when it ends, with Pause and Skip, and no sound by default', () => {
    const run = makeRun({ startedAt: START });
    const { title, options } = timerNotificationContent(rest, run, START + 10_000, {
      url: '/macrocycle/1/workout/3/timer',
      alert: false,
      formatClock: clock,
    });

    expect(title).toBe(`${rest.label} · ends ${clock(START + rest.dur * 1000)}`);
    // The rest names the set up next and its weight, as the dial's line does.
    expect(options.body).toBe(`Bench Press · ${phaseSubLabel(rest)}`);
    expect(options.body).toMatch(/Set 2.*200/);
    expect(options.tag).toBe(TIMER_NOTIFICATION_TAG);
    expect(options.actions).toEqual([
      { action: 'pause', title: 'Pause' },
      { action: 'skip', title: 'Skip' },
    ]);
    expect(options).toMatchObject({ renotify: false, silent: true, data: { url: '/macrocycle/1/workout/3/timer' } });
    expect(options.vibrate).toBeUndefined();
  });

  it('while paused, says the time left and offers Resume', () => {
    const run = makeRun({ startedAt: START, pausedAt: START + 30_000 });
    const { title, options } = timerNotificationContent(rest, run, START + 90_000, {
      url: '/',
      alert: false,
      formatClock: clock,
    });

    expect(title).toBe(`Paused · ${rest.label}, ${Math.floor((rest.dur - 30) / 60)}:${String((rest.dur - 30) % 60).padStart(2, '0')} left`);
    expect(options.actions[0]).toEqual({ action: 'resume', title: 'Resume' });
  });

  it('counts a nudge in the end time, and says when a phase ran over', () => {
    const nudged = makeRun({ startedAt: START, bonus: 30 });
    expect(timerNotificationContent(rest, nudged, START, { url: '/', alert: false, formatClock: clock }).title).toBe(
      `${rest.label} · ends ${clock(START + (rest.dur + 30) * 1000)}`,
    );
    const over = makeRun({ startedAt: START });
    expect(
      timerNotificationContent(rest, over, START + (rest.dur + 5) * 1000, { url: '/', alert: false, formatClock: clock })
        .title,
    ).toBe(`${rest.label} · ended ${clock(START + rest.dur * 1000)}`);
  });

  it('sounds and vibrates when asked to alert', () => {
    const { options } = timerNotificationContent(rest, makeRun({ startedAt: START }), START, {
      url: '/',
      alert: true,
      formatClock: clock,
    });
    expect(options).toMatchObject({ renotify: true, silent: false, vibrate: [200, 100, 200] });
  });

  it('accepts only its own button names', () => {
    expect(['pause', 'resume', 'skip'].every(isTimerNotificationAction)).toBe(true);
    expect(isTimerNotificationAction('end')).toBe(false);
    expect(isTimerNotificationAction(undefined)).toBe(false);
  });
});

describe('phoneTimerNotification (#3082)', () => {
  const set = queue.find((phase) => phase.kind === 'set');
  if (!set) throw new Error('the fixture plan has a set');

  it('says what the web notification says, with the end time to count down to', () => {
    const run = makeRun({ startedAt: START, bonus: 30 });
    const web = timerNotificationContent(rest, run, START, { url: '', alert: false, formatClock: clock });
    const phone = phoneTimerNotification(rest, run, START, { formatClock: clock });
    expect(phone.title).toBe(web.title);
    expect(phone.body).toBe(web.options.body);
    expect(phone.endsAt).toBe(START + (rest.dur + 30) * 1000);
  });

  it('adds +30s on a rest only, where it changes the phase', () => {
    const run = makeRun({ startedAt: START });
    expect(phoneTimerNotification(rest, run, START, { formatClock: clock }).actions).toEqual([
      { id: 'pause', label: 'Pause' },
      { id: 'skip', label: 'Skip' },
      { id: 'add30', label: '+30s' },
    ]);
    expect(phoneTimerNotification(set, run, START, { formatClock: clock }).actions.map((a) => a.id)).toEqual(['pause', 'skip']);
  });

  it('has no countdown while paused, and offers Resume', () => {
    const phone = phoneTimerNotification(rest, makeRun({ startedAt: START, pausedAt: START + 5_000 }), START + 9_000, {
      formatClock: clock,
    });
    expect(phone.endsAt).toBeNull();
    expect(phone.actions[0]).toEqual({ id: 'resume', label: 'Resume' });
  });

  it('accepts only its own button names', () => {
    expect(['pause', 'resume', 'skip', 'add30'].every(isPhoneTimerAction)).toBe(true);
    expect(isPhoneTimerAction('add60')).toBe(false);
    expect(isPhoneTimerAction(null)).toBe(false);
  });
});

// spec: requirement-336
describe('phoneTimerPhaseEndAlert (#3391)', () => {
  it('says the phase ended and names the one that starts, as the ongoing notification does', () => {
    const set = queue[queue.indexOf(rest) - 1];
    if (!set) throw new Error('a phase before the rest');
    expect(phoneTimerPhaseEndAlert(set, rest)).toEqual({
      title: `${set.label} ended`,
      body: `Now: ${rest.label} · ${rest.lift} · ${phaseSubLabel(rest)}`,
    });
  });

  it('says every timed set is done after the last phase', () => {
    const last = queue[queue.length - 1];
    if (!last) throw new Error('a last phase');
    expect(phoneTimerPhaseEndAlert(last, null)).toEqual({ title: `${last.label} ended`, body: 'Every timed set is done' });
  });
});
