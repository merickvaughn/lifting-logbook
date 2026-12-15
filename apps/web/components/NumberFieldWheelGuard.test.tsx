import { act, fireEvent, render, screen } from '@testing-library/react';
import { NumberFieldWheelGuard } from './NumberFieldWheelGuard';

// jsdom doesn't step a number field on wheel, so these check the read-only window the guard opens
// (#2394). e2e/non-cycle-workout.spec.ts turns a real wheel in Chromium.

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function renderFields() {
  render(
    <>
      <NumberFieldWheelGuard />
      <input aria-label="Reps" type="number" />
      <input aria-label="Weight" type="number" />
      <input aria-label="Fixed" type="number" readOnly />
      <input aria-label="Lift" type="text" />
    </>,
  );
  return (name: string) => screen.getByLabelText<HTMLInputElement>(name);
}

it('makes a focused number field read-only for the wheel event alone, and keeps its focus', () => {
  const reps = renderFields()('Reps');
  act(() => reps.focus());
  // Not cancelled, so the page still scrolls.
  expect(fireEvent.wheel(reps, { deltaY: 100 })).toBe(true);
  expect(reps.readOnly).toBe(true);
  jest.runAllTimers();
  expect(reps.readOnly).toBe(false);
  expect(reps).toHaveFocus();
});

it('leaves an unfocused number field, a text field and a read-only field as they were', () => {
  const field = renderFields();
  act(() => field('Reps').focus());
  fireEvent.wheel(field('Weight'), { deltaY: 100 });
  expect(field('Weight').readOnly).toBe(false);

  act(() => field('Lift').focus());
  fireEvent.wheel(field('Lift'), { deltaY: 100 });
  expect(field('Lift').readOnly).toBe(false);

  act(() => field('Fixed').focus());
  fireEvent.wheel(field('Fixed'), { deltaY: 100 });
  jest.runAllTimers();
  expect(field('Fixed').readOnly).toBe(true);
});
