import { addStage, initialStageEntries, NO_STAGES, parseStageEntries, savedStageEntries, stagesSummary, type StageEntry } from './stages';
import type { LoggedSet } from './types';

// #1741: a drop or rest-pause set's later stages in the logger.

/** A stage row as typed, with any id. */
const row = (fields: Omit<StageEntry, 'id'>) => ({ id: expect.any(Number), ...fields });
/** A stage row as `parseStageEntries` takes it. */
const typed = (weight: string, reps: string, restSeconds?: number): StageEntry => ({
  id: 0,
  weight,
  reps,
  ...(restSeconds !== undefined && { restSeconds }),
});

describe('initialStageEntries', () => {
  const plan = {
    setStyle: 'drop' as const,
    stages: [
      { weight: 210, reps: 3 },
      { weight: 200, reps: null },
    ],
  };

  it("opens with the plan's stages, in the input's terms, a stage of as many as possible blank", () => {
    expect(initialStageEntries(undefined, plan, (load) => load - 180)).toEqual({
      setStyle: 'drop',
      stages: [row({ weight: '30', reps: '3' }), row({ weight: '20', reps: '' })],
    });
  });

  // A rest-pause stage's weight is the set's, so its row holds none of its own.
  it("opens a planned rest-pause set's stages with no weight of their own", () => {
    const restPause = { setStyle: 'rest_pause' as const, stages: [{ weight: 210, reps: 3, restSeconds: 20 }] };
    expect(initialStageEntries(undefined, restPause, (load) => load)).toEqual({
      setStyle: 'rest_pause',
      stages: [row({ weight: '', reps: '3', restSeconds: 20 })],
    });
  });

  it("opens a logged set with its own stages, not the plan's, and none for a set of one stage", () => {
    const record = { id: 'r', weight: 225, reps: 8, setStyle: 'drop', stages: [{ weight: 185, reps: 6 }] } as LoggedSet;
    expect(initialStageEntries(record, plan, (load) => load)).toEqual({
      setStyle: 'drop',
      stages: [row({ weight: '185', reps: '6' })],
    });
    expect(initialStageEntries({ id: 'r', weight: 225, reps: 8 } as LoggedSet, plan, (load) => load)).toEqual(NO_STAGES);
  });

  it('opens with none when nothing plans stages', () => {
    expect(initialStageEntries(undefined, undefined, (load) => load)).toEqual(NO_STAGES);
  });

  it('gives every stage row its own id', () => {
    const { stages } = initialStageEntries(undefined, plan, (load) => load);
    expect(new Set(stages.map((s) => s.id)).size).toBe(2);
  });
});

describe('addStage', () => {
  it('starts a drop one increment under the stage before it, or the set, never below 0', () => {
    expect(addStage('drop', [], '225', 5)).toEqual(row({ weight: '220', reps: '' }));
    expect(addStage('drop', [typed('185', '6')], '225', 2.5)).toEqual(row({ weight: '182.5', reps: '' }));
    expect(addStage('drop', [], '2', 5)).toEqual(row({ weight: '0', reps: '' }));
  });

  it('starts a rest-pause stage with the default rest, its weight the set’s', () => {
    expect(addStage('rest_pause', [typed('', '3', 20)], '185', 5)).toEqual(row({ weight: '', reps: '', restSeconds: 15 }));
  });

  it('gives a new stage an id no other has', () => {
    const first = addStage('drop', [], '225', 5);
    expect(addStage('drop', [first], '225', 5).id).not.toBe(first.id);
  });
});

describe('parseStageEntries', () => {
  it('is no stages for a set with none', () => {
    expect(parseStageEntries(NO_STAGES, 225)).toEqual({ setStyle: null });
  });

  it('parses a drop set’s stages, with no rest', () => {
    const entries = { setStyle: 'drop' as const, stages: [typed('185', '6'), typed('135', '8')] };
    expect(parseStageEntries(entries, 225)).toEqual({
      setStyle: 'drop',
      stages: [
        { weight: 185, reps: 6 },
        { weight: 135, reps: 8 },
      ],
    });
  });

  it('names the stage whose reps are blank, and the input', () => {
    const entries = { setStyle: 'drop' as const, stages: [typed('185', '6'), typed('135', '')] };
    expect(parseStageEntries(entries, 225)).toEqual({
      message: 'Enter reps for stage 3.',
      invalid: { index: 1, field: 'reps' },
    });
  });

  it('names a drop stage whose weight is blank', () => {
    const entries = { setStyle: 'drop' as const, stages: [typed('', '6')] };
    expect(parseStageEntries(entries, 225)).toEqual({
      message: 'Enter a weight for stage 2.',
      invalid: { index: 0, field: 'weight' },
    });
  });

  // A stage of 0 reps isn't a stage, and the API takes a stage's reps whole (parseStages).
  it.each(['0', '2.5', 'x'])('refuses stage reps of %s', (reps) => {
    const entries = { setStyle: 'drop' as const, stages: [typed('185', reps)] };
    expect(parseStageEntries(entries, 225)).toMatchObject({ message: 'Enter reps for stage 2.' });
  });

  it('shows the API’s own check: a drop no lighter than the stage before it', () => {
    const entries = { setStyle: 'drop' as const, stages: [typed('225', '6')] };
    expect(parseStageEntries(entries, 225)).toEqual({
      message: 'Stage 2 of a drop set must be lighter than the stage before it.',
    });
  });

  it('gives a rest-pause stage its rest, the default when it has none', () => {
    const entries = { setStyle: 'rest_pause' as const, stages: [typed('', '3')] };
    expect(parseStageEntries(entries, 185)).toEqual({
      setStyle: 'rest_pause',
      stages: [{ weight: 185, reps: 3, restSeconds: 15 }],
    });
  });

  // A rest-pause stage must be at the set's weight, so it is always logged at it.
  it("logs a rest-pause stage at the set's weight, whatever its row holds", () => {
    const entries = { setStyle: 'rest_pause' as const, stages: [typed('185', '3', 20), typed('', '2', 20)] };
    expect(parseStageEntries(entries, 195)).toEqual({
      setStyle: 'rest_pause',
      stages: [
        { weight: 195, reps: 3, restSeconds: 20 },
        { weight: 195, reps: 2, restSeconds: 20 },
      ],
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

describe('savedStageEntries (#2293)', () => {
  it('reads saved rows back, with new ids', () => {
    const saved = { setStyle: 'rest_pause', stages: [{ id: 1, weight: '', reps: '3', restSeconds: 20 }, { id: 1, weight: '', reps: '' }] };
    const read = savedStageEntries(JSON.parse(JSON.stringify(saved)));
    expect(read).toEqual({
      setStyle: 'rest_pause',
      stages: [
        { id: expect.any(Number), weight: '', reps: '3', restSeconds: 20 },
        { id: expect.any(Number), weight: '', reps: '' },
      ],
    });
    expect(new Set(read?.stages.map((s) => s.id)).size).toBe(2);
  });

  it('keeps that the planned stages were all removed', () => {
    expect(savedStageEntries({ setStyle: null, stages: [] })).toEqual(NO_STAGES);
  });

  it.each([null, 'drop', {}, { setStyle: 'cluster', stages: [] }, { setStyle: 'drop', stages: [{ reps: '6' }] }, { setStyle: 'drop', stages: [null] }])(
    'is null for %j',
    (value) => {
      expect(savedStageEntries(value)).toBeNull();
    },
  );
});
