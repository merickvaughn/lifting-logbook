import { render, screen, within } from '@testing-library/react';
import { buildMuscleTargetResolver, defaultPoolEntry, prescribe } from '@lifting-logbook/core';
import type { FocusBlock, FocusPoolEntry, FocusPrescriptionResponse } from '@lifting-logbook/types';
import { describePrescription } from '@lifting-logbook/view-models/focusWorkout';
import { newFocusBlock } from '@lifting-logbook/view-models';
import FocusPoolRow from './FocusPoolRow';

// #2585: focus weights are stored in lbs (ADR-039), so the Focus page and the workout convert the
// same stored number to a kg lifter's unit and show the same weight.
const block = newFocusBlock('Shoulders', '2026-10-01') as FocusBlock;

function renderKg(entry: FocusPoolEntry, onBlock: FocusBlock = block) {
  render(
    <FocusPoolRow
      block={onBlock}
      entry={entry}
      programLifts={[]}
      unit="kg"
      waveIncrements={{ plate: 5, plateVaries: false }}
      onChange={jest.fn()}
      onChangeLift={jest.fn()}
      onAddLift={jest.fn()}
      liftChoices={[]}
      resolveMuscles={buildMuscleTargetResolver([])}
      onRemove={jest.fn()}
    />,
  );
}

/** The `<n> kg` weights in a text, in order. */
const kg = (text: string | null | undefined) => [...(text ?? '').matchAll(/([\d.]+) kg/g)].map((m) => m[1]);

describe('focus weights for a kg lifter (#2585)', () => {
  it('shows the Weight stepper’s value as the workout shows the planned set', () => {
    const doubled = { ...block, progression: 'double' as const };
    const entry = { ...defaultPoolEntry('Lateral Raise'), weight: 100 };
    renderKg(entry, doubled);
    const stepper = kg(screen.getByLabelText('Weight (Lateral Raise)').textContent);
    const rx = prescribe(doubled, entry, entry.sets, 5, '2026-10-07') as FocusPrescriptionResponse;
    const workout = kg(describePrescription(rx, 'kg').perSet);
    expect(stepper).toEqual(['45.36']);
    expect(workout).toEqual(stepper);
  });

  it('shows the Training max stepper and the wave’s weeks as the workout shows week 1', () => {
    const entry = { ...defaultPoolEntry('Lateral Raise'), style: 'wave_531' as const, trainingMax: 200, sets: 3, repsLow: 5, repsHigh: 5, waveStart: '2026-10-05' };
    renderKg(entry);
    expect(kg(screen.getByLabelText('Training max (Lateral Raise)').textContent)).toEqual(['90.72']);
    const week1 = within(screen.getByRole('list', { name: 'The wave’s weeks' })).getAllByRole('listitem')[0];
    const rx = prescribe(block, entry, 3, 5, '2026-10-05') as FocusPrescriptionResponse;
    const workout = kg(describePrescription(rx, 'kg').setSpecs?.join(', '));
    expect(kg(week1?.textContent)).toEqual(['58.97', '68.04', '77.11']);
    expect(workout).toEqual(kg(week1?.textContent));
  });
});
