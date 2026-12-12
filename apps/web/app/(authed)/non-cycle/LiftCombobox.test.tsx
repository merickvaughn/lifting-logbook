import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';
import LiftCombobox from './LiftCombobox';

// The + Workout form's Lift field offered 8 of the API's 12 preset names, so most catalog lifts
// (Thruster, Clean and Press) could never be picked (#2117). These hold it to the whole list the
// API now serves, with and without typing, so a lift that goes missing fails here.

function Harness({ options }: { options: readonly string[] }) {
  const [value, setValue] = useState('');
  return <LiftCombobox value={value} options={options} onChange={setValue} onBlur={() => {}} />;
}

function listed(): string[] {
  return within(screen.getByRole('listbox', { name: 'Catalog matches' }))
    .getAllByRole('option')
    .map((o) => o.textContent ?? '');
}

describe('LiftCombobox offers every catalog lift (#2117)', () => {
  it('lists every lift when opened without typing', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    await user.keyboard('{ArrowDown}');
    expect(listed()).toEqual([...PICKER_LIFT_NAMES]);
  });

  it('lists every lift when the field is clicked or tapped, with no keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    expect(listed()).toEqual([...PICKER_LIFT_NAMES]);
  });

  it('scrolls the option the arrow keys reach into view', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent ?? '');
    };
    try {
      const user = userEvent.setup();
      render(<Harness options={PICKER_LIFT_NAMES} />);
      screen.getByRole('combobox', { name: 'Lift' }).focus();
      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
      expect(scrolled.at(-1)).toBe(PICKER_LIFT_NAMES[2]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('offers each lift as its name is typed', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    const field = screen.getByRole('combobox', { name: 'Lift' });
    for (const name of PICKER_LIFT_NAMES) {
      await user.clear(field);
      // All but the last character: the full name is the field's value, so it lists nothing.
      await user.click(field);
      await user.paste(name.slice(0, -1));
      expect(listed()).toContain(name);
    }
  });

  it.each([
    ['Barbell Thruster', 'Thruster'],
    ['Clean & Press', 'Clean and Press'],
    ['Weighted Pull', 'Pull-up'],
    ['back squat', 'Squat'],
  ])('offers the lift an alias names: %s finds %s', async (typed, name) => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    const field = screen.getByRole('combobox', { name: 'Lift' });
    await user.click(field);
    await user.paste(typed);
    expect(listed()).toContain(name);
  });
});
