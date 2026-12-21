import {
  formatStages,
  parseSetStyle,
  parseStages,
  setStructureProblem,
  setVolume,
  stageName,
  stageRestText,
  styleLabel,
  withSetStructure,
} from '@src/core';

// A set continued in stages is one record whose weight and reps are the first stage (#1738).
describe('setStructureProblem (#1738)', () => {
  // The message alone, which is what the API sends back.
  const problemIn = (set: Parameters<typeof setStructureProblem>[0]) => setStructureProblem(set)?.message;

  it('accepts a set of one stage, in a group or not', () => {
    expect(problemIn({ weight: 185 })).toBeUndefined();
    expect(problemIn({ weight: 185, setGroup: 'A' })).toBeUndefined();
  });

  it('accepts a drop set whose stages get lighter, and a rest-pause set at its own weight', () => {
    expect(
      problemIn({ weight: 225, setStyle: 'drop', stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }] }),
    ).toBeUndefined();
    expect(
      problemIn({
        weight: 185,
        setStyle: 'rest_pause',
        stages: [{ weight: 185, reps: 3, restSeconds: 15 }, { weight: 185, reps: 2 }],
      }),
    ).toBeUndefined();
  });

  it('refuses stages without a style, and a style without stages', () => {
    expect(problemIn({ weight: 185, stages: [{ weight: 135, reps: 8 }] })).toMatch(/need a set style/);
    expect(problemIn({ weight: 185, setStyle: 'drop' })).toMatch(/at least one stage/);
    expect(problemIn({ weight: 185, setStyle: 'drop', stages: [] })).toMatch(/at least one stage/);
  });

  it('refuses stages on a complex set, and a complex set in a group', () => {
    expect(
      problemIn({ weight: 95, complex: 'Bear', setStyle: 'drop', stages: [{ weight: 65, reps: 5 }] }),
    ).toMatch(/complex set can't have stages/);
    expect(problemIn({ weight: 95, complex: 'Bear', setGroup: 'A' })).toMatch(/complex set can't also be/);
  });

  // The import reports a problem in the field it names, so a complex set's group is the group's.
  it('names the field each problem is in', () => {
    expect(setStructureProblem({ weight: 95, complex: 'Bear', setGroup: 'A' })?.field).toBe('setGroup');
    expect(setStructureProblem({ weight: 95, complex: 'Bear', setStyle: 'drop', stages: [{ weight: 65, reps: 5 }] })?.field).toBe('stages');
    expect(setStructureProblem({ weight: 185, setGroup: 'A', setStyle: 'drop' })?.field).toBe('stages');
  });

  it("refuses a drop stage that isn't lighter than the one before it, or that has a rest", () => {
    expect(problemIn({ weight: 185, setStyle: 'drop', stages: [{ weight: 185, reps: 6 }] })).toMatch(
      'Drop 1 must be lighter than the weight before it.',
    );
    expect(
      problemIn({ weight: 225, setStyle: 'drop', stages: [{ weight: 185, reps: 6 }, { weight: 195, reps: 4 }] }),
    ).toBe('Drop 2 must be lighter than the weight before it.');
    expect(
      problemIn({ weight: 225, setStyle: 'drop', stages: [{ weight: 185, reps: 6, restSeconds: 10 }] }),
    ).toMatch(/has a rest/);
  });

  it('refuses a rest-pause stage at another weight', () => {
    expect(problemIn({ weight: 185, setStyle: 'rest_pause', stages: [{ weight: 175, reps: 3 }] })).toMatch(
      "Rest-pause 1 must be at the set's weight, 185.",
    );
  });

  it('refuses more than ten stages after the first', () => {
    const stages = Array.from({ length: 11 }, () => ({ weight: 185, reps: 1 }));
    expect(problemIn({ weight: 185, setStyle: 'rest_pause', stages })).toMatch(/at most 10/);
  });
});

describe('set style and stage cells (#1738)', () => {
  it('writes a style as a lifter reads it, and reads it back in any spelling', () => {
    expect(styleLabel('drop')).toBe('drop');
    expect(styleLabel('rest_pause')).toBe('rest-pause');
    for (const cell of ['rest-pause', 'Rest Pause', 'REST_PAUSE', ' rest-pause ']) expect(parseSetStyle(cell)).toBe('rest_pause');
    expect(parseSetStyle('Drop')).toBe('drop');
    expect(parseSetStyle('cluster')).toBeUndefined();
  });

  it('writes stages as `weight x reps`, a rest as @<seconds>s, and reads them back', () => {
    const stages = [{ weight: 185, reps: 3, restSeconds: 15 }, { weight: 182.5, reps: 2 }];
    expect(formatStages(stages)).toBe('185x3@15s; 182.5x2');
    expect(parseStages(formatStages(stages))).toEqual(stages);
    expect(parseStages('185 × 6 ; 135X8')).toEqual([{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }]);
  });

  // Any stage the API stores exports in a form import reads back, however small or large.
  it('reads back a stage whose numbers are written with an exponent', () => {
    const stages = [{ weight: 1e-7, reps: 5 }, { weight: 1e22, reps: 1e21 }];
    expect(formatStages(stages)).toBe('1e-7x5; 1e+22x1e+21');
    expect(parseStages(formatStages(stages))).toEqual(stages);
  });

  it('reads no stages from a cell any part of which it can not read', () => {
    for (const cell of ['185', '185x', '185x0', 'x6', '185x6; heavy', '185x3@0s', '185x3@601s', ';', '185x2.5', '185x1e-1']) {
      expect(parseStages(cell)).toBeUndefined();
    }
  });
});

describe('withSetStructure (#1738)', () => {
  it("keeps a stored row's stages only beside a style, and only when each has a stage's shape", () => {
    const stages = [{ weight: 135, reps: 8 }];
    expect(withSetStructure('A', 'drop', stages)).toEqual({ setGroup: 'A', setStyle: 'drop', stages });
    expect(withSetStructure(null, null, null)).toEqual({});
    expect(withSetStructure(null, null, stages)).toEqual({});
    expect(withSetStructure(null, 'drop', [])).toEqual({});
    expect(withSetStructure(null, 'drop', [{ weight: '135', reps: 8 }])).toEqual({});
    expect(withSetStructure(null, 'cluster', stages)).toEqual({});
  });
});

// The stage labels the logger, the timer and the API's messages share (#1741).
describe('stageName and stageRestText (#1741, #2637)', () => {
  it('names a later stage by its style, numbered from 1 after the set', () => {
    expect([0, 1, 2].map((i) => stageName('drop', i))).toEqual(['Drop 1', 'Drop 2', 'Drop 3']);
    expect([0, 1].map((i) => stageName('rest_pause', i))).toEqual(['Rest-pause 1', 'Rest-pause 2']);
  });

  it("writes a rest-pause stage's rest as its row shows it", () => {
    expect(stageRestText(15)).toBe('after 15 s');
  });
});

describe('setVolume (#1738)', () => {
  it("adds a set's later stages to its weight × reps", () => {
    expect(setVolume({ weight: 225, reps: 5 })).toBe(1125);
    expect(setVolume({ weight: 225, reps: 5, stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }] })).toBe(
      1125 + 1110 + 1080,
    );
  });
});
