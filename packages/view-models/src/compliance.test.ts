import type { ComplianceResponse } from '@lifting-logbook/types';
import { complianceDetail, complianceSummary, parseComplianceGoal, skipReasonText } from './compliance';

function compliance(over: Partial<ComplianceResponse> = {}): ComplianceResponse {
  return {
    windowStart: '2026-10-02',
    windowEnd: '2026-12-31',
    due: 10,
    done: 8,
    missed: 2,
    legitimateMisses: 1,
    percent: 80,
    goal: 90,
    reasons: [],
    ...over,
  };
}

describe('complianceSummary', () => {
  // spec: requirement-322
  it('reads the figure against the goal, in words as well as a flag', () => {
    expect(complianceSummary(compliance())).toEqual({
      text: '80% of workouts done · goal 90%',
      meetsGoal: false,
      verdict: 'Below your goal',
    });
    expect(complianceSummary(compliance({ percent: 90 }))).toMatchObject({ meetsGoal: true, verdict: 'Meets your goal' });
  });

  it('gives no line when nothing was due', () => {
    expect(complianceSummary(compliance({ due: 0, done: 0, missed: 0, legitimateMisses: 0, percent: null }))).toBeNull();
  });
});

describe('complianceDetail', () => {
  // spec: requirement-323, requirement-324
  it('counts each reason and notes what a recurring legitimate reason points at', () => {
    const detail = complianceDetail(
      compliance({
        reasons: [
          { reason: 'excessive_fatigue', count: 3, macrocycles: 2, recurring: true },
          { reason: 'injury', count: 1, macrocycles: 1, recurring: false },
          { reason: 'travel', count: 4, macrocycles: 3, recurring: false },
          { reason: null, count: 1, macrocycles: 1, recurring: false },
        ],
      }),
    );
    expect(detail.counts).toBe('8 of 10 due workouts done in the last 91 days. 2 workouts missed, 1 of them for injury, excessive fatigue or illness.');
    expect(detail.reasons).toEqual([
      {
        reason: 'excessive_fatigue',
        label: 'Excessive fatigue',
        count: 3,
        legitimate: true,
        note: 'Excessive fatigue has come up in 2 macrocycles. This can point at nutrition and recovery or training intensity and volume.',
      },
      { reason: 'injury', label: 'Injury', count: 1, legitimate: true, note: null },
      { reason: 'travel', label: 'Travel', count: 4, legitimate: false, note: null },
      { reason: null, label: 'No reason given', count: 1, legitimate: false, note: null },
    ]);
  });

  it('says so when nothing was due, and leaves out legitimate misses when there are none', () => {
    expect(complianceDetail(compliance({ due: 0, done: 0, missed: 0, legitimateMisses: 0, percent: null })).counts).toBe(
      'No workouts were due in the last 91 days.',
    );
    expect(complianceDetail(compliance({ due: 1, done: 0, missed: 1, legitimateMisses: 0, percent: 0 })).counts).toBe(
      '0 of 1 due workout done in the last 91 days. 1 workout missed.',
    );
  });
});

describe('parseComplianceGoal', () => {
  // spec: requirement-321
  it.each([
    ['85', { goal: 85 }],
    [' 100 ', { goal: 100 }],
    ['1', { goal: 1 }],
    ['', { goal: null }],
    ['0', { error: 'Enter a whole percent from 1 to 100.' }],
    ['101', { error: 'Enter a whole percent from 1 to 100.' }],
    ['85.5', { error: 'Enter a whole percent from 1 to 100.' }],
    ['abc', { error: 'Enter a whole percent from 1 to 100.' }],
  ])('reads %j as %j', (typed, result) => {
    expect(parseComplianceGoal(typed)).toEqual(result);
  });
});

describe('skipReasonText', () => {
  // spec: requirement-320
  it('joins the reason from the list and the note, either alone, or gives null', () => {
    expect(skipReasonText('illness', 'Flu')).toBe('Illness: Flu');
    expect(skipReasonText('travel', undefined)).toBe('Travel');
    expect(skipReasonText(undefined, 'Old free-text reason')).toBe('Old free-text reason');
    expect(skipReasonText(undefined, undefined)).toBeNull();
  });
});
