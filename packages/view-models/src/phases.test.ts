import { DIET_PHASES, TRAINING_PHASES } from '@lifting-logbook/types/values';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import { DIET_PHASE_LABELS, TRAINING_PHASE_LABELS, phaseTag } from './phases';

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
