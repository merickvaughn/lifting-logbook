import { LIFT_CATALOG, calculateAddedWeight, getBodyweightComponentLifts, isBodyweightLift, offeredAddedLoad } from '@src/core';

describe('isBodyweightLift', () => {
  it('reads a built-in lift by any spelling', () => {
    expect(isBodyweightLift('Dips', [])).toBe(true);
    expect(isBodyweightLift('Weighted Pull-ups', [])).toBe(true);
    expect(isBodyweightLift('Squat', [])).toBe(false);
  });

  it("reads a custom lift's own flag, by name or id", () => {
    const ringDip = { id: 'c1', name: 'Ring Dip', isBodyweightComponent: true };
    expect(isBodyweightLift('Ring Dip', [ringDip])).toBe(true);
    expect(isBodyweightLift('c1', [ringDip])).toBe(true);
    expect(isBodyweightLift('Ring Dip', [{ ...ringDip, isBodyweightComponent: false }])).toBe(false);
  });

  it('lets an unflagged custom lift override a non-reserved built-in name', () => {
    // A stored custom lift always has the flag; one without it falls back to the built-in.
    expect(isBodyweightLift('Pull-up', [{ id: 'c2', name: 'Pull-up', isBodyweightComponent: false }])).toBe(false);
    expect(isBodyweightLift('Pull-up', [{ id: 'c2', name: 'Pull-up' }])).toBe(true);
  });

  it("keeps a reserved name the built-in's, whatever custom lift shares it", () => {
    expect(isBodyweightLift('Dips', [{ id: 'c3', name: 'Dips', isBodyweightComponent: false }])).toBe(true);
    expect(isBodyweightLift('Squat', [{ id: 'c4', name: 'Squat', isBodyweightComponent: true }])).toBe(false);
  });
});

describe('offeredAddedLoad', () => {
  it('is the total less the body weight', () => {
    expect(offeredAddedLoad(200, 180)).toBe(20);
  });

  it('is never below zero', () => {
    expect(offeredAddedLoad(160, 180)).toBe(0);
  });

  it('drops the float noise of a body weight entered in kg', () => {
    expect(offeredAddedLoad(200, 81.8 * 2.20462)).toBe(19.66);
  });
});

describe('calculateAddedWeight', () => {
  it('returns positive added weight when target exceeds body weight', () => {
    expect(calculateAddedWeight(100, 80)).toBe(20);
  });

  it('returns zero when target equals body weight', () => {
    expect(calculateAddedWeight(80, 80)).toBe(0);
  });

  it('returns negative value when target is less than body weight', () => {
    expect(calculateAddedWeight(60, 80)).toBe(-20);
  });

  it('handles fractional weights', () => {
    expect(calculateAddedWeight(92.5, 80)).toBeCloseTo(12.5);
  });
});

describe('getBodyweightComponentLifts', () => {
  it('returns chin-up, pull-up, and dip from the real catalog', () => {
    const result = getBodyweightComponentLifts(LIFT_CATALOG);
    const ids = result.map((l) => l.id);
    expect(ids).toContain('chin-up');
    expect(ids).toContain('pull-up');
    expect(ids).toContain('dip');
  });

  it('excludes non-bodyweight lifts', () => {
    const result = getBodyweightComponentLifts(LIFT_CATALOG);
    const ids = result.map((l) => l.id);
    expect(ids).not.toContain('back-squat');
    expect(ids).not.toContain('bench-press');
    expect(ids).not.toContain('deadlift');
    expect(ids).not.toContain('barbell-row');
  });

  it('returns only lifts with isBodyweightComponent === true', () => {
    const result = getBodyweightComponentLifts(LIFT_CATALOG);
    for (const lift of result) {
      expect(lift.isBodyweightComponent).toBe(true);
    }
  });
});
