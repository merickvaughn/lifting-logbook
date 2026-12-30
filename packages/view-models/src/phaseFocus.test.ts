import type { FocusBlock, PhaseStretchResponse, SettingPhase } from '@lifting-logbook/types';
import { newFocusBlock } from './focusSetup';
import { focusOfferQuestion, leftoverFocusBlocks, phaseFocusBlock, phaseFocusSuggestions } from './phaseFocus';

const TODAY = '2026-12-16';

function stretch(
  phase: SettingPhase,
  startDate: string,
  endDate: string | null = null,
  focusSuggestionDismissed = false,
): PhaseStretchResponse {
  const id = `${phase.phase}-${startDate}`;
  return { id, ...phase, startDate, endDate, focusSuggestionDismissed, createdAt: '2026-12-01T00:00:00.000Z' };
}
const training = (phase: 'hypertrophy' | 'strength' | 'power' | 'peaking' | 'maintenance'): SettingPhase => ({
  setting: 'training',
  phase,
});
const POWER = training('power');

function block(area: FocusBlock['area'], start: string, period: FocusBlock['period'] = 'monthly'): FocusBlock {
  return { ...newFocusBlock(area, TODAY), id: `${area}-${start}`, series: 's', align: 'custom', priority: 1, deload: 'none', start, period };
}

/** The phases suggested, by id. */
const suggested = (stretches: PhaseStretchResponse[], blocks: FocusBlock[] = [], days?: number | null) =>
  phaseFocusSuggestions(stretches, blocks, TODAY, days).map((s) => s.stretch.id);

describe('phaseFocusBlock (#2478)', () => {
  it.each([
    ['power', 'Power'],
    ['strength', 'Maximal strength'],
    ['peaking', 'Maximal strength'],
  ] as const)('offers a %s phase a %s block on its own dates from the phase’s start', (phase, quality) => {
    expect(phaseFocusBlock(stretch(training(phase), '2027-03-01'), [], TODAY)).toMatchObject({
      area: quality,
      align: 'custom',
      start: '2027-03-01',
    });
  });

  it('offers nothing for Hypertrophy, Maintenance or a diet phase', () => {
    expect(phaseFocusBlock(stretch(training('hypertrophy'), TODAY), [], TODAY)).toBeNull();
    expect(phaseFocusBlock(stretch(training('maintenance'), TODAY), [], TODAY)).toBeNull();
    expect(phaseFocusBlock(stretch({ setting: 'diet', phase: 'cut' }, TODAY), [], TODAY)).toBeNull();
  });

  it('offers nothing for a phase this build does not know', () => {
    const unknown = { ...stretch(POWER, TODAY), phase: 'conditioning' } as unknown as PhaseStretchResponse;
    expect(phaseFocusBlock(unknown, [], TODAY)).toBeNull();
  });

  it('gives a quarter to ten weeks or more and to an open phase, else a month', () => {
    const period = (end: string | null) => phaseFocusBlock(stretch(POWER, TODAY, end), [], TODAY)?.period;
    expect(period(null)).toBe('quarterly');
    // Dec 16 to Feb 23 is 70 days, both inside the phase.
    expect(period('2027-02-23')).toBe('quarterly');
    expect(period('2027-02-22')).toBe('monthly');
  });

  it('offers nothing for a phase that has ended, and still offers on its last day', () => {
    expect(phaseFocusBlock(stretch(POWER, '2026-12-01', '2026-12-15'), [], TODAY)).toBeNull();
    expect(phaseFocusBlock(stretch(POWER, '2026-12-01', TODAY), [], TODAY)).not.toBeNull();
  });

  it('starts today, for the weeks left, when a block from the phase’s start would be over', () => {
    // A quarter from Sep 1 ran out on Nov 30. Dec 16 to Jan 31 is under ten weeks.
    expect(phaseFocusBlock(stretch(POWER, '2026-09-01', '2027-01-31'), [], TODAY)).toMatchObject({
      start: TODAY,
      period: 'monthly',
    });
    // One from Oct 1 runs to Dec 31, so it keeps the phase's start.
    expect(phaseFocusBlock(stretch(POWER, '2026-10-01'), [], TODAY)).toMatchObject({
      start: '2026-10-01',
      period: 'quarterly',
    });
  });

  it('offers nothing once a block for the quality overlaps the phase, however little', () => {
    const phase = stretch(POWER, '2026-12-10', '2027-01-20');
    const offered = (b: FocusBlock) => phaseFocusBlock(phase, [b], TODAY) !== null;
    expect(offered(block('Power', '2026-11-10'))).toBe(true); // ends Dec 9
    expect(offered(block('Power', '2026-11-11'))).toBe(false); // ends Dec 10
    expect(offered(block('Power', '2027-01-20'))).toBe(false);
    // The offered block runs Dec 10 to Jan 9, inside the phase, so a block after the phase is clear of it.
    expect(offered(block('Power', '2027-01-21'))).toBe(true);
    expect(offered(block('Maximal strength', '2026-12-10'))).toBe(true);
    // An open phase runs on, so any later block for the quality counts.
    expect(phaseFocusBlock(stretch(POWER, '2026-12-10'), [block('Power', '2027-06-01')], TODAY)).toBeNull();
  });
});

describe('phaseFocusBlock beside another phase’s block (#2478)', () => {
  // Strength, then Peaking the day after: both work on Maximal strength.
  const strength = stretch(training('strength'), '2026-12-01', '2026-12-25');
  const peaking = stretch(training('peaking'), '2026-12-26', '2027-01-31');

  it('offers no block that would run alongside one for the same quality, past the phase’s end', () => {
    // Strength's block would run Dec 1 to Dec 31.
    expect(phaseFocusBlock(strength, [block('Maximal strength', '2026-12-26')], TODAY)).toBeNull();
    expect(phaseFocusBlock(strength, [block('Maximal strength', '2026-12-31')], TODAY)).toBeNull();
    expect(phaseFocusBlock(strength, [block('Maximal strength', '2027-01-01')], TODAY)).not.toBeNull();
    expect(phaseFocusBlock(strength, [block('Power', '2026-12-26')], TODAY)).not.toBeNull();
  });

  it('stops suggesting for both once either’s block is added', () => {
    expect(suggested([strength, peaking])).toEqual([strength.id, peaking.id]);
    for (const { block: offered } of phaseFocusSuggestions([strength, peaking], [], TODAY)) {
      expect(suggested([strength, peaking], [block('Maximal strength', offered.start, offered.period)])).toEqual([]);
    }
  });
});

describe('leftoverFocusBlocks (#2478)', () => {
  const before = stretch(POWER, '2026-12-20', '2027-01-31');
  const power = block('Power', '2026-12-20');
  const left = (after: PhaseStretchResponse[], blocks = [power]) => leftoverFocusBlocks(before, after, blocks, TODAY);

  it('finds the block a changed, moved or deleted phase leaves behind', () => {
    expect(left([stretch(training('peaking'), '2026-12-20')])).toEqual([power]);
    expect(left([stretch(POWER, '2027-03-01')])).toEqual([power]);
    expect(left([])).toEqual([power]);
  });

  it('finds every block left, and not one that goes with another phase now', () => {
    const next = block('Power', '2027-01-20');
    expect(left([], [power, next])).toEqual([power, next]);
    expect(left([stretch(POWER, '2027-02-01')], [power, next])).toEqual([power]);
  });

  it('finds none while the block still goes with the phase, or never did', () => {
    expect(left([stretch(POWER, '2026-12-27')])).toEqual([]);
    expect(left([], [block('Grip', '2026-12-20'), block('Power', '2027-02-01')])).toEqual([]);
    expect(leftoverFocusBlocks(stretch(training('hypertrophy'), '2026-12-20'), [], [power], TODAY)).toEqual([]);
  });

  it('finds none once the block has ended', () => {
    expect(leftoverFocusBlocks(stretch(POWER, '2026-11-01'), [], [block('Power', '2026-11-01')], TODAY)).toEqual([]);
  });
});

describe('phaseFocusSuggestions (#2478)', () => {
  it('suggests for a phase that covers today or starts within 14 days, by default', () => {
    expect(suggested([stretch(POWER, '2026-12-01')])).toEqual(['power-2026-12-01']);
    expect(suggested([stretch(POWER, '2026-12-30')])).toEqual(['power-2026-12-30']);
    expect(suggested([stretch(POWER, '2026-12-31')])).toEqual([]);
  });

  it('reads no look-ahead, or null, as the default 14 days', () => {
    expect(suggested([stretch(POWER, '2026-12-30')], [], null)).toEqual(['power-2026-12-30']);
    expect(suggested([stretch(POWER, '2026-12-31')], [], null)).toEqual([]);
    expect(suggested([stretch(POWER, '2026-12-31')], [], undefined)).toEqual([]);
  });

  it('uses the lifter’s look-ahead: 0 waits for the start, a larger one suggests sooner', () => {
    const today = stretch(POWER, TODAY);
    const tomorrow = stretch(POWER, '2026-12-17');
    expect(suggested([today], [], 0)).toEqual(['power-2026-12-16']);
    expect(suggested([stretch(POWER, '2026-12-01')], [], 0)).toEqual(['power-2026-12-01']);
    expect(suggested([tomorrow], [], 0)).toEqual([]);
    expect(suggested([tomorrow], [], 1)).toEqual(['power-2026-12-17']);
    expect(suggested([stretch(POWER, '2027-01-13')], [], 28)).toEqual(['power-2027-01-13']);
    expect(suggested([stretch(POWER, '2027-01-14')], [], 28)).toEqual([]);
    expect(suggested([stretch(POWER, '2027-02-14')], [], 60)).toEqual(['power-2027-02-14']);
    expect(suggested([stretch(POWER, '2027-02-15')], [], 60)).toEqual([]);
  });

  it('stays away once turned down, and once the block is there', () => {
    expect(suggested([stretch(POWER, TODAY, null, true)])).toEqual([]);
    expect(suggested([stretch(POWER, TODAY)], [block('Power', TODAY)])).toEqual([]);
  });

  it('lists the soonest phase first, and leaves the given list as it was', () => {
    const stretches = [stretch(POWER, '2026-12-28'), stretch(training('strength'), '2026-12-01', '2026-12-27')];
    expect(suggested(stretches)).toEqual(['strength-2026-12-01', 'power-2026-12-28']);
    expect(stretches[0]?.phase).toBe('power');
  });
});

// #3166: the offer Settings → Phases makes after a save, on web and mobile.
describe('focusOfferQuestion', () => {
  it('says the block starts with the phase when it does, and today otherwise', () => {
    const later = stretch(training('strength'), '2026-12-20');
    const offered = phaseFocusBlock(later, [], TODAY);
    expect(offered && focusOfferQuestion(later, offered)).toBe('Also start a Maximal strength focus block from this phase’s start?');
    expect(offered && focusOfferQuestion(later, { ...offered, start: TODAY })).toBe('Also start a Maximal strength focus block today?');
  });
});
