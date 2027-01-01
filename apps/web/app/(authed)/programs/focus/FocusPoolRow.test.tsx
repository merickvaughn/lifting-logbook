import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildMuscleTargetResolver, defaultPoolEntry, prescribe } from '@lifting-logbook/core';
import type { FocusBlock, FocusPoolEntry, FocusPrescriptionResponse } from '@lifting-logbook/types';
import { describePrescription } from '@lifting-logbook/view-models/focusWorkout';
import { WAVE_PLATE_NOTE, focusLiftOptions, newFocusBlock } from '@lifting-logbook/view-models';
import FocusPoolRow from './FocusPoolRow';

const block = newFocusBlock('Shoulders', '2026-10-01') as FocusBlock;

/** What the card gives every row: no lifts from outside the pool, and the catalog's muscles. */
const catalogMuscles = buildMuscleTargetResolver([]);
const ROW = { onAddLift: jest.fn(), liftChoices: [], resolveMuscles: catalogMuscles };

function renderRow(lift: string) {
  render(
    <FocusPoolRow
      block={block}
      entry={defaultPoolEntry(lift)}
      programLifts={[]}
      unit="lbs"
      waveIncrements={{ plate: 5, plateVaries: false }}
      onChange={jest.fn()}
      onChangeLift={jest.fn()}
      onRemove={jest.fn()}
      {...ROW}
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

// #2702: any lift can join a pool, and one that doesn't suit the block says so.
describe('FocusPoolRow off-area note', () => {
  it('says a lift doesn’t train the area', () => {
    renderRow('Bench Press');
    expect(screen.getByText('Bench Press doesn’t train Shoulders.')).toBeInTheDocument();
  });

  it.each(['Lateral Raise', 'Some Custom Lift'])('says nothing for %s', (lift) => {
    renderRow(lift);
    expect(screen.queryByText(/doesn’t train/)).not.toBeInTheDocument();
  });

  it('follows the lifter’s muscles, as the workout’s flag does', () => {
    const resolveMuscles = buildMuscleTargetResolver([{ lift: 'Bench Press', muscleGroups: ['Front Delts'] }]);
    render(
      <FocusPoolRow block={block} entry={defaultPoolEntry('Bench Press')} programLifts={[]} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} resolveMuscles={resolveMuscles} />,
    );
    expect(screen.queryByText(/doesn’t train/)).not.toBeInTheDocument();
  });
});

// #2725: a stand-in names the lifts it stands in for, and a new row says its values are a start.
describe('FocusPoolRow stand-in and new-row notes', () => {
  const standIn = { ...defaultPoolEntry('Arnold Press'), include: 'swap' as const };
  function renderIn(pool: FocusPoolEntry[], entry: FocusPoolEntry, overlap: FocusBlock['overlap'] = 'anyway', isNew = false) {
    render(
      <FocusPoolRow block={{ ...block, overlap, pool }} entry={entry} programLifts={['Squat']} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} isNew={isNew} />,
    );
  }

  it('names the lifts a stand-in stands in for: a sit-out’s substitute and an overlap swap', () => {
    const pool = [
      { ...defaultPoolEntry('Upright Row'), include: 'rule' as const, ruleLift: 'Squat', ruleInstead: 'Arnold Press' },
      { ...defaultPoolEntry('Face Pull'), swapTo: 'Arnold Press' },
      standIn,
    ];
    renderIn(pool, standIn, 'swap');
    expect(screen.getByText('Stands in for Upright Row and Face Pull.')).toBeInTheDocument();
    cleanup();
    // Without the overlap swap mode, Face Pull's swap does nothing, so only the sit-out counts.
    renderIn(pool, standIn);
    expect(screen.getByText('Stands in for Upright Row.')).toBeInTheDocument();
  });

  it('says a stand-in no lift uses yet stands in for nothing', () => {
    renderIn([defaultPoolEntry('Upright Row'), standIn], standIn);
    expect(screen.getByText(/^Stands in for no lift yet/)).toBeInTheDocument();
  });

  it('says nothing about standing in for a lift that follows the selection and stands in for none', () => {
    renderIn([defaultPoolEntry('Upright Row')], defaultPoolEntry('Upright Row'));
    expect(screen.queryByText(/stands in for/i)).not.toBeInTheDocument();
  });

  it('says a lift planned on its own also stands in, when one is its substitute', () => {
    const planned = defaultPoolEntry('Arnold Press');
    renderIn([{ ...defaultPoolEntry('Upright Row'), include: 'rule', ruleLift: 'Squat', ruleInstead: 'Arnold Press' }, planned], planned);
    expect(screen.getByText('Also stands in for Upright Row.')).toBeInTheDocument();
  });

  it('says a new row’s prescription is a starting point, and an existing row’s isn’t', () => {
    renderIn([defaultPoolEntry('Push Press')], defaultPoolEntry('Push Press'), 'anyway', true);
    expect(screen.getByText(/^These are starting values/)).toBeInTheDocument();
    cleanup();
    renderIn([defaultPoolEntry('Push Press')], defaultPoolEntry('Push Press'));
    expect(screen.queryByText(/starting values/)).not.toBeInTheDocument();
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

  function renderRule(entry: FocusPoolEntry, onChange = jest.fn(), onChangeLift = jest.fn()) {
    render(<FocusPoolRow block={pooled} entry={entry} programLifts={['Squat']} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={onChange} onChangeLift={onChangeLift} onRemove={jest.fn()} {...ROW} />);
    return onChange;
  }

  // #2702: a substitute can be any lift; one from outside the pool joins it, only in its place.
  describe('a substitute from outside the pool', () => {
    function renderAdding(entry: FocusPoolEntry, poolFull = false) {
      const onChange = jest.fn();
      const onAddLift = jest.fn();
      render(
        <FocusPoolRow
          block={{ ...pooled, overlap: 'swap' }}
          entry={entry}
          programLifts={['Squat']}
          unit="lbs"
          waveIncrements={{ plate: 5, plateVaries: false }}
          onChange={onChange}
          onChangeLift={jest.fn()}
          onAddLift={onAddLift}
          // The card passes the list it builds once, and none when the pool is full.
          liftChoices={
            poolFull ? [] : focusLiftOptions(pooled.area, { exclude: pooled.pool.map((other) => other.lift), customLifts: [{ name: 'Band Pull-Apart' }] })
          }
          resolveMuscles={catalogMuscles}
          onRemove={jest.fn()}
        />,
      );
      return { onChange, onAddLift };
    }
    const instead = () => screen.getByRole('combobox', { name: /^Instead, do/ });

    it('lists a kept substitute from outside the pool once, where the choices already offer it', () => {
      renderAdding({ ...ruleEntry, ruleInstead: 'Cable Lateral Raise' });
      const options = within(instead()).getAllByRole('option').map((o) => o.textContent);
      expect(options.filter((o) => o?.startsWith('Cable Lateral Raise'))).toHaveLength(1);
      expect(instead()).toHaveValue('Cable Lateral Raise');
    });

    it('lists the pool’s lifts first, then every other lift under a heading saying it joins the pool', () => {
      renderAdding(ruleEntry);
      const options = within(instead()).getAllByRole('option').map((o) => o.textContent);
      expect(options.slice(0, 3)).toEqual(['Nothing: skip it', 'Face Pull', 'Arnold Press']);
      const groups = instead().querySelectorAll('optgroup');
      expect([...groups].map((group) => group.label)).toEqual(['In the pool', 'Adds it to the pool, only in this place']);
      const joining = [...(groups[1]?.querySelectorAll('option') ?? [])].map((o) => o.textContent);
      expect(joining).toContain('Lateral Raise · Shoulders');
      expect(joining).toContain('Bench Press');
      expect(joining.at(-1)).toBe('Band Pull-Apart · your lift');
    });

    it('adds the chosen lift to the pool as Only in its place, and sets it as the substitute', async () => {
      const { onChange, onAddLift } = renderAdding(ruleEntry);
      await userEvent.selectOptions(instead(), 'Lateral Raise');
      expect(onAddLift).toHaveBeenCalledWith(
        { ...ruleEntry, ruleInstead: 'Lateral Raise' },
        'Lateral Raise',
      );
      expect(onChange).not.toHaveBeenCalled();
    });

    it('does the same for On overlap, swap to, and keeps a pool lift a plain change', async () => {
      const { onChange, onAddLift } = renderAdding(defaultPoolEntry('Upright Row'));
      const swap = screen.getByRole('combobox', { name: 'On overlap, swap Upright Row to' });
      await userEvent.selectOptions(swap, 'Bench Press');
      expect(onAddLift).toHaveBeenCalledWith(
        { ...defaultPoolEntry('Upright Row'), swapTo: 'Bench Press' },
        'Bench Press',
      );
      await userEvent.selectOptions(swap, 'Face Pull');
      expect(onChange).toHaveBeenCalledWith({ ...defaultPoolEntry('Upright Row'), swapTo: 'Face Pull' });
    });

    it('offers only the pool’s lifts once the pool is full', () => {
      renderAdding(ruleEntry, true);
      expect(within(instead()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Nothing: skip it', 'Face Pull', 'Arnold Press']);
    });
  });

  // #2563: program rows store a catalog lift under its id; the list names it and saves the id.
  describe('a program lift stored under its catalog id', () => {
    const stored = { ...defaultPoolEntry('Upright Row'), include: 'rule' as const, ruleLift: '' };
    const renderStored = (entry: FocusPoolEntry, onChange = jest.fn(), onChangeLift = jest.fn()) => {
      render(
        <FocusPoolRow block={pooled} entry={entry} programLifts={['bench-press', 'Zercher Squat']} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={onChange} onChangeLift={onChangeLift} onRemove={jest.fn()} {...ROW} />,
      );
      return onChange;
    };
    const skipList = () => screen.getByRole('combobox', { name: /^Sit out on days with/ });

    it('shows the catalog name and saves the stored id', async () => {
      const onChange = renderStored(stored);
      expect(within(skipList()).getAllByRole('option').map((o) => o.textContent)).toEqual([
        'No lift: never sits out',
        'Bench Press',
        'Zercher Squat',
      ]);
      await userEvent.selectOptions(skipList(), 'Bench Press');
      expect(onChange).toHaveBeenCalledWith({ ...stored, include: 'rule', ruleLift: 'bench-press' });
    });

    it('shows a rule saved before the change as selected, by name', () => {
      renderStored({ ...stored, ruleLift: 'bench-press' });
      expect(skipList()).toHaveValue('bench-press');
      expect(within(skipList()).getByRole('option', { selected: true })).toHaveTextContent('Bench Press');
      expect(screen.getByRole('combobox', { name: 'Instead, do (in place of Upright Row when Bench Press is planned)' })).toBeInTheDocument();
    });
  });

  it('is shown only for a rule lift', () => {
    renderRule(defaultPoolEntry('Upright Row'));
    expect(screen.queryByRole('combobox', { name: /^Instead, do/ })).not.toBeInTheDocument();
  });

  it('offers skipping and the other pool lifts, and saves the one chosen', async () => {
    const onChange = renderRule(ruleEntry);
    // The name starts with the visible label, "Instead, do" (WCAG 2.5.3 Label in Name).
    const picker = screen.getByRole('combobox', { name: 'Instead, do (in place of Upright Row when Squat is planned)' });
    expect(screen.getByRole('combobox', { name: /^Sit out on days with \(Upright Row sits out/ })).toHaveValue('Squat');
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
    const only = screen.getByRole('checkbox', { name: 'Do Face Pull only in Upright Row’s place' });
    expect(only).not.toBeChecked();
    expect(only).toHaveAccessibleDescription(
      'Unticked, Face Pull is also planned on its own, and on a day it already is, Upright Row is skipped instead.',
    );
  });

  it('gives no hint for a substitute that only stands in', () => {
    renderRule({ ...ruleEntry, ruleInstead: 'Arnold Press' });
    const only = screen.getByRole('checkbox', { name: 'Do Arnold Press only in Upright Row’s place' });
    expect(only).toBeChecked();
    expect(only).not.toHaveAccessibleDescription();
    expect(screen.queryByText(/is already in the focus work/)).not.toBeInTheDocument();
  });

  // #2606: the substitute's own Include is set from the rule lift's row, in one step.
  it('makes the substitute stand in only, or be planned on its own again, from the rule lift’s row', async () => {
    const onChangeLift = jest.fn();
    renderRule({ ...ruleEntry, ruleInstead: 'Face Pull' }, jest.fn(), onChangeLift);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Do Face Pull only in Upright Row’s place' }));
    expect(onChangeLift).toHaveBeenCalledWith({ ...defaultPoolEntry('Face Pull'), include: 'swap' });
    cleanup();
    const onChangeBack = jest.fn();
    renderRule({ ...ruleEntry, ruleInstead: 'Arnold Press' }, jest.fn(), onChangeBack);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Do Arnold Press only in Upright Row’s place' }));
    expect(onChangeBack).toHaveBeenCalledWith({ ...defaultPoolEntry('Arnold Press'), include: 'auto' });
  });

  it('says an Off substitute does nothing until it is ticked to stand in', () => {
    const offPool = { ...pooled, pool: [defaultPoolEntry('Upright Row'), { ...defaultPoolEntry('Face Pull'), include: 'off' as const }] };
    render(<FocusPoolRow block={offPool} entry={{ ...ruleEntry, ruleInstead: 'Face Pull' }} programLifts={['Squat']} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} />);
    expect(screen.getByRole('checkbox', { name: 'Do Face Pull only in Upright Row’s place' })).toHaveAccessibleDescription(
      'Face Pull is Off, so Upright Row is skipped instead. Tick to have Face Pull stand in.',
    );
  });

  it('offers no checkbox for a substitute no longer in the pool', () => {
    renderRule({ ...ruleEntry, ruleInstead: 'Gone Raise' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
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

// #2606: the rule has its own picker, beside Include, rather than an Include choice.
describe('FocusPoolRow sit out on days with', () => {
  function renderEntry(entry: FocusPoolEntry, onChange = jest.fn()) {
    render(<FocusPoolRow block={block} entry={entry} programLifts={['Squat', 'Bench Press']} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={onChange} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} />);
    return onChange;
  }
  const sitOut = () => screen.getByRole('combobox', { name: 'Sit out on days with (Lateral Raise sits out on days this lift is planned)' });
  const include = () => screen.getByRole('combobox', { name: 'Include Lateral Raise' });
  const entry = defaultPoolEntry('Lateral Raise');
  const rule = { ...entry, include: 'rule' as const, ruleLift: 'Bench Press', ruleInstead: 'Face Pull' };

  it('is shown beside Include for a lift that follows the selection, and turns the rule on', async () => {
    const onChange = renderEntry(entry);
    expect(sitOut()).toHaveValue('');
    expect(screen.queryByRole('combobox', { name: /^Instead, do/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(sitOut(), 'Bench Press');
    expect(onChange).toHaveBeenCalledWith({ ...entry, include: 'rule', ruleLift: 'Bench Press' });
  });

  it('turns the rule off, and the lift done instead with it', async () => {
    const onChange = renderEntry(rule);
    expect(sitOut()).toHaveValue('Bench Press');
    await userEvent.selectOptions(sitOut(), 'No lift: never sits out');
    expect(onChange).toHaveBeenCalledWith({ ...entry, include: 'auto', ruleLift: '' });
    expect(onChange.mock.calls[0]?.[0]).not.toHaveProperty('ruleInstead');
  });

  it('no longer offers the rule as an Include choice, and shows a rule lift as following the selection', () => {
    renderEntry(rule);
    expect(include()).toHaveValue('auto');
    expect(within(include()).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Follows selection',
      'Always',
      'Only to stand in for another lift',
      'Off',
    ]);
  });

  it.each(['always', 'swap', 'off'] as const)('is not offered to a lift whose Include is %s, which plans no rule', (value) => {
    renderEntry({ ...entry, include: value, ruleLift: 'Bench Press' });
    expect(screen.queryByRole('combobox', { name: /^Sit out on days with/ })).not.toBeInTheDocument();
  });

  it('keeps a lift the program no longer plans selectable, so the lifter can see it', () => {
    renderEntry({ ...rule, ruleLift: 'Gone Press' });
    expect(sitOut()).toHaveValue('Gone Press');
  });

  it('shows a rule with no lift chosen as off, with nothing to do instead', () => {
    renderEntry({ ...rule, ruleLift: '' });
    expect(sitOut()).toHaveValue('');
    expect(screen.queryByRole('combobox', { name: /^Instead, do/ })).not.toBeInTheDocument();
  });
});

// #2540: a pool lift can run a catalog program's progression style.
describe('FocusPoolRow style', () => {
  function renderStyle(entry: FocusPoolEntry, onChange = jest.fn(), onChangeLift = jest.fn()) {
    render(<FocusPoolRow block={block} entry={entry} programLifts={[]} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={onChange} onChangeLift={onChangeLift} onRemove={jest.fn()} {...ROW} />);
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

  // #2582: both usability testers of the wave couldn't see what it would have them lift.
  it("lists a wave lift's weeks from its training max, and what the max rises by", () => {
    renderStyle({ ...defaultPoolEntry('Lateral Raise'), style: 'wave_531', trainingMax: 200, sets: 3, repsLow: 5, repsHigh: 5 });
    const list = screen.getByRole('list', { name: 'The wave’s weeks' });
    const weeks = within(list).getAllByRole('listitem').map((item) => item.textContent);
    expect(weeks).toEqual([
      'Week 1: 5 reps @ 130 lbs, 5 reps @ 150 lbs, 5 reps @ 170 lbs, last set all-out',
      'Week 2: 3 reps @ 140 lbs, 3 reps @ 160 lbs, 3 reps @ 180 lbs, last set all-out',
      'Week 3: 5 reps @ 150 lbs, 3 reps @ 170 lbs, 1 rep @ 190 lbs, last set all-out',
      'Week 4, deload: 5 reps @ 80 lbs, 5 reps @ 100 lbs, 5 reps @ 120 lbs',
    ]);
    expect(picker()).toHaveAccessibleDescription(
      expect.stringContaining('Once week 3 is logged, the max rises by 5 lbs, to 205 lbs, for the next wave.'),
    );
    expect(picker()).toHaveAccessibleDescription(expect.stringContaining('Week 1: 5 reps @ 130 lbs'));
  });

  it("says the weights can differ when the program's rows round to different increments", () => {
    const entry = { ...defaultPoolEntry('Lateral Raise'), style: 'wave_531' as const, trainingMax: 200, sets: 3, repsLow: 5, repsHigh: 5 };
    const { rerender } = render(
      <FocusPoolRow block={block} entry={entry} programLifts={[]} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} />,
    );
    expect(screen.queryByText(WAVE_PLATE_NOTE)).not.toBeInTheDocument();
    rerender(
      <FocusPoolRow block={block} entry={entry} programLifts={[]} unit="lbs" waveIncrements={{ plate: 5, plateVaries: true }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} />,
    );
    expect(screen.getByText(WAVE_PLATE_NOTE)).toBeVisible();
  });

  // #2595: the raise was the user's default increment; it is now the lift's own, with Wendler's as
  // the default.
  describe('a wave lift’s raise per wave', () => {
    const wave = (lift: string, extra: Partial<FocusPoolEntry> = {}) =>
      ({ ...defaultPoolEntry(lift), style: 'wave_531' as const, trainingMax: 100, sets: 3, repsLow: 5, repsHigh: 5, ...extra });

    it('defaults to 5 for an upper-body lift and 10 for a lower-body one', () => {
      renderStyle(wave('Lateral Raise'));
      expect(screen.getByLabelText('Raise per wave (Lateral Raise)')).toHaveTextContent('5 lbs');
      cleanup();
      render(<FocusPoolRow block={block} entry={wave('Squat')} programLifts={[]} unit="lbs" waveIncrements={{ plate: 5, plateVaries: false }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} />);
      expect(screen.getByLabelText('Raise per wave (Squat)')).toHaveTextContent('10 lbs');
      expect(screen.getByText(/the max rises by 10 lbs, to 110 lbs/)).toBeInTheDocument();
    });

    it('saves the amount the lifter steps it to', async () => {
      const onChange = renderStyle(wave('Lateral Raise'));
      await userEvent.click(screen.getByRole('button', { name: 'Increase Raise per wave (Lateral Raise)' }));
      expect(onChange).toHaveBeenCalledWith(wave('Lateral Raise', { waveRaise: 7.5 }));
    });

    it('shows the raise and the training max in the lifter’s unit, as the line under them does', () => {
      render(<FocusPoolRow block={block} entry={wave('Squat')} programLifts={[]} unit="kg" waveIncrements={{ plate: 5, plateVaries: false }} onChange={jest.fn()} onChangeLift={jest.fn()} onRemove={jest.fn()} {...ROW} />);
      expect(screen.getByLabelText('Raise per wave (Squat)')).toHaveTextContent('4.54 kg');
      expect(screen.getByLabelText('Training max (Squat)')).toHaveTextContent('45.36 kg');
      expect(screen.getByText(/the max rises by 4\.54 kg/)).toBeInTheDocument();
    });

    it('is offered only for the wave', () => {
      renderStyle({ ...wave('Lateral Raise'), style: 'reverse_pyramid' });
      expect(screen.queryByRole('button', { name: /Raise per wave/ })).not.toBeInTheDocument();
    });

    it('names the same raise, and the max it gives, as the workout’s hint', () => {
      const entry = wave('Lateral Raise', { waveRaise: 7.5, waveStart: '2026-10-05' });
      renderStyle(entry);
      const byAndTo = /by ([\d.]+ lbs), to ([\d.]+ lbs)/;
      const setup = screen.getByText(/Once week 3 is logged/).textContent?.match(byAndTo)?.slice(1);
      const rx = prescribe(block, entry, 3, 5, '2026-10-07') as FocusPrescriptionResponse;
      const workout = describePrescription(rx, 'lbs').hint.match(byAndTo)?.slice(1);
      expect(setup).toEqual(['7.5 lbs', '107.5 lbs']);
      expect(workout).toEqual(setup);
    });
  });

  it('explains every style before one is chosen, behind "What the styles do"', async () => {
    renderStyle(defaultPoolEntry('Lateral Raise'));
    const help = screen.getByText('What the styles do');
    expect(help.closest('details')).not.toHaveAttribute('open');
    await userEvent.click(help);
    expect(help.closest('details')).toHaveAttribute('open');
    expect(screen.getByText('10 sets of 10, every set at 67% of the training max.')).toBeVisible();
    expect(screen.getByText('5/3/1 wave (Wendler)', { selector: 'dt' })).toBeVisible();
    // #2582's usability test: the block's own progression, and the words the styles use.
    expect(screen.getByText('Block’s progression: Double progression', { selector: 'dt' })).toBeVisible();
    expect(
      screen.getByText(
        'The sets, rep range and weight set for this lift; the weight goes up by your increment once every set reaches the top of the range.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'training max' })).toHaveAttribute('href', '/glossary#training-max');
    expect(screen.getByRole('link', { name: 'deload' })).toHaveAttribute('href', '/glossary#deload');
    expect(screen.getByRole('link', { name: 'all-out sets' })).toHaveAttribute('href', '/glossary#amrap');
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
