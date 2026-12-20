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
  const pooled = { ...block, pool: [defaultPoolEntry('Upright Row'), defaultPoolEntry('Face Pull')] };
  const ruleEntry = { ...defaultPoolEntry('Upright Row'), include: 'rule' as const, ruleLift: 'Squat' };

  function renderRule(entry: FocusPoolEntry, onChange = jest.fn()) {
    render(<FocusPoolRow block={pooled} entry={entry} programLifts={['Squat']} unit="lbs" onChange={onChange} onRemove={jest.fn()} />);
    return onChange;
  }

  it('is shown only for a rule lift', () => {
    renderRule(defaultPoolEntry('Upright Row'));
    expect(screen.queryByRole('combobox', { name: /is planned, Upright Row/ })).not.toBeInTheDocument();
  });

  it('offers Skip and the other pool lifts, and saves the one chosen', async () => {
    const onChange = renderRule(ruleEntry);
    const picker = screen.getByRole('combobox', { name: 'When Squat is planned, Upright Row' });
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Skip', 'Face Pull']);
    await userEvent.selectOptions(picker, 'Face Pull');
    expect(onChange).toHaveBeenCalledWith({ ...ruleEntry, ruleInstead: 'Face Pull' });
  });

  it('removes the key when Skip is chosen, rather than saving an empty one', async () => {
    const onChange = renderRule({ ...ruleEntry, ruleInstead: 'Face Pull' });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'When Squat is planned, Upright Row' }), 'Skip');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).not.toHaveProperty('ruleInstead');
  });
});
