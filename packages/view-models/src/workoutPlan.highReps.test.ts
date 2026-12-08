import {
  estimateOneRepMax,
  PRESET_BASE_SPECS,
  trainingMaxFromOneRepMax,
} from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { PROGRAMS, templateSeedSpecs } from './programs';
import { computePlannedSets } from './workoutPlan';

// #1843, #1841: onboarding sets a training max at 90% of a one-rep max, so a high-rep row that
// plans at the training max asks for a weight that can't be lifted for its reps. This runs the
// workout page's planner over every built-in row, from that training max.

/** The heaviest weight the Brzycki formula puts within `reps` reps of `oneRepMax`. */
const brzyckiWeight = (oneRepMax: number, reps: number) => (oneRepMax * (37 - reps)) / 36;

const workWeights = (row: LiftingProgramSpecResponse, trainingMax: number) =>
  computePlannedSets(row, trainingMax)
    .filter((set) => set.type === 'work')
    .map((set) => set.weight);

const presetRows = (program: string) => (PRESET_BASE_SPECS[program] ?? []) as LiftingProgramSpecResponse[];

const available = PROGRAMS.filter((p) => p.available).map((p) => p.id);

describe('planned weights of built-in high-rep rows (#1843, #1841)', () => {
  it('offers the 10×10', () => {
    expect(available).toContain('gvt-10x10');
  });

  it('the check below sees the high-rep rows', () => {
    expect(available.flatMap(presetRows).filter((row) => row.reps >= 8).length).toBeGreaterThan(0);
  });

  // Every preset, not only the available ones, so a row added to one is checked before it ships.
  it.each(Object.keys(PRESET_BASE_SPECS))('%s plans every row of 8 or more reps within its reps', (program) => {
    const over: string[] = [];
    for (const oneRepMax of [100, 150, 225, 315, 405]) {
      const trainingMax = trainingMaxFromOneRepMax(oneRepMax);
      for (const row of presetRows(program).filter((r) => r.reps >= 8)) {
        const heaviest = Math.max(...workWeights(row, trainingMax));
        if (heaviest > brzyckiWeight(oneRepMax, row.reps)) {
          over.push(`${row.lift} ${row.sets}×${row.reps} at ${heaviest} lb from a ${oneRepMax} lb 1RM`);
        }
      }
    }
    expect(over).toEqual([]);
  });

  // The 10×10's author starts the lower lifts at a 12-rep max and the upper lifts at a 20-rep max.
  it('plans the 10×10 at 75% of the training max below and two thirds above', () => {
    const trainingMax = trainingMaxFromOneRepMax(estimateOneRepMax(300, 1));
    expect(trainingMax).toBe(270);
    const planned = Object.fromEntries(presetRows('gvt-10x10').map((row) => [row.lift, workWeights(row, trainingMax)]));
    const tenSetsAt = (weight: number) => Array.from({ length: 10 }, () => weight);
    for (const lower of ['Squat', 'Dumbbell Lunge', 'Front Squat', 'Romanian Deadlift']) {
      expect(planned[lower]).toEqual(tenSetsAt(205));
    }
    for (const upper of ['Incline Dumbbell Press', 'Dumbbell Row', 'Lat Pulldown', 'Dumbbell Bench Press']) {
      expect(planned[upper]).toEqual(tenSetsAt(180));
    }
  });

  it("leaves Leangains' 5-rep Deadlift at the training max", () => {
    const deadlift = presetRows('leangains').find((row) => row.lift === 'Deadlift');
    expect(deadlift && workWeights(deadlift, 200)).toEqual([200]);
  });

  it('keeps the shares on a program cloned from Leangains', () => {
    const cloned = templateSeedSpecs('leangains');
    expect(cloned.length).toBeGreaterThan(0);
    for (const row of cloned) {
      expect(row.loadPct).toBe(presetRows('leangains').find((preset) => preset.lift === row.lift)?.loadPct);
    }
    expect(cloned.find((row) => row.lift === 'Cable Row')?.loadPct).toBe(0.75);
  });
});
