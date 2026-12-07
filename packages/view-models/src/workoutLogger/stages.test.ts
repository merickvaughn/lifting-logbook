import { addStage, initialStageEntries, NO_STAGES, parseStageEntries, stagesSummary } from './stages';
import type { LoggedSet } from './types';

// #1741: a drop or rest-pause set's later stages in the logger.

describe('initialStageEntries', () => {
  const plan = {
    setStyle: 'rest_pause' as const,
    stages: [
      { weight: 210, reps: 3, restSeconds: 20 },
      { weight: 210, reps: null, restSeconds: 20 },
    ],
  };

  it("opens with the plan's stages, in the input's terms, a stage of as many as possible blank", () => {
    expect(initialStageEntries(undefined, plan, (load) => load - 180)).toEqual({
      setStyle: 'rest_pause',
      stages: [
        { weight: '30', reps: '3', restSeconds: 20 },
        { weight: '30', reps: '', restSeconds: 20 },
      ],
    });
  });

  it("opens a logged set with its own stages, not the plan's, and none for a set of one stage", () => {
    const record = { id: 'r', weight: 225, reps: 8, setStyle: 'drop', stages: [{ weight: 185, reps: 6 }] } as LoggedSet;
    expect(initialStageEntries(record, plan, (load) => load)).toEqual({
      setStyle: 'drop',
      stages: [{ weight: '185', reps: '6' }],
    });
    expect(initialStageEntries({ id: 'r', weight: 225, reps: 8 } as LoggedSet, plan, (load) => load)).toEqual(NO_STAGES);
  });

  it('opens with none when nothing plans stages', () => {
    expect(initialStageEntries(undefined, undefined, (load) => load)).toEqual(NO_STAGES);
  });
});

describe('addStage', () => {
  it('starts a drop one increment under the stage before it, or the set, never below 0', () => {
    expect(addStage('drop', [], '225', 5)).toEqual({ weight: '220', reps: '' });
    expect(addStage('drop', [{ weight: '185', reps: '6' }], '225', 2.5)).toEqual({ weight: '182.5', reps: '' });
    expect(addStage('drop', [], '2', 5)).toEqual({ weight: '0', reps: '' });
  });

  it('starts a rest-pause stage at the set’s weight with the default rest', () => {
    expect(addStage('rest_pause', [{ weight: '185', reps: '3', restSeconds: 20 }], '185', 5)).toEqual({
      weight: '185',
      reps: '',
      restSeconds: 15,
    });
  });
});

describe('parseStageEntries', () => {
  it('is no stages for a set with none', () => {
    expect(parseStageEntries(NO_STAGES, 225)).toEqual({ setStyle: null });
  });

  it('parses a drop set’s stages, with no rest', () => {
    const entries = { setStyle: 'drop' as const, stages: [{ weight: '185', reps: '6' }, { weight: '135', reps: '8' }] };
    expect(parseStageEntries(entries, 225)).toEqual({
      setStyle: 'drop',
      stages: [
        { weight: 185, reps: 6 },
        { weight: 135, reps: 8 },
      ],
    });
  });

  it('names the stage whose reps are blank', () => {
    const entries = { setStyle: 'drop' as const, stages: [{ weight: '185', reps: '6' }, { weight: '135', reps: '' }] };
    expect(parseStageEntries(entries, 225)).toEqual({ message: 'Enter reps for stage 3.' });
  });

  it('shows the API’s own check: a drop no lighter than the stage before it', () => {
    const entries = { setStyle: 'drop' as const, stages: [{ weight: '225', reps: '6' }] };
    expect(parseStageEntries(entries, 225)).toEqual({
      message: 'Stage 2 of a drop set must be lighter than the stage before it.',
    });
  });

  it('gives a rest-pause stage its rest, the default when it has none', () => {
    const entries = { setStyle: 'rest_pause' as const, stages: [{ weight: '185', reps: '3' }] };
    expect(parseStageEntries(entries, 185)).toEqual({
      setStyle: 'rest_pause',
      stages: [{ weight: 185, reps: 3, restSeconds: 15 }],
    });
  });
});

describe('stagesSummary', () => {
  const lbs = (w: number) => `${w} lbs`;

  it('lists the stages after the set, and a rest-pause stage’s rest', () => {
    expect(stagesSummary({ stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }] }, lbs)).toBe(
      ', then 185 lbs × 6, 135 lbs × 8',
    );
    expect(stagesSummary({ stages: [{ weight: 185, reps: 3, restSeconds: 15 }] }, lbs)).toBe(', then 185 lbs × 3 after 15 s');
  });

  it('is empty for a set of one stage', () => {
    expect(stagesSummary({}, lbs)).toBe('');
  });
});
