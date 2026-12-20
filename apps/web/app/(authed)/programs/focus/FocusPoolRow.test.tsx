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

// #2540: a pool lift can run a catalog program's progression style.
describe('FocusPoolRow style', () => {
  function renderStyle(entry: FocusPoolEntry, onChange = jest.fn()) {
    render(<FocusPoolRow block={block} entry={entry} programLifts={[]} unit="lbs" onChange={onChange} onRemove={jest.fn()} />);
    return onChange;
  }
  const picker = () => screen.getByRole('combobox', { name: 'Style (Lateral Raise)' });

  it("lists the block's own progression first, then only the styles core can plan", () => {
    renderStyle(defaultPoolEntry('Lateral Raise'));
    expect(within(picker()).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Block’s progression: Double progression',
      'Reverse pyramid (RPT, Leangains)',
      '10×10 (German Volume Training)',
      '5/3/1 wave (Wendler)',
    ]);
    expect(picker()).toHaveValue('');
  });

  // #2570: the wave stores three sets of five; the API sets its start when it saves.
  it('offers the 5/3/1 wave, with three sets of five', async () => {
    const onChange = renderStyle(defaultPoolEntry('Lateral Raise'));
    await userEvent.selectOptions(picker(), '5/3/1 wave (Wendler)');
    expect(onChange).toHaveBeenCalledWith({
      ...defaultPoolEntry('Lateral Raise'),
      style: 'wave_531',
      sets: 3,
      repsLow: 5,
      repsHigh: 5,
    });
  });

  it("sets the style's sets and reps when one is chosen", async () => {
    const onChange = renderStyle(defaultPoolEntry('Lateral Raise'));
    await userEvent.selectOptions(picker(), 'Reverse pyramid (RPT, Leangains)');
    expect(onChange).toHaveBeenCalledWith({
      ...defaultPoolEntry('Lateral Raise'),
      style: 'reverse_pyramid',
      sets: 3,
      repsLow: 6,
      repsHigh: 6,
    });
  });

  it('shows the training max and what the style plans, in place of the sets, reps and weight', () => {
    renderStyle({ ...defaultPoolEntry('Lateral Raise'), style: 'ten_by_ten', trainingMax: 150 });
    expect(picker()).toHaveAccessibleDescription('10 sets of 10, every set at 67% of the training max.');
    expect(screen.getByRole('button', { name: 'Increase Training max (Lateral Raise)' })).toBeInTheDocument();
    for (const name of [/^Increase Sets/, /^Increase Most reps/, /^Increase Reps/, /^Increase Weight/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('leaves the key out when the block’s progression is chosen again', async () => {
    const onChange = renderStyle({ ...defaultPoolEntry('Lateral Raise'), style: 'reverse_pyramid' });
    await userEvent.selectOptions(picker(), 'Block’s progression: Double progression');
    expect(onChange.mock.calls[0]?.[0]).not.toHaveProperty('style');
  });

  // The usability test (#2540): leaving a style kept its 3 × 6, which no other lift in the block had.
  it('puts back the sets and rep range a lift added to the block starts with', async () => {
    const styled = { ...defaultPoolEntry('Lateral Raise'), style: 'reverse_pyramid' as const, sets: 3, repsLow: 6, repsHigh: 6 };
    const onChange = renderStyle(styled);
    await userEvent.selectOptions(picker(), 'Block’s progression: Double progression');
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({ sets: 3, repsLow: 10, repsHigh: 12 });
  });
});
