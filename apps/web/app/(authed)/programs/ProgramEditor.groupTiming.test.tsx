import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { createCustomProgram, updateCustomProgram } from './actions';

// Stubbed as in ProgramEditor.group.test.tsx, so Save resolves without a network call.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn().mockResolvedValue({ id: 'saved-id' }),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const GROUP = (lift: string, slot: number) => `${lift} #${slot} Day 1 group`;
const TIMING = 'Day 1 group A timing';

type User = ReturnType<typeof userEvent.setup>;

/** A new program whose Day 1 has Bench Press and Barbell Row in group A, and Back Squat in none. */
async function renderGroupA(user: User) {
  render(<ProgramEditor mode="new" activeProgram={null} defaultWeightIncrement={null} onSaved={() => {}} onCancel={() => {}} />);
  // Pasted, not typed: each keystroke re-renders the whole editor, and on a loaded runner the
  // typing alone pushed a test past Jest's 5 s limit (#3252; CLAUDE.md, long strings in web tests).
  await user.click(screen.getByLabelText('Program Name'));
  await user.paste('Test');
  for (const lift of ['Bench Press', 'Barbell Row', 'Back Squat']) {
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), lift);
  }
  await user.selectOptions(screen.getByLabelText(GROUP('Bench Press', 1)), 'A');
  await user.selectOptions(screen.getByLabelText(GROUP('Barbell Row', 2)), 'A');
}

/** The saved rows' timings, keyed `<week> <lift>`. */
async function savedTimings(user: User) {
  await user.click(screen.getByRole('button', { name: /^Save$/ }));
  await waitFor(() => expect(createCustomProgram).toHaveBeenCalledTimes(1));
  const specs = jest.mocked(createCustomProgram).mock.calls[0]?.[0].specs ?? [];
  return Object.fromEntries(specs.map((s) => [`${s.week} ${s.lift}`, s.groupTiming]));
}

const everyRow = (member: unknown, other: unknown = null) =>
  Object.fromEntries(
    [1, 2, 3].flatMap((week) => [
      [`${week} Bench Press`, member],
      [`${week} Barbell Row`, member],
      [`${week} Back Squat`, other],
    ]),
  );

async function replace(user: User, label: string, text: string) {
  const field = screen.getByLabelText(label);
  await user.clear(field);
  if (text !== '') await user.paste(text);
}

// #2067: one Timing select per group of a day, written to every slot of the group on every week.
describe('ProgramEditor — group timing', () => {
  beforeEach(() => jest.mocked(createCustomProgram).mockClear());

  it('shows one Timing select per group, starting at None, and none for a day with no group', async () => {
    const user = userEvent.setup();
    render(<ProgramEditor mode="new" activeProgram={null} defaultWeightIncrement={null} onSaved={() => {}} onCancel={() => {}} />);
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Barbell Row');
    expect(screen.queryByLabelText(TIMING)).not.toBeInTheDocument();
    // A day with lifts and no group says how to time one (#2150).
    const howTo = /^To time lifts, give them a group letter\./;
    expect(screen.getByText(howTo)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(GROUP('Bench Press', 1)), 'A');
    expect(screen.queryByText(howTo)).not.toBeInTheDocument();
    // One slot is a group only with a work/rest timing (#2150), the one it is offered.
    const options = () => within(screen.getByLabelText(TIMING)).getAllByRole('option').map((o) => o.textContent);
    expect(options()).toEqual(['None', 'Work/rest']);
    await user.selectOptions(screen.getByLabelText(GROUP('Barbell Row', 2)), 'A');

    expect(screen.getByLabelText(TIMING)).toHaveValue('');
    expect(options()).toEqual(['None', 'Time cap', 'Every interval', 'Work/rest']);
  });

  // #2150: work/rest, Tabata-style, on a group and on one lift on its own.
  it('saves a work/rest timing with its work, rest and rounds, starting at a Tabata', async () => {
    const user = userEvent.setup();
    await renderGroupA(user);
    await user.selectOptions(screen.getByLabelText(TIMING), 'workrest');
    expect(screen.getByLabelText('Day 1 group A work seconds')).toHaveValue(20);
    expect(screen.getByLabelText('Day 1 group A rest seconds')).toHaveValue(10);
    expect(screen.getByLabelText('Day 1 group A rounds')).toHaveValue(8);
    await replace(user, 'Day 1 group A work seconds', '30');
    await replace(user, 'Day 1 group A rest seconds', '15');

    expect(await savedTimings(user)).toEqual(everyRow({ kind: 'workrest', workSeconds: 30, restSeconds: 15, rounds: 8 }));
  });

  it('saves one lift on its own with a work/rest timing, and refuses it with none', async () => {
    const user = userEvent.setup();
    render(<ProgramEditor mode="new" activeProgram={null} defaultWeightIncrement={null} onSaved={() => {}} onCancel={() => {}} />);
    await user.click(screen.getByLabelText('Program Name'));
    await user.paste('Test');
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
    await user.selectOptions(screen.getByLabelText(GROUP('Bench Press', 1)), 'A');

    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(await screen.findByText(/group A has only one lift\..*One lift on its own can be timed work\/rest\./)).toBeInTheDocument();
    expect(createCustomProgram).not.toHaveBeenCalled();
    // The select says why it offers a lone lift only work/rest.
    expect(screen.getByLabelText(TIMING)).toHaveAccessibleDescription(
      'One lift on its own can only be timed work/rest. A time cap or an interval needs a second lift in group A.',
    );

    await user.selectOptions(screen.getByLabelText(TIMING), 'workrest');
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(createCustomProgram).toHaveBeenCalledTimes(1));
    const specs = jest.mocked(createCustomProgram).mock.calls[0]?.[0].specs ?? [];
    expect(specs.map((s) => [s.group, s.groupTiming])).toEqual(
      Array(3).fill(['A', { kind: 'workrest', workSeconds: 20, restSeconds: 10, rounds: 8 }]),
    );
  });

  it('refuses a blank work/rest number before saving', async () => {
    const user = userEvent.setup();
    await renderGroupA(user);
    await user.selectOptions(screen.getByLabelText(TIMING), 'workrest');
    await replace(user, 'Day 1 group A rest seconds', '');
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(
      await screen.findByText('Day 1, group A: Give the work seconds, the rest seconds and the rounds.'),
    ).toBeInTheDocument();
    expect(createCustomProgram).not.toHaveBeenCalled();
  });

  it('saves a time cap on every week of each slot in the group, and none on the others', async () => {
    const user = userEvent.setup();
    await renderGroupA(user);
    await user.selectOptions(screen.getByLabelText(TIMING), 'cap');
    expect(screen.getByLabelText('Day 1 group A cap minutes')).toHaveValue(15);
    await replace(user, 'Day 1 group A cap minutes', '20');

    expect(await savedTimings(user)).toEqual(everyRow({ kind: 'cap', seconds: 1200 }));
  });

  it('saves an interval with its seconds and rounds', async () => {
    const user = userEvent.setup();
    await renderGroupA(user);
    await user.selectOptions(screen.getByLabelText(TIMING), 'interval');
    expect(screen.getByLabelText('Day 1 group A interval seconds')).toHaveValue(60);
    expect(screen.getByLabelText('Day 1 group A rounds')).toHaveValue(10);
    await replace(user, 'Day 1 group A interval seconds', '45');
    await replace(user, 'Day 1 group A rounds', '8');

    expect(await savedTimings(user)).toEqual(everyRow({ kind: 'interval', seconds: 45, rounds: 8 }));
  });

  // One case per test, so no test runs three saves inside Jest's 5 s limit (#3252).
  // '0.995': just under a minute is refused, not rounded up into range.
  it.each([
    ['a blank', '', "Day 1, group A: Give the time cap's minutes."],
    ['an over-60', '61', "Day 1, group A: A group's time cap runs from 1 to 60 minutes."],
    ['a just-under-1', '0.995', "Day 1, group A: A group's time cap runs from 1 to 60 minutes."],
  ])('refuses %s cap before saving, naming the day and group', async (_case, minutes, message) => {
    const user = userEvent.setup();
    await renderGroupA(user);
    await user.selectOptions(screen.getByLabelText(TIMING), 'cap');
    await replace(user, 'Day 1 group A cap minutes', minutes);
    expect(screen.getByLabelText('Day 1 group A cap minutes')).toHaveValue(minutes === '' ? null : Number(minutes));
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(createCustomProgram).not.toHaveBeenCalled();
  });

  it('clears the timing when set back to None', async () => {
    const user = userEvent.setup();
    await renderGroupA(user);
    await user.selectOptions(screen.getByLabelText(TIMING), 'interval');
    await user.selectOptions(screen.getByLabelText(TIMING), '');
    expect(screen.queryByLabelText('Day 1 group A rounds')).not.toBeInTheDocument();

    expect(await savedTimings(user)).toEqual(everyRow(null));
  });
});

describe('ProgramEditor — a stored group timing (#2067)', () => {
  const program = (timing: (week: number) => unknown): CustomProgramResponse => ({
    id: 'p1', name: 'Mine', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
    specs: [1, 2, 3].flatMap((week) =>
      ['Bench Press', 'Barbell Row'].map((lift, i) => ({
        week, offset: 0, order: i + 1, lift, increment: 5, sets: 3, reps: 10, amrap: false,
        warmUpPct: '0.5', wtDecrementPct: 0, activation: '', group: 'A',
        groupTiming: timing(week) as CustomProgramResponse['specs'][number]['groupTiming'],
      })),
    ),
  });

  beforeEach(() => jest.mocked(updateCustomProgram).mockReset());

  function renderEdit(existing: CustomProgramResponse) {
    jest.mocked(updateCustomProgram).mockResolvedValue(existing);
    render(<ProgramEditor mode="edit" existing={existing} activeProgram={null} defaultWeightIncrement={null} onSaved={() => {}} onCancel={() => {}} />);
  }

  it('shows a stored 90-second cap as 1.5 minutes, and saves it unchanged', async () => {
    const user = userEvent.setup();
    renderEdit(program(() => ({ kind: 'cap', seconds: 90 })));
    expect(screen.getByLabelText(TIMING)).toHaveValue('cap');
    expect(screen.getByLabelText('Day 1 group A cap minutes')).toHaveValue(1.5);

    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    const specs = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(specs.map((s) => s.groupTiming)).toEqual(Array(6).fill({ kind: 'cap', seconds: 90 }));
  });

  it('shows a stored cap of a fraction of a minute to two places', () => {
    renderEdit(program(() => ({ kind: 'cap', seconds: 100 })));
    expect(screen.getByLabelText('Day 1 group A cap minutes')).toHaveValue(1.67);
  });

  // A spec file can group a slot on some weeks only. The group still gets its select, and picking
  // a timing writes it to the weeks the group exists on.
  it('shows a select for a group that exists on some weeks only', async () => {
    const user = userEvent.setup();
    const existing = program(() => null);
    existing.specs = existing.specs.map((s) => (s.week === 3 ? { ...s, group: null } : s));
    renderEdit(existing);

    await user.selectOptions(screen.getByLabelText(TIMING), 'cap');
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    const specs = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(specs.map((s) => `${s.week} ${JSON.stringify(s.groupTiming)}`).sort()).toEqual([
      ...Array(2).fill('1 {"kind":"cap","seconds":900}'),
      ...Array(2).fill('2 {"kind":"cap","seconds":900}'),
      ...Array(2).fill('3 null'),
    ]);
  });

  // A spec file can time a group differently by week. The select shows it as varying, and a save
  // keeps each week's, until a timing is picked for all of them.
  it('shows timings that differ by week as varying, and keeps each until one is picked', async () => {
    const user = userEvent.setup();
    renderEdit(program((week) => (week === 3 ? { kind: 'cap', seconds: 600 } : null)));
    const select = screen.getByLabelText(TIMING);
    expect(select).toHaveValue('varies');
    expect(within(select).getByRole('option', { name: 'Varies' })).toBeDisabled();

    await user.selectOptions(select, 'cap');
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    const specs = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(specs.map((s) => s.groupTiming)).toEqual(Array(6).fill({ kind: 'cap', seconds: 900 }));
  });
});
