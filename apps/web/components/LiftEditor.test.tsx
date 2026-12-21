import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ResolvedMuscleTargets } from '@lifting-logbook/core';
import type { LiftMetadataResponse, MuscleTargets } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import LiftEditor from './LiftEditor';
import { patchLiftMetadata } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

const push = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: jest.fn() }),
}));
jest.mock('@/lib/client-api', () => ({
  patchLiftMetadata: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({
  logClientError: jest.fn(),
}));
// Tested on its own; here it only has to receive the program and lift (#1153).
jest.mock('./LiftModificationsEditor', () => ({
  __esModule: true,
  default: ({ program, lift }: { program: string; lift: string }) => (
    <p>
      modifications:{program}:{lift}
    </p>
  ),
}));

const mockPatch = patchLiftMetadata as jest.MockedFunction<typeof patchLiftMetadata>;
const mockLog = logClientError as jest.MockedFunction<typeof logClientError>;

const metadata = (overrides: Partial<LiftMetadataResponse> = {}): LiftMetadataResponse => ({
  lift: 'Cable Curl',
  muscleGroups: [],
  secondaryMuscleGroups: [],
  substitutions: [],
  foundational: false,
  progression: null,
  progressionIncrement: null,
  repsLow: null,
  repsHigh: null,
  demoUrl: null,
  ...overrides,
});

const NONE: ResolvedMuscleTargets = { primary: [], secondary: [], source: 'none' };

const renderEditor = (
  meta = metadata(),
  muscles: ResolvedMuscleTargets = NONE,
  defaultMuscles: MuscleTargets | null = null,
  otherLinks: string[] = [],
) =>
  render(
    <LiftEditor
      program="5-3-1"
      macrocycleNum={1}
      workoutNum={2}
      initialMetadata={meta}
      muscles={muscles}
      defaultMuscles={defaultMuscles}
      otherLinks={otherLinks}
    />,
  );

describe("LiftEditor — the lift's modifications (#1153)", () => {
  it('edits them for the program and lift', () => {
    renderEditor();
    expect(screen.getByText('modifications:5-3-1:Cable Curl')).toBeInTheDocument();
  });
});

describe('LiftEditor progression (#1210)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers the type as a labelled native select, without rpe', () => {
    renderEditor();
    const select = screen.getByLabelText('Progression');
    expect(select.tagName).toBe('SELECT');
    const values = screen.getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(['', 'linear', 'double', 'amrap_gated', 'percent_wave', 'manual']);
  });

  it('shows the stored values in labelled number fields', () => {
    renderEditor(metadata({ progression: 'double', progressionIncrement: 2.5, repsLow: 8, repsHigh: 12 }));
    expect(screen.getByLabelText('Progression')).toHaveValue('double');
    expect(screen.getByRole('spinbutton', { name: 'Increment' })).toHaveValue(2.5);
    expect(screen.getByRole('spinbutton', { name: 'Rep range bottom' })).toHaveValue(8);
    expect(screen.getByRole('spinbutton', { name: 'Rep range top' })).toHaveValue(12);
  });

  it('saves the lift progression with the rest of its metadata', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor();
    await user.selectOptions(screen.getByLabelText('Progression'), 'double');
    await user.type(screen.getByRole('spinbutton', { name: 'Increment' }), '2.5');
    await user.type(screen.getByRole('spinbutton', { name: 'Rep range bottom' }), '8');
    await user.type(screen.getByRole('spinbutton', { name: 'Rep range top' }), '12');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenCalledWith('Cable Curl', {
        muscleGroups: [],
        secondaryMuscleGroups: [],
        substitutions: [],
        foundational: false,
        progression: 'double',
        progressionIncrement: 2.5,
        repsLow: 8,
        repsHigh: 12,
        demoUrl: null,
      }),
    );
  });

  it('clears the type and range when the default option is chosen, and keeps the increment', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor(metadata({ progression: 'linear', progressionIncrement: 5, repsLow: 5, repsHigh: 5 }));
    await user.selectOptions(screen.getByLabelText('Progression'), '');
    expect(screen.getByRole('spinbutton', { name: 'Rep range top' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenCalledWith(
        'Cable Curl',
        expect.objectContaining({ progression: null, progressionIncrement: 5, repsLow: null, repsHigh: null }),
      ),
    );
  });

  // A lift's own increment applies whatever type it follows (ADR-043), so it needs no type.
  it('saves an increment for a lift that follows the default progression', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor();
    const increment = screen.getByRole('spinbutton', { name: 'Increment' });
    expect(increment).toBeEnabled();
    await user.type(increment, '2.5');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenCalledWith(
        'Cable Curl',
        expect.objectContaining({ progression: null, progressionIncrement: 2.5 }),
      ),
    );
  });

  it('refuses a range whose bottom is above its top, without saving', async () => {
    const user = userEvent.setup();
    renderEditor(metadata({ progression: 'double' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Rep range bottom' }), '12');
    await user.type(screen.getByRole('spinbutton', { name: 'Rep range top' }), '8');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('bottom of the rep range');
    expect(mockPatch).not.toHaveBeenCalled();
  });

  // jsdom's number inputs never report badInput, so the browser's half is stubbed: the input
  // reads '' and says its text can't be parsed, firing only `input` (React skips onChange).
  const report = (input: HTMLElement, badInput: boolean) => {
    Object.defineProperty(input, 'validity', { configurable: true, value: { badInput } });
    fireEvent.input(input);
  };

  it('refuses unparseable text in a number field rather than clearing the stored value', async () => {
    const user = userEvent.setup();
    renderEditor(metadata({ progression: 'double', repsLow: 8, repsHigh: 12 }));
    const top = screen.getByRole('spinbutton', { name: 'Rep range top' });
    await user.clear(top);
    report(top, true);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('whole numbers');
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('saves once unparseable text is cleared from the field', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor(metadata({ progression: 'double', repsLow: 8, repsHigh: 12 }));
    const top = screen.getByRole('spinbutton', { name: 'Rep range top' });
    await user.clear(top);
    report(top, true);
    report(top, false);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenCalledWith('Cable Curl', expect.objectContaining({ repsLow: 8, repsHigh: null })),
    );
  });

  it('stays on the editor after a failed save, with its error and no saved message (#2416)', async () => {
    const user = userEvent.setup();
    push.mockClear();
    mockPatch.mockRejectedValue(new Error('500'));
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save');
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();
  });

  it('reports a failed save through logClientError', async () => {
    const user = userEvent.setup();
    const err = new Error('400');
    mockPatch.mockRejectedValue(err);
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save');
    expect(mockLog).toHaveBeenCalledWith('patchLiftMetadata', err, { lift: 'Cable Curl' });
  });
});

// #2508: Save Changes is disabled while it saves, and a browser then drops its focus to the page.
// jsdom keeps focus on a disabled button and won't blur it, so each test drops focus to the page
// through an element that is focused and then removed, as a browser does.
describe('LiftEditor — keyboard focus after a failed save (#2508)', () => {
  function saveFailingLater() {
    let fail: (err: Error) => void = () => {};
    mockPatch.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    return (err: Error) => act(async () => fail(err));
  }

  async function saveByKeyboard() {
    const user = userEvent.setup();
    const save = screen.getByRole('button', { name: 'Save Changes' });
    act(() => save.focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled());
    const gone = document.body.appendChild(document.createElement('input'));
    act(() => gone.focus());
    act(() => gone.remove());
    expect(document.activeElement).toBe(document.body);
  }

  it('gives focus back to Save Changes', async () => {
    const fail = saveFailingLater();
    renderEditor();
    await saveByKeyboard();
    await fail(new Error('500'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save');
    expect(screen.getByRole('button', { name: 'Save Changes' })).toHaveFocus();
  });

  it('takes focus to the link field when the API refuses the link (#2565)', async () => {
    const fail = saveFailingLater();
    renderEditor();
    const link = screen.getByLabelText('Your how-to video link (optional)');
    fireEvent.change(link, { target: { value: 'http://example.com/squat' } });
    await saveByKeyboard();
    await fail(new ApiClientError('Your how-to video link must be a web address starting with https://', 400));
    await screen.findByRole('alert');
    expect(link).toHaveFocus();
  });

  it('leaves focus where the lifter moved it while the save ran', async () => {
    const fail = saveFailingLater();
    render(
      <>
        <a href="/back">Back to Workout</a>
        <LiftEditor
          program="5-3-1"
          macrocycleNum={1}
          workoutNum={2}
          initialMetadata={metadata()}
          muscles={NONE}
          defaultMuscles={null}
          otherLinks={[]}
        />
      </>,
    );
    await saveByKeyboard();
    const back = screen.getByRole('link', { name: 'Back to Workout' });
    act(() => back.focus());
    await fail(new Error('500'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save');
    expect(back).toHaveFocus();
  });
});

describe('LiftEditor muscles (#1017)', () => {
  beforeEach(() => jest.clearAllMocks());

  const BENCH: MuscleTargets = { primary: ['Chest', 'Triceps'], secondary: ['Front Delts'] };
  const bench = (muscles: ResolvedMuscleTargets = { ...BENCH, source: 'default' }) =>
    renderEditor(metadata({ lift: 'Bench Press' }), muscles, BENCH);
  // A picker's chips are its remove buttons, one per muscle.
  const chips = (label: string) => {
    const list = screen.getByLabelText(label).parentElement;
    return list ? within(list).queryAllByRole('button').map((b) => b.getAttribute('aria-label')) : [];
  };
  const saved = () => mockPatch.mock.calls[0][1];

  it('shows the built-in defaults and says where they came from', () => {
    bench();
    expect(chips('Primary Muscles')).toEqual(['Remove Chest', 'Remove Triceps']);
    expect(chips('Secondary Muscles (count ½)')).toEqual(['Remove Front Delts']);
    expect(screen.getByText('Source: Built-in defaults.')).toBeInTheDocument();
  });

  it('shows the lifter’s own muscles, including a legacy tag outside the vocabulary', () => {
    bench({ primary: ['Chest', 'pecs-upper'], secondary: [], source: 'custom' });
    expect(chips('Primary Muscles')).toEqual(['Remove Chest', 'Remove pecs-upper']);
    expect(screen.getByText('Source: Your own.')).toBeInTheDocument();
  });

  it('says a lift with no defaults and no muscles is not counted', () => {
    renderEditor();
    expect(screen.getByText(/Source: None set\./)).toBeInTheDocument();
  });

  it('offers muscles from the vocabulary, leaving out ones the other list holds', async () => {
    const user = userEvent.setup();
    bench();
    await user.type(screen.getByLabelText('Secondary Muscles (count ½)'), 'tri');
    // Triceps is primary, so the secondary search finds nothing to offer.
    expect(screen.queryByRole('option', { name: 'Triceps' })).not.toBeInTheDocument();
    // "tri" still finds Hamstrings; "tric" finds nothing, and says it found no muscle, not no lift (#2506).
    await user.type(screen.getByLabelText('Secondary Muscles (count ½)'), 'c');
    expect(await screen.findByText('No muscle matches “tric”.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Secondary Muscles (count ½)'));
    await user.type(screen.getByLabelText('Secondary Muscles (count ½)'), 'side');
    await user.click(screen.getByRole('option', { name: 'Side Delts' }));
    expect(chips('Secondary Muscles (count ½)')).toEqual(['Remove Front Delts', 'Remove Side Delts']);
    expect(screen.getByText('Source: Your own.')).toBeInTheDocument();
  });

  it('saves a change as the lifter’s own lists', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    bench();
    await user.click(screen.getByRole('button', { name: 'Remove Triceps' }));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(saved()).toMatchObject({ muscleGroups: ['Chest'], secondaryMuscleGroups: ['Front Delts'] });
  });

  it('saves lists equal to the defaults as empty, in any order or case', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    bench({ primary: ['triceps', 'Chest'], secondary: ['Front Delts'], source: 'custom' });
    expect(screen.getByText('Source: Built-in defaults.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(saved()).toMatchObject({ muscleGroups: [], secondaryMuscleGroups: [] });
  });

  it('Reset restores the defaults, which then save as empty', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    bench({ primary: ['Quads'], secondary: [], source: 'custom' });
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(chips('Primary Muscles')).toEqual(['Remove Chest', 'Remove Triceps']);
    expect(chips('Secondary Muscles (count ½)')).toEqual(['Remove Front Delts']);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(saved()).toMatchObject({ muscleGroups: [], secondaryMuscleGroups: [] });
  });

  it('says emptied lists fall back to the defaults', async () => {
    const user = userEvent.setup();
    bench();
    for (const muscle of ['Chest', 'Triceps', 'Front Delts']) {
      await user.click(screen.getByRole('button', { name: `Remove ${muscle}` }));
    }
    expect(screen.getByText(/Source: Built-in defaults, which apply when both lists are empty/)).toBeInTheDocument();
  });

  it('saves a lift with no defaults under its own lists', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor();
    await user.type(screen.getByLabelText('Primary Muscles'), 'bice');
    await user.click(screen.getByRole('option', { name: 'Biceps' }));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(saved()).toMatchObject({ muscleGroups: ['Biceps'], secondaryMuscleGroups: [] });
  });
});

describe("LiftEditor — the lifter's how-to video link (#2293)", () => {
  beforeEach(() => jest.clearAllMocks());

  const LINK = 'https://www.instagram.com/p/squat-form/';
  const input = () => screen.getByLabelText('Your how-to video link (optional)');

  it('is a labelled url input described by its hint', () => {
    renderEditor();
    expect(input()).toHaveAttribute('type', 'url');
    expect(input()).toHaveAccessibleDescription(
      "Shown as this lift's How to link in your workouts, in place of the app's own video or YouTube search. " +
        "It opens in a new tab and must use https://. Leave it blank to go back to the app's own.",
    );
  });

  it('sets the link through its label, trimmed', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata({ demoUrl: LINK }));
    renderEditor();
    await user.click(input());
    await user.paste(`  ${LINK} `);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('Cable Curl', expect.objectContaining({ demoUrl: LINK })));
  });

  it.each([
    { typed: ' www.instagram.com/p/x ', sent: 'https://www.instagram.com/p/x', kind: 'no scheme' },
    { typed: 'HTTPS://example.com/x', sent: 'HTTPS://example.com/x', kind: 'a scheme in capitals' },
    { typed: 'javascript:alert(1)', sent: 'javascript:alert(1)', kind: 'a javascript: scheme' },
    { typed: 'data:text/html,x', sent: 'data:text/html,x', kind: 'a data: scheme' },
  ])('sends a link with $kind as $sent', async ({ typed, sent }) => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor();
    await user.click(input());
    await user.paste(typed);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('Cable Curl', expect.objectContaining({ demoUrl: sent })));
  });

  it('shows the stored link and clears it to null when emptied', async () => {
    const user = userEvent.setup();
    mockPatch.mockResolvedValue(metadata());
    renderEditor(metadata({ demoUrl: LINK }));
    expect(input()).toHaveValue(LINK);
    await user.clear(input());
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('Cable Curl', expect.objectContaining({ demoUrl: null })));
  });

  it("shows the API's reason for refusing a link in an alert, and stays on the page", async () => {
    const user = userEvent.setup();
    const message = 'Your how-to video link must be a web address starting with https://';
    mockPatch.mockRejectedValue(new ApiClientError(message, 400));
    renderEditor();
    await user.click(input());
    await user.paste('http://example.com/squat');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(mockPatch).toHaveBeenCalledWith('Cable Curl', expect.objectContaining({ demoUrl: 'http://example.com/squat' }));
    expect(push).not.toHaveBeenCalled();
    expect(input()).toHaveValue('http://example.com/squat');
  });

  describe('marking the refused link on its field (#2565)', () => {
    const REASON = 'Your how-to video link must be a web address starting with https://';
    const HINT =
      "Shown as this lift's How to link in your workouts, in place of the app's own video or YouTube search. " +
      "It opens in a new tab and must use https://. Leave it blank to go back to the app's own.";

    async function refuse(user: ReturnType<typeof userEvent.setup>) {
      mockPatch.mockRejectedValueOnce(new ApiClientError(REASON, 400));
      renderEditor();
      await user.click(input());
      await user.paste('http://example.com/squat');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await screen.findByRole('alert');
    }

    it('marks the field invalid, described by the reason and its hint', async () => {
      const user = userEvent.setup();
      await refuse(user);
      expect(input()).toHaveAttribute('aria-invalid', 'true');
      expect(input()).toHaveAccessibleDescription(`${REASON} ${HINT}`);
    });

    it('unmarks the field once the link changes', async () => {
      const user = userEvent.setup();
      await refuse(user);
      await user.type(input(), 'x');
      expect(input()).not.toHaveAttribute('aria-invalid');
      expect(input()).toHaveAccessibleDescription(HINT);
    });

    it('unmarks the field when a save then succeeds', async () => {
      const user = userEvent.setup();
      await refuse(user);
      mockPatch.mockResolvedValueOnce(metadata());
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(push).toHaveBeenCalled());
      expect(input()).not.toHaveAttribute('aria-invalid');
    });

    it('leaves the field alone when a save that kept the link is refused', async () => {
      const user = userEvent.setup();
      mockPatch.mockRejectedValueOnce(new ApiClientError('Something else is wrong', 400));
      renderEditor(metadata({ demoUrl: LINK }));
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await screen.findByRole('alert');
      expect(input()).not.toHaveAttribute('aria-invalid');
    });
  });

  describe('with the link also stored under another name of the lift', () => {
    const NEW = 'https://www.instagram.com/p/new/';
    const OTHERS = ['Cable Biceps Curl', 'cable-curl'];
    const cleared = OTHERS.map((lift) => [lift, { demoUrl: null }]);
    const ownSave = (demoUrl: string | null) => ['Cable Curl', expect.objectContaining({ demoUrl })];
    async function saveWith(typed: string | null) {
      const user = userEvent.setup();
      renderEditor(metadata({ demoUrl: LINK }), NONE, null, OTHERS);
      if (typed !== null) {
        await user.clear(input());
        if (typed !== '') {
          await user.click(input());
          await user.paste(typed);
        }
      }
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      return user;
    }
    beforeEach(() => {
      mockPatch.mockReset();
      mockPatch.mockResolvedValue(metadata());
    });

    it.each([
      ['a new link', NEW, NEW],
      ['an emptied one', '', null],
    ])('clears only the link from those names after saving %s', async (_label, typed, sent) => {
      await saveWith(typed);
      await waitFor(() => expect(mockPatch.mock.calls).toEqual([ownSave(sent), ...cleared]));
    });

    it('writes only the lift when its link is unchanged', async () => {
      await saveWith(null);
      await waitFor(() => expect(push).toHaveBeenCalled());
      expect(mockPatch.mock.calls).toEqual([ownSave(LINK)]);
    });

    it('writes to none of them when the save is refused', async () => {
      const tooLong = `${NEW}${'a'.repeat(500)}`;
      mockPatch.mockRejectedValue(new ApiClientError('Your how-to video link can be at most 500 characters', 400));
      await saveWith(tooLong);
      expect(await screen.findByRole('alert')).toHaveTextContent('at most 500 characters');
      expect(mockPatch.mock.calls).toEqual([ownSave(tooLong)]);
    });

    it('shows an error and stays when one can’t be cleared, and finishes on a second save', async () => {
      push.mockClear();
      mockPatch.mockResolvedValueOnce(metadata()).mockRejectedValueOnce(new Error('API down'));
      const user = await saveWith(NEW);
      expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save. Please try again.');
      expect(mockPatch.mock.calls).toEqual([ownSave(NEW), ...cleared]);
      expect(push).not.toHaveBeenCalled();

      mockPatch.mockClear();
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      expect(mockPatch.mock.calls).toEqual([ownSave(NEW), ...cleared]);
    });
  });

  it('Reset empties the link', async () => {
    const user = userEvent.setup();
    renderEditor(metadata({ demoUrl: LINK }));
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(input()).toHaveValue('');
  });
});

describe('LiftEditor — opened by the workout’s Change link (#2293)', () => {
  const HREF = '/macrocycle/1/workout/2?lift=Cable%20Curl';
  const input = () => screen.getByLabelText('Your how-to video link (optional)');
  const save = async () => {
    mockPatch.mockResolvedValue(metadata());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  };
  beforeEach(() => push.mockClear());

  it('starts in the video field and saves back to the workout', async () => {
    render(
      <LiftEditor
        program="5-3-1"
        macrocycleNum={1}
        workoutNum={2}
        initialMetadata={metadata()}
        muscles={NONE}
        defaultMuscles={null}
        otherLinks={[]}
        workoutHref={HREF}
      />,
    );
    expect(input()).toHaveFocus();
    await save();
    expect(push).toHaveBeenCalledWith(`${HREF}&saved=Cable%20Curl`);
  });

  it('from Manage Lifts, leaves the focus alone and saves back there', async () => {
    renderEditor();
    expect(document.body).toHaveFocus();
    await save();
    expect(push).toHaveBeenCalledWith('/macrocycle/1/workout/2/detail/manage-lifts?saved=Cable%20Curl');
  });
});
