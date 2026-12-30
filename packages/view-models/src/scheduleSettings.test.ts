import type { RedateMacrocycleResponse } from '@lifting-logbook/types';
import {
  redateMessage,
  scheduleDraft,
  scheduleError,
  schedulePayload,
  toggleScheduleDay,
} from './scheduleSettings';

// spec: requirement-327

describe('scheduleDraft', () => {
  it('opens no schedule as none, with one empty rotating week', () => {
    expect(scheduleDraft(null)).toEqual({ mode: 'none', fixedDays: [], rotatingWeeks: [[]] });
  });

  it('opens fixed days and rotating weeks as stored', () => {
    expect(scheduleDraft({ type: 'fixed', days: [0, 2, 4] })).toEqual({
      mode: 'fixed',
      fixedDays: [0, 2, 4],
      rotatingWeeks: [[]],
    });
    expect(scheduleDraft({ type: 'rotating', weeks: [[0], [1, 3]] })).toEqual({
      mode: 'rotating',
      fixedDays: [],
      rotatingWeeks: [[0], [1, 3]],
    });
  });

  it('gives a rotating schedule with no weeks one empty week', () => {
    expect(scheduleDraft({ type: 'rotating', weeks: [] }).rotatingWeeks).toEqual([[]]);
  });
});

describe('toggleScheduleDay', () => {
  it('adds a day in order and removes one already there', () => {
    expect(toggleScheduleDay([0, 4], 2)).toEqual([0, 2, 4]);
    expect(toggleScheduleDay([0, 2, 4], 2)).toEqual([0, 4]);
  });
});

describe('schedulePayload and scheduleError', () => {
  it('sends null for no schedule, which is always valid', () => {
    const payload = schedulePayload({ mode: 'none', fixedDays: [1], rotatingWeeks: [[2]] });
    expect(payload).toBeNull();
    expect(scheduleError(payload)).toBeNull();
  });

  it('sends only the mode chosen', () => {
    expect(schedulePayload({ mode: 'fixed', fixedDays: [1], rotatingWeeks: [[2]] })).toEqual({ type: 'fixed', days: [1] });
    expect(schedulePayload({ mode: 'rotating', fixedDays: [1], rotatingWeeks: [[2]] })).toEqual({
      type: 'rotating',
      weeks: [[2]],
    });
  });

  it('refuses fixed days with none ticked and a rotating week with none', () => {
    expect(scheduleError({ type: 'fixed', days: [] })).toBe('Pick at least one day.');
    expect(scheduleError({ type: 'rotating', weeks: [[0], []] })).toBe('Each week must have at least one day.');
    expect(scheduleError({ type: 'rotating', weeks: [[0], [1]] })).toBeNull();
  });
});

describe('redateMessage', () => {
  const result = (r: Partial<RedateMacrocycleResponse>): RedateMacrocycleResponse =>
    ({ macrocycleNum: 3, scheduled: true, redated: 2, kept: 0, firstDate: '2026-12-31', ...r }) as RedateMacrocycleResponse;
  const day = (iso: string) => `<${iso}>`;

  it('writes the first re-dated day in the caller’s style', () => {
    expect(redateMessage(result({}), day)).toBe('Re-dated 2 workouts in your current macrocycle, starting <2026-12-31>.');
    expect(redateMessage(result({ redated: 1 }), day)).toMatch(/^Re-dated 1 workout in/);
  });

  it('says when there was nothing to re-date', () => {
    expect(redateMessage(result({ macrocycleNum: null }), day)).toMatch(/no current macrocycle/);
    expect(redateMessage(result({ redated: 0 }), day)).toMatch(/none were re-dated/);
  });

  it('says a cleared schedule leaves logged workouts on their dates', () => {
    expect(redateMessage(result({ scheduled: false }), day)).toBe('Your current macrocycle is no longer scheduled.');
    expect(redateMessage(result({ scheduled: false, kept: 4 }), day)).toMatch(/The 4 you've logged or skipped keep/);
  });
});
