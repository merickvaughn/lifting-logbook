import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultPoolEntry } from '@lifting-logbook/core';
import type { FocusBlock, FocusPoolEntry } from '@lifting-logbook/types';
import { newFocusBlock } from '@lifting-logbook/view-models';
import FocusPoolRow from './FocusPoolRow';

const block = newFocusBlock('Shoulders', '2026-10-01') as FocusBlock;

function renderRow(lift: string) {
  render(
    <FocusPoolRow
      block={block}
      entry={defaultPoolEntry(lift)}
      programLifts={[]}
      unit="lbs"
      onChange={jest.fn()}
      onRemove={jest.fn()}
    />,
  );
}

// #1135: a pool can hold a lift under any spelling, and its muscles are the catalog's.
describe('FocusPoolRow muscle tags', () => {
  it.each(['Lateral Raise', 'lateral-raise', 'Lateral Raises'])('shows the catalog muscles for %s', (lift) => {
    renderRow(lift);
    expect(screen.getByText('Side Delts')).toBeInTheDocument();
  });

  it('shows none for a lift the catalog does not know', () => {
    renderRow('Some Custom Lift');
    expect(screen.queryByText('Side Delts')).not.toBeInTheDocument();
  });
});

// #2539: a rule lift can do another pool lift on the days it would be skipped.
describe('FocusPoolRow rule substitute', () => {
  const pooled = {
    ...block,
    pool: [
      defaultPoolEntry('Upright Row'),
      defaultPoolEntry('Face Pull'),
      { ...defaultPoolEntry('Arnold Press'), include: 'swap' as const },
    ],
  };
  const ruleEntry = { ...defaultPoolEntry('Upright Row'), include: 'rule' as const, ruleLift: 'Squat' };

  function renderRule(entry: FocusPoolEntry, onChange = jest.fn()) {
    render(<FocusPoolRow block={pooled} entry={entry} programLifts={['Squat']} unit="lbs" onChange={onChange} onRemove={jest.fn()} />);
    return onChange;
  }

  it('is shown only for a rule lift', () => {
    renderRule(defaultPoolEntry('Upright Row'));
    expect(screen.queryByRole('combobox', { name: /^Instead, do/ })).not.toBeInTheDocument();
  });

  it('offers skipping and the other pool lifts, and saves the one chosen', async () => {
    const onChange = renderRule(ruleEntry);
    // The name starts with the visible label, "Instead, do" (WCAG 2.5.3 Label in Name).
    const picker = screen.getByRole('combobox', { name: 'Instead, do (in place of Upright Row when Squat is planned)' });
    expect(screen.getByRole('combobox', { name: /^Skip when planned \(Upright Row sits out/ })).toHaveValue('Squat');
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Nothing: skip it',
      'Face Pull',
      'Arnold Press',
    ]);
    await userEvent.selectOptions(picker, 'Face Pull');
    expect(onChange).toHaveBeenCalledWith({ ...ruleEntry, ruleInstead: 'Face Pull' });
  });

  // Face Pull can be planned on its own, so on a day it already is, the rule falls back to
  // skipping; Arnold Press stands in only, so it is always done and needs no hint.
  it('explains the fallback for a substitute the block can also plan on its own', () => {
    renderRule({ ...ruleEntry, ruleInstead: 'Face Pull' });
    expect(screen.getByRole('combobox', { name: /^Instead, do/ })).toHaveAccessibleDescription(
      'On a day Face Pull is already in the focus work, Upright Row is skipped instead. ' +
        'To do Face Pull only in its place, set Face Pull’s Include to “Only to stand in for another lift”.',
    );
  });

  it('gives no hint for a substitute that only stands in', () => {
    renderRule({ ...ruleEntry, ruleInstead: 'Arnold Press' });
    expect(screen.getByRole('combobox', { name: /^Instead, do/ })).not.toHaveAccessibleDescription();
    expect(screen.queryByText(/is already in the focus work/)).not.toBeInTheDocument();
  });

  it('shows a substitute no longer in the pool, so the lifter can change it', async () => {
    const onChange = renderRule({ ...ruleEntry, ruleInstead: 'Gone Raise' });
    const picker = screen.getByRole('combobox', { name: /^Instead, do/ });
    expect(picker).toHaveValue('Gone Raise');
    await userEvent.selectOptions(picker, 'Nothing: skip it');
    expect(onChange).toHaveBeenCalledWith(ruleEntry);
  });

  it('removes the key when skipping is chosen, rather than saving an empty one', async () => {
    const onChange = renderRule({ ...ruleEntry, ruleInstead: 'Face Pull' });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Instead, do (in place of Upright Row when Squat is planned)' }),
      'Nothing: skip it',
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).not.toHaveProperty('ruleInstead');
  });
});
