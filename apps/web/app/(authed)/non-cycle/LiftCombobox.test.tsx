import { readFileSync } from 'fs';
import { join } from 'path';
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

const ALPHABETICAL = [...PICKER_LIFT_NAMES].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

function listed(): string[] {
  return within(screen.getByRole('listbox', { name: 'Catalog matches' }))
    .getAllByRole('option')
    .map((o) => o.textContent ?? '');
}

// The option the arrow keys reach was shown only by the grey hover fill (#2196). Its bar is CSS,
// which jsdom doesn't paint, so this reads the rules: the active option has a cue in the 3:1 mark
// color, and hover alone doesn't get it.
describe('the arrow-key option has a cue besides a grey fill (#2196)', () => {
  const css = readFileSync(join(__dirname, 'NonCycleWorkout.module.css'), 'utf8');
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selector.split(',').map((s) => s.trim()),
    body,
  }));

  it('gives .comboActive a bar in --color-accent-mark', () => {
    const own = rules.filter((r) => r.selectors.length === 1 && r.selectors[0] === '.comboActive');
    expect(own.some((r) => /box-shadow:\s*inset[^;]*var\(--color-accent-mark\)/.test(r.body))).toBe(true);
  });

  it('keeps the bar off hover', () => {
    const hover = rules.filter((r) => r.selectors.some((s) => s.includes(':hover')));
    expect(hover.length).toBeGreaterThan(0);
    expect(hover.every((r) => !/accent-mark|box-shadow|outline/.test(r.body))).toBe(true);
  });

  it('outlines the active option when forced colors drop the bar', () => {
    expect(css).toMatch(/@media \(forced-colors: active\)\s*\{\s*\.comboActive\s*\{[^}]*outline:\s*2px solid Highlight/);
  });
});

describe('LiftCombobox offers every catalog lift (#2117)', () => {
  it('lists every lift when opened without typing', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    await user.keyboard('{ArrowDown}');
    expect(listed()).toEqual(ALPHABETICAL);
  });

  it('lists every lift when the field is clicked or tapped, with no keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    expect(listed()).toEqual(ALPHABETICAL);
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
      expect(scrolled.at(-1)).toBe(ALPHABETICAL[2]);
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

  // The option shows the spelling that matched, so the lifter sees why it's offered (#2164).
  it.each([
    ['Barbell Thruster', 'Thruster (Barbell Thruster)'],
    ['Clean & Press', 'Clean and Press (Clean & Press)'],
    ['Weighted Pull', 'Pull-up (Weighted Pull-ups)'],
    ['back squat', 'Squat (Back Squat)'],
    ['RDL', 'Romanian Deadlift (RDL)'],
    ['OHP', 'Overhead Press (OHP)'],
  ])('offers the lift an alias names: %s finds %s', async (typed, name) => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    const field = screen.getByRole('combobox', { name: 'Lift' });
    await user.click(field);
    await user.paste(typed);
    expect(listed()).toContain(name);
  });
});

describe('LiftCombobox order and empty state (#2137)', () => {
  it('lists the lifts alphabetically, not in catalog order', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    const names = listed();
    expect(names).toEqual(ALPHABETICAL);
    expect(names.indexOf('Calf Raise')).toBeLessThan(names.indexOf('Squat'));
  });

  it('says the typed name will be used when nothing matches, in a live region', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    await user.paste('zzzz');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByText('No catalog lift matches; the name you typed will be used.')).toHaveAttribute('aria-live', 'polite');
  });

  it('keeps the typed name in the field after blur when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    const field = screen.getByRole('combobox', { name: 'Lift' });
    await user.click(field);
    await user.paste('Zercher Squat');
    await user.tab();
    expect(field).toHaveValue('Zercher Squat');
  });

  it('shows no message while something matches or once a full name is typed', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    const field = screen.getByRole('combobox', { name: 'Lift' });
    await user.click(field);
    await user.paste('squ');
    expect(screen.queryByText(/No catalog lift matches/)).toBeNull();
    await user.clear(field);
    await user.paste('Squat');
    expect(screen.queryByText(/No catalog lift matches/)).toBeNull();
  });
});

describe('LiftCombobox shows why a lift matched, and keeps the form still (#2164)', () => {
  it('fills in the name alone when an option matched through an alias is picked', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    const field = screen.getByRole('combobox', { name: 'Lift' });
    await user.click(field);
    await user.paste('RDL');
    await user.click(screen.getByRole('option', { name: 'Romanian Deadlift (RDL)' }));
    expect(field).toHaveValue('Romanian Deadlift');
  });

  it('shows no bracket when the name itself contains what was typed', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    await user.paste('romanian');
    expect(listed()).toEqual(['Romanian Deadlift']);
  });

  it('draws the no-match message where the list goes, not as a line under the field', async () => {
    const user = userEvent.setup();
    render(<Harness options={PICKER_LIFT_NAMES} />);
    await user.click(screen.getByRole('combobox', { name: 'Lift' }));
    await user.paste('zzzz');
    // identity-obj-proxy maps a CSS module class to its own name.
    expect(screen.getByText('No catalog lift matches; the name you typed will be used.')).toHaveClass('comboMessage');
  });
});
