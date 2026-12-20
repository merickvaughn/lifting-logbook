import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CatalogTagPicker from './CatalogTagPicker';

function Harness({ initial = [], options }: { initial?: string[]; options?: readonly string[] }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="picker">Tags</label>
      <CatalogTagPicker id="picker" value={value} onChange={setValue} options={options} />
    </>
  );
}

describe('CatalogTagPicker', () => {
  it('searches the lift catalog by default', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByLabelText('Tags')).toHaveAttribute('placeholder', 'Search lifts…');
    await user.type(screen.getByLabelText('Tags'), 'back squ');
    expect(screen.getByRole('option', { name: 'Back Squat' })).toBeInTheDocument();
  });

  // #1017: the lift editor's muscle pickers pass the muscle vocabulary.
  it('searches only the options it is given', async () => {
    const user = userEvent.setup();
    render(<Harness options={['Quads', 'Glutes']} />);
    await user.type(screen.getByLabelText('Tags'), 'u');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Quads', 'Glutes']);

    await user.click(screen.getByRole('option', { name: 'Glutes' }));
    expect(screen.getByRole('button', { name: 'Remove Glutes' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Tags'), 'u');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Quads']);
  });

  it('still shows and removes a value outside its options', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['posterior chain']} options={['Quads']} />);
    await user.click(screen.getByRole('button', { name: 'Remove posterior chain' }));
    expect(screen.queryByRole('button', { name: 'Remove posterior chain' })).not.toBeInTheDocument();
  });

  // #2506: a search that found nothing showed nothing, so a lifter looking for Leg Press gave up.
  it('says when nothing matches, in a line a screen reader reads out', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText('Tags'), 'Leg Press');
    // Not while the lifter is still typing, so a screen reader reads it once, not once per key.
    expect(screen.queryByText(/No lift in the catalog matches/)).not.toBeInTheDocument();
    const line = await screen.findByText('No lift in the catalog matches “Leg Press”.');
    expect(line).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('Tags'));
    expect(line).toBeEmptyDOMElement();
  });

  it('says when everything that matches is already added', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Quads']} options={['Quads', 'Glutes']} />);
    await user.type(screen.getByLabelText('Tags'), 'qua');
    expect(await screen.findByText('Everything matching “qua” is already added.')).toBeInTheDocument();
  });

  // #2506: the down arrow used to add the first match at once, so only the first could be chosen.
  it('walks the matches with the arrow keys and adds the marked one with Enter', async () => {
    const user = userEvent.setup();
    render(<Harness options={['Quads', 'Glutes', 'Hamstrings']} />);
    const search = screen.getByRole('combobox', { name: 'Tags' });
    await user.type(search, 'u');
    expect(search).not.toHaveAttribute('aria-activedescendant');

    await user.keyboard('{ArrowDown}{ArrowDown}');
    const glutes = screen.getByRole('option', { name: 'Glutes' });
    expect(search).toHaveAttribute('aria-activedescendant', glutes.id);
    expect(glutes).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: 'Quads' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Remove Glutes' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Quads' })).not.toBeInTheDocument();
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
  });

  it('wraps from the first match to the last with the up arrow', async () => {
    const user = userEvent.setup();
    render(<Harness options={['Quads', 'Glutes', 'Hamstrings']} />);
    await user.type(screen.getByLabelText('Tags'), 'u');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(screen.getByRole('button', { name: 'Remove Glutes' })).toBeInTheDocument();
  });

  it('adds nothing on Enter before an option is marked', async () => {
    const user = userEvent.setup();
    render(<Harness options={['Quads']} />);
    await user.type(screen.getByLabelText('Tags'), 'qua{Enter}');
    expect(screen.queryByRole('button', { name: 'Remove Quads' })).not.toBeInTheDocument();
  });

  // #2506: aliases match, as in the workout's lift picker (#2137), and the option says which.
  it('finds a lift by another spelling and adds it by its name', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText('Tags'), 'RDL');
    await user.click(screen.getByRole('option', { name: 'Romanian Deadlift (RDL)' }));
    expect(screen.getByRole('button', { name: 'Remove Romanian Deadlift' })).toBeInTheDocument();
  });
});
