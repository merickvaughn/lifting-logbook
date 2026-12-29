import { DIET_PHASES, PHASE_SUGGESTION_DAYS_LIMITS, TRAINING_PHASES } from '@lifting-logbook/types/values';
import type { FocusBlock, PhaseStretchResponse } from '@lifting-logbook/types';
import {
  DIET_PHASE_LABELS,
  TRAINING_PHASE_LABELS,
  deletedPhaseStatus,
  newestFirst,
  overlapMessage,
  parseSuggestionDays,
  phaseDraftProblem,
  phaseTag,
  savedPhaseStatus,
  stretchSpan,
  withLeftoverBlocks,
} from './phases';

function stretch(
  setting: 'diet' | 'training',
  phase: string,
  startDate: string,
  endDate: string | null,
): PhaseStretchResponse {
  return {
    id: `${setting}-${phase}-${startDate}`,
    setting,
    phase,
    startDate,
    endDate,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as PhaseStretchResponse;
}

// #1564: the tag a workout and a History row show for a date.
describe('phaseTag', () => {
  const cut = stretch('diet', 'cut', '2026-01-05', '2026-03-31');
  const strength = stretch('training', 'strength', '2026-02-01', null);

  const text = (stretches: Parameters<typeof phaseTag>[0], date: string) => phaseTag(stretches, date)?.text ?? null;

  it('names the diet phase, then the training phase, of a date inside both', () => {
    expect(text([strength, cut], '2026-03-01')).toBe('Cut · Strength');
  });

  it('names the diet phase alone when only it holds the date', () => {
    expect(text([cut, strength], '2026-01-20')).toBe('Cut');
  });

  it('is null when no stretch holds the date', () => {
    expect(phaseTag([cut, strength], '2026-01-01')).toBeNull();
    expect(phaseTag([], '2026-03-01')).toBeNull();
  });

  it('holds a stretch’s start and end dates, and runs an open stretch on', () => {
    expect(text([cut], '2026-01-05')).toBe('Cut');
    expect(text([cut], '2026-03-31')).toBe('Cut');
    expect(text([cut], '2026-04-01')).toBeNull();
    expect(text([strength], '2031-06-01')).toBe('Strength');
  });

  it('names the setting for Maintenance', () => {
    const dietMaint = stretch('diet', 'maintenance', '2026-05-01', null);
    const trainingMaint = stretch('training', 'maintenance', '2026-05-01', null);
    expect(text([dietMaint, trainingMaint], '2026-05-02')).toBe('Diet maintenance · Training maintenance');
    const cutMay = stretch('diet', 'cut', '2026-05-01', '2026-06-30');
    expect(text([cutMay, trainingMaint], '2026-05-02')).toBe('Cut · Training maintenance');
  });

  it('uses the Settings label for every other value', () => {
    expect(text([stretch('diet', 'bulk', '2026-01-01', null), stretch('training', 'power', '2026-01-01', null)], '2026-01-02')).toBe(
      'Bulk · Power (plyometric)',
    );
  });

  it('shows a value this build has no label for as the API sent it', () => {
    const future = { ...stretch('diet', 'cut', '2026-01-01', null), phase: 'reverse-diet' } as unknown as PhaseStretchResponse;
    expect(phaseTag([future], '2026-01-02')).toEqual({ text: 'reverse-diet', spoken: 'Diet phase reverse-diet' });
  });

  it('says which setting each value is in, for a screen reader', () => {
    expect(phaseTag([strength, cut], '2026-03-01')?.spoken).toBe('Diet phase Cut, Training phase Strength');
    expect(phaseTag([strength], '2026-03-01')?.spoken).toBe('Training phase Strength');
  });
});

// Every value of each union has its label (#1562). The Record types make a missing one a type
// error; this pins the words.
describe('phase labels', () => {
  it('labels every diet phase', () => {
    expect(DIET_PHASES.map((p) => DIET_PHASE_LABELS[p])).toEqual(['Cut', 'Bulk', 'Recomp', 'Maintenance']);
  });

  it('labels every training phase', () => {
    expect(TRAINING_PHASES.map((p) => TRAINING_PHASE_LABELS[p])).toEqual([
      'Hypertrophy',
      'Strength',
      'Power (plyometric)',
      'Peaking',
      'Maintenance',
    ]);
  });
});

// #3166: Settings → Phases' editor, shared by the web page and the mobile screen.
describe('the phases editor', () => {
  const cut = stretch('diet', 'cut', '2026-01-05', '2026-03-31');
  const bulk = stretch('diet', 'bulk', '2026-04-01', null);

  it('lists newest first', () => {
    expect(newestFirst([cut, bulk]).map((s) => s.phase)).toEqual(['bulk', 'cut']);
  });

  it('writes a span with both dates, or onward for an open stretch', () => {
    expect(stretchSpan(cut)).toBe('Jan 5, 2026 to Mar 31, 2026');
    expect(stretchSpan(bulk)).toBe('Apr 1, 2026 onward');
  });

  it('says what to fix in a draft, and where', () => {
    const draft = { id: null, phase: 'cut', startDate: '2026-01-05', endDate: '' };
    expect(phaseDraftProblem(draft, 'diet')).toBeUndefined();
    expect(phaseDraftProblem({ ...draft, phase: '' }, 'training')).toEqual({ message: 'Choose a training phase.', field: 'phase' });
    expect(phaseDraftProblem({ ...draft, startDate: '0002-01-01' }, 'diet')?.field).toBe('start');
    expect(phaseDraftProblem({ ...draft, endDate: '2026-02' }, 'diet')).toEqual({
      message: 'Enter a whole end date, or leave it blank.',
      field: 'end',
    });
    expect(phaseDraftProblem({ ...draft, endDate: '2026-01-04' }, 'diet')).toEqual({
      message: 'The end date can’t be before the start date.',
      field: 'end',
    });
  });

  it('names the stretch in the way of an overlap, else the API’s message', () => {
    expect(overlapMessage(cut, 'Overlaps')).toBe('This overlaps Cut, Jan 5, 2026 to Mar 31, 2026. Change the dates, or edit that one first.');
    expect(overlapMessage(null, 'Overlaps another stretch')).toBe('Overlaps another stretch. Change the dates, or edit that one first.');
    expect(overlapMessage(null, 'Overlaps!')).toBe('Overlaps! Change the dates, or edit that one first.');
  });

  it('says what a save did, with the open stretch an add ended', () => {
    const ended = { ...stretch('diet', 'cut', '2026-01-05', null), endDate: '2026-03-31' };
    expect(savedPhaseStatus(bulk)).toBe('Saved Bulk, Apr 1, 2026 onward.');
    expect(savedPhaseStatus(bulk, { ended })).toBe('Saved Bulk, Apr 1, 2026 onward. Cut now ends Mar 31, 2026.');
    expect(savedPhaseStatus(bulk, { listUnread: true })).toBe('Saved Bulk, Apr 1, 2026 onward. Reload to see any phase it ended.');
    expect(deletedPhaseStatus(cut)).toBe('Deleted Cut, Jan 5, 2026 to Mar 31, 2026.');
  });

  it('adds the focus blocks a change leaves planned, with a link to the first', () => {
    const block = (id: string, start: string) =>
      ({ id, series: id, area: 'Maximal strength', period: 'monthly', align: 'calendar', start, pool: [] }) as unknown as FocusBlock;
    expect(withLeftoverBlocks('Deleted.', [])).toEqual({ text: 'Deleted.', block: null });
    expect(withLeftoverBlocks('Deleted.', [block('a', '2026-05-01')])).toEqual({
      text: 'Deleted. Your Maximal strength focus block, May 2026, is still planned.',
      block: { id: 'a', text: 'See it on Focus work' },
    });
    expect(withLeftoverBlocks('Deleted.', [block('a', '2026-05-01'), block('b', '2026-06-01')]).text).toBe(
      'Deleted. Your Maximal strength focus blocks, May 2026 and June 2026, are still planned.',
    );
  });

  it('reads the lead time as a whole number in range, or empty for the default', () => {
    const { MIN, MAX } = PHASE_SUGGESTION_DAYS_LIMITS;
    const error = `Enter a whole number of days from ${MIN} to ${MAX}.`;
    expect(parseSuggestionDays('')).toEqual({ days: null });
    expect(parseSuggestionDays(String(MIN))).toEqual({ days: MIN });
    expect(parseSuggestionDays(String(MAX + 1))).toEqual({ error });
    expect(parseSuggestionDays('2.5')).toEqual({ error });
    expect(parseSuggestionDays('soon')).toEqual({ error });
  });
});
