import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { ApiClientError } from '@lifting-logbook/api-client';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import type {
  BodyWeightNoteCandidate,
  BodyWeightResponse,
  CreateLiftRecordRequest,
  ImportBatchSummary,
  MacrocycleSummaryResponse,
  PhaseStretchResponse,
  TrainingMaxHistoryEntryResponse,
} from '@lifting-logbook/types';
import {
  deleteBodyWeight,
  fetchBodyWeightNoteCandidates,
  fetchBodyWeights,
  recordBodyWeight,
  recordBodyWeights,
  undoImport,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { deleteQueued, discardQueued, queueSet, setOutboxOwner } from '@/lib/setOutbox';
import HistoryTabs from './HistoryTabs';
import type { EnrichedRecord } from './page';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({
  undoImport: jest.fn(),
  recordBodyWeight: jest.fn(),
  deleteBodyWeight: jest.fn(),
  fetchBodyWeights: jest.fn(async () => []),
  fetchBodyWeightNoteCandidates: jest.fn(),
  recordBodyWeights: jest.fn(),
  recordMeasurements: jest.fn(),
  // The Measurements tab reads the body-fat formula and methods (#2072); these tests are about the weigh-ins.
  fetchBodyFatHistory: jest.fn(async () => ({ formula: null, methods: [], method: null, readings: [] })),
}));
jest.mock('../settings/units/actions', () => ({ saveLengthUnit: jest.fn() }));
// The note scan as it is, counting its renders: the Body weight tab renders it beside every row, so
// it renders again whenever the tab, and so every row, does (#1681).
const mockNoteScanRenders = jest.fn();
jest.mock('./WeighInNoteScan', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const actual = jest.requireActual<typeof import('./WeighInNoteScan')>('./WeighInNoteScan');
  return {
    __esModule: true,
    default: (props: Parameters<typeof actual.default>[0]) => {
      mockNoteScanRenders();
      return createElement(actual.default, props);
    },
  };
});
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
const mockUndo = undoImport as jest.MockedFunction<typeof undoImport>;
const mockLog = logClientError as jest.MockedFunction<typeof logClientError>;
// The Measurements tab reads the weigh-ins when it opens (#1681); a test that needs some sets them.
const mockFetchWeighIns = fetchBodyWeights as jest.MockedFunction<typeof fetchBodyWeights>;
beforeEach(() => mockFetchWeighIns.mockReset().mockResolvedValue([]));

/** Opens the Measurements tab and waits for its weigh-ins to be read. */
async function openMeasurements(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'Measurements' }));
  await waitFor(() => expect(screen.queryByText('Loading your weigh-ins…')).not.toBeInTheDocument());
}

/**
 * Wait until the latest read of weigh-ins is on screen. On a second opening the last list stays shown
 * meanwhile, and leaving the tab drops the read, so the rows alone can't say it has arrived.
 */
async function weighInsRead() {
  await act(async () => {
    await mockFetchWeighIns.mock.results.at(-1)?.value;
  });
}

const RECORD: EnrichedRecord = {
  id: 'rec-1',
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-06-01',
  lift: 'Back Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
  notes: '',
  tmAtTime: 315,
  tmUnit: 'lbs',
  tmPercent: 71.4,
  isPR: false,
};

const WAITING_REQUEST: CreateLiftRecordRequest = {
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-06-01',
  lift: 'Back Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
};

const TM_ENTRY: TrainingMaxHistoryEntryResponse = {
  id: 'tm-1',
  lift: 'Back Squat',
  weight: 315,
  unit: 'lbs',
  date: '2026-06-01',
  isPR: false,
  source: 'program',
  goalMet: false,
};

describe('HistoryTabs — unit conversion', () => {
  it('renders lift-history weight and TM-at-time converted to the preferred unit', () => {
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="kg" />);

    // 225 lbs -> 102.06 kg, 315 lbs -> 142.88 kg (see packages/core weightUnit.test.ts).
    expect(screen.getByText(/102\.06 kg × 5/)).toBeInTheDocument();
    expect(screen.getByText('142.88 kg')).toBeInTheDocument();
  });

  it('renders the raw value unconverted when the preferred unit is lbs', () => {
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);

    expect(screen.getByText(/225 lbs × 5/)).toBeInTheDocument();
    expect(screen.getByText('315 lbs')).toBeInTheDocument();
  });

  it('renders TM Timeline entries converted to the preferred unit', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="kg" />);

    await user.click(screen.getByRole('tab', { name: 'TM Timeline' }));
    expect(screen.getByText('142.88 kg')).toBeInTheDocument();
  });
});

// spec: requirement-251
describe('HistoryTabs — sets waiting on this device (#2891)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setOutboxOwner('user-a');
  });

  it('says how many waiting sets it doesn’t list yet, and where they’re named', () => {
    queueSet({ id: 'key-1', program: '5-3-1', request: { ...WAITING_REQUEST, setNum: 2 } });
    queueSet({ id: 'key-2', program: '5-3-1', request: { ...WAITING_REQUEST, setNum: 3 } });

    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);

    expect(
      screen.getByText('2 sets waiting to send aren’t listed here yet. The notice at the top of the page names them.'),
    ).toBeInTheDocument();
  });

  it('reads the list again once a waiting set is sent, so it shows there', async () => {
    refresh.mockClear();
    const queued = queueSet({ id: 'key-3', program: '5-3-1', request: WAITING_REQUEST });
    if (!queued) throw new Error('not queued');
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);
    expect(refresh).not.toHaveBeenCalled();

    // It leaves the queue, as it does once the notice on this page sends it.
    act(() => {
      discardQueued(queued.id);
    });

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/waiting to send/)).not.toBeInTheDocument();
  });

  it('doesn’t read the list again when a waiting set is deleted, with nothing sent', () => {
    refresh.mockClear();
    const queued = queueSet({ id: 'key-4', program: '5-3-1', request: WAITING_REQUEST });
    if (!queued) throw new Error('not queued');
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);

    // Offline: the delete waits with its Log, so a refresh would only fail.
    act(() => {
      deleteQueued(queued.id);
    });

    expect(screen.queryByText(/waiting to send/)).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('says nothing with no set waiting', () => {
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);

    expect(screen.queryByText(/waiting to send/)).not.toBeInTheDocument();
  });
});

describe('HistoryTabs — keyboard (#2261)', () => {
  it('is one Tab stop, and the arrows, Home and End move between the views', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);
    const tab = (name: string) => screen.getByRole('tab', { name });
    expect(screen.getByRole('tablist', { name: 'History views' })).toBeInTheDocument();
    expect(tab('TM Timeline')).toHaveAttribute('tabindex', '-1');
    tab('Lift History').focus();
    await user.keyboard('{ArrowRight}');
    expect(tab('TM Timeline')).toHaveFocus();
    expect(tab('TM Timeline')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(tab('Measurements')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab('Lift History')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(tab('Measurements')).toHaveFocus();
  });
});

describe('HistoryTabs — the tab in the address (#2987)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('writes the chosen tab into the address, replacing the entry and keeping the rest', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/history?program=p1#top');
    const entries = window.history.length;
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);
    const tab = (name: string) => screen.getByRole('tab', { name });
    const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

    await user.click(tab('Measurements'));
    expect(address()).toBe('/history?program=p1&tab=measurements#top');
    await user.click(tab('Macrocycles'));
    expect(address()).toBe('/history?program=p1&tab=macrocycles#top');
    tab('Macrocycles').focus();
    await user.keyboard('{ArrowLeft}');
    expect(address()).toBe('/history?program=p1&tab=timeline#top');
    await user.click(tab('Lift History'));
    expect(address()).toBe('/history?program=p1#top');
    expect(window.history.length).toBe(entries);
  });
});

describe('HistoryTabs — barbell complexes (#1721)', () => {
  const COMPLEX = 'Row, Clean, Press, Front Squat';
  const clean: EnrichedRecord = {
    ...RECORD,
    id: 'rec-clean',
    program: NON_CYCLE_PROGRAM,
    lift: 'Power Clean',
    weight: 95,
    tmAtTime: null,
    tmUnit: null,
    tmPercent: null,
    complex: COMPLEX,
    complexRound: 1,
  };

  it('names the complex and round of a complex set, and nothing on an ordinary set', () => {
    render(<HistoryTabs records={[clean, RECORD]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    const [, cleanRow, squatRow] = screen.getAllByRole('row');
    expect(cleanRow).toHaveTextContent('Power Clean');
    expect(within(cleanRow as HTMLElement).getByText(`Complex: ${COMPLEX}, round 1`)).toBeInTheDocument();
    expect(squatRow).toHaveTextContent('Back Squat');
    expect(squatRow?.textContent).not.toContain('Complex:');
  });

  it('finds a complex set by part of the complex name', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[clean, RECORD]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await user.type(screen.getByRole('textbox', { name: 'Search records' }), 'front squat');
    const [, onlyRow, ...rest] = screen.getAllByRole('row');
    expect(onlyRow).toHaveTextContent('Power Clean');
    expect(rest).toHaveLength(0);
  });
});

describe('HistoryTabs — an empty search (#2281)', () => {
  const BENCH: EnrichedRecord = { ...RECORD, id: 'rec-bench', lift: 'Bench Press', date: '2026-06-02' };
  const search = () => screen.getByRole('textbox', { name: 'Search records' });

  it('names the search, and Clear search brings every record back with focus in the box', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[RECORD, BENCH]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await user.type(search(), 'deadlift');
    expect(screen.getByText('No records match “deadlift”.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search()).toHaveValue('');
    expect(search()).toHaveFocus();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.queryByText(/No records match/)).not.toBeInTheDocument();
  });

  it('offers Clear search for a search of spaces, which still hides every row', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[RECORD, BENCH]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await user.type(search(), '   ');
    expect(screen.getByText('No records match the search.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('names the lift filter as well, and one button clears both', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[RECORD, BENCH]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    const filter = screen.getByRole('combobox', { name: 'Filter by lift' });
    await user.selectOptions(filter, 'Bench Press');
    await user.type(search(), 'squat');
    expect(screen.getByText('No Bench Press records match “squat”.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search and lift filter' }));
    expect(search()).toHaveValue('');
    expect(filter).toHaveValue('');
    expect(search()).toHaveFocus();
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });
});

describe('HistoryTabs — grouped and staged sets (#1746)', () => {
  const set = (id: string, lift: string, extra: Partial<EnrichedRecord>): EnrichedRecord => ({
    ...RECORD,
    id,
    lift,
    ...extra,
  });
  const rowsText = (records: EnrichedRecord[], unit: 'lbs' | 'kg' = 'lbs') => {
    render(<HistoryTabs records={records} tmEntries={[]} macrocycles={[]} unit={unit} />);
    return screen.getAllByRole('row').slice(1).map((row) => row.textContent);
  };

  it('names a superset’s other lift and the round, only within the same workout and group', () => {
    const [squat, row, otherWorkout] = rowsText([
      set('a', 'Back Squat', { setGroup: 'A', setNum: 2 }),
      set('b', 'Barbell Row', { setGroup: 'A', setNum: 2 }),
      set('c', 'Dips', { setGroup: 'A', workoutNum: 2 }),
    ]);
    expect(squat).toContain('Superset with Barbell Row, round 2');
    expect(row).toContain('Superset with Back Squat, round 2');
    expect(otherWorkout).toContain('Superset, round 1');
  });

  it('calls a group of three a circuit', () => {
    const [squat] = rowsText([
      set('a', 'Back Squat', { setGroup: 'A' }),
      set('b', 'Dips', { setGroup: 'A' }),
      set('c', 'Face Pulls', { setGroup: 'A' }),
    ]);
    expect(squat).toContain('Circuit with Dips, Face Pulls, round 1');
  });

  it('lists a drop set’s later stages and a rest-pause set’s reps, keeping the first stage in its column', () => {
    const [drop, restPause, plain] = rowsText([
      set('a', 'Back Squat', { setStyle: 'drop', stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }] }),
      set('b', 'Dips', {
        weight: 185,
        reps: 8,
        setStyle: 'rest_pause',
        stages: [{ weight: 185, reps: 3, restSeconds: 15 }, { weight: 185, reps: 2, restSeconds: 15 }],
      }),
      set('c', 'Face Pulls', {}),
    ]);
    expect(drop).toContain('225 lbs × 5');
    expect(drop).toContain('Drop set: then 185 × 6, 135 × 8');
    expect(restPause).toContain('Rest-pause: 185 × 8 + 3 + 2');
    expect(plain).not.toMatch(/Drop set|Rest-pause|Superset|round/);
  });

  it('shows stage weights in the preferred unit', () => {
    const [drop] = rowsText([set('a', 'Back Squat', { setStyle: 'drop', stages: [{ weight: 185, reps: 6 }] })], 'kg');
    expect(drop).toContain('Drop set: then 83.91 × 6');
  });

  it('shows a bodyweight set’s stages as totals, body weight included (#2976)', () => {
    const [drop] = rowsText([
      set('a', 'Dips', { weight: 45, loggedBodyWeight: 180, setStyle: 'drop', stages: [{ weight: 25, reps: 6 }] }),
    ]);
    expect(drop).toContain('Drop set: then 205 × 6');
  });
});

// #2976: a bodyweight lift's set the logger stored as added load shows as its total.
// spec: requirement-267
describe('HistoryTabs — bodyweight lifts (#2976)', () => {
  const CHIN_UP: EnrichedRecord = { ...RECORD, id: 'chin', lift: 'Chin-up', weight: 25, loggedBodyWeight: 180 };

  it('shows the total load with the added load as a note', () => {
    render(<HistoryTabs records={[CHIN_UP]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent('205 lbs × 5');
    expect(row).toHaveTextContent('+25 lbs added');
  });

  it('says body weight only for a set with nothing added', () => {
    render(<HistoryTabs records={[{ ...CHIN_UP, weight: 0 }]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent('180 lbs × 5');
    expect(row).toHaveTextContent('body weight only');
  });

  it('shows a set stored as its whole load as before, with no note', () => {
    render(<HistoryTabs records={[{ ...CHIN_UP, weight: 210, loggedBodyWeight: undefined }]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent('210 lbs × 5');
    expect(row).not.toHaveTextContent('added');
  });
});

describe('HistoryTabs — column headers (#2229)', () => {
  it('names the last column of Lift History and of the TM Timeline', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[RECORD]} tmEntries={[TM_ENTRY]} macrocycles={[]} unit="lbs" />);
    expect(screen.getByRole('columnheader', { name: 'Details' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'TM Timeline' }));
    expect(screen.getByRole('columnheader', { name: 'Record' })).toBeInTheDocument();
  });
});

describe('HistoryTabs — supplements link (#1378)', () => {
  it('links a Lift History row, PR or not, to the stack for its date', () => {
    const pr: EnrichedRecord = { ...RECORD, id: 'rec-2', date: '2026-06-08', isPR: true };
    render(<HistoryTabs records={[RECORD, pr]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    expect(screen.getByRole('link', { name: 'Supplements on Jun 1, 2026' })).toHaveAttribute('href', '/supplements?history=2026-06-01');
    // The PR row shows its badge and the same kind of link.
    const prRow = screen.getByText('PR').closest('tr') as HTMLElement;
    expect(within(prRow).getByRole('link', { name: 'Supplements on Jun 8, 2026' })).toHaveAttribute('href', '/supplements?history=2026-06-08');
  });

  it('links a PR on the TM Timeline to the stack for its date, and a non-PR entry to none', async () => {
    const user = userEvent.setup();
    const prEntry: TrainingMaxHistoryEntryResponse = { ...TM_ENTRY, id: 'tm-2', date: '2026-07-06', isPR: true };
    render(<HistoryTabs records={[]} tmEntries={[TM_ENTRY, prEntry]} macrocycles={[]} unit="lbs" />);
    await user.click(screen.getByRole('tab', { name: 'TM Timeline' }));
    expect(screen.getByRole('link', { name: 'Supplements on Jul 6, 2026' })).toHaveAttribute('href', '/supplements?history=2026-07-06');
    expect(screen.queryByRole('link', { name: 'Supplements on Jun 1, 2026' })).toBeNull();
  });

  it('shows no link for a date that is not YYYY-MM-DD', () => {
    render(<HistoryTabs records={[{ ...RECORD, date: '06/01/2026' }]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    expect(screen.queryByRole('link', { name: /Supplements on/ })).toBeNull();
  });
});

describe('HistoryTabs — phase tag (#1564)', () => {
  it('tags a Lift History row dated inside a stretch, and not one outside any', () => {
    const cut: PhaseStretchResponse = {
      id: 'cut-1',
      setting: 'diet',
      phase: 'cut',
      startDate: '2026-05-01',
      endDate: '2026-06-05',
      focusSuggestionDismissed: false,
      createdAt: '2026-05-01T00:00:00.000Z',
    };
    const inside: EnrichedRecord = { ...RECORD, id: 'in', date: '2026-06-01' };
    const outside: EnrichedRecord = { ...RECORD, id: 'out', date: '2026-06-08' };
    render(
      <HistoryTabs records={[inside, outside]} tmEntries={[]} macrocycles={[]} phaseStretches={[cut]} unit="lbs" />,
    );

    const insideRow = screen.getByText('2026-06-01').closest('tr') as HTMLElement;
    const outsideRow = screen.getByText('2026-06-08').closest('tr') as HTMLElement;
    expect(within(insideRow).getByTestId('phase-tag')).toHaveTextContent('Diet phase Cut');
    expect(within(outsideRow).queryByTestId('phase-tag')).toBeNull();
    // Beside the supplements link, in the row's last cell: no new column.
    expect(within(insideRow).getAllByRole('cell')).toHaveLength(8);
    expect(within(insideRow).getAllByRole('cell')[7]).toContainElement(within(insideRow).getByTestId('phase-tag'));
  });
});

// #1197: past macrocycles, newest first, with their dates, status and source.
describe('HistoryTabs — Macrocycles', () => {
  const macrocycle = (overrides: Partial<MacrocycleSummaryResponse>): MacrocycleSummaryResponse => ({
    id: 'm',
    macrocycleNum: 1,
    startDate: '2026-01-05',
    endDate: null,
    status: 'in-progress',
    origin: 'live',
    current: false,
    unmatched: false,
    ...overrides,
  });

  it('lists each macrocycle newest first with its dates, status and source', async () => {
    const user = userEvent.setup();
    render(
      <HistoryTabs
        records={[]}
        tmEntries={[]}
        macrocycles={[
          macrocycle({ id: 'a', macrocycleNum: 1, endDate: '2026-02-01', status: 'completed', origin: 'imported' }),
          macrocycle({ id: 'b', macrocycleNum: 2, startDate: '2026-02-09', endDate: '2026-02-20', status: 'unknown', origin: 'legacy' }),
          macrocycle({ id: 'c', macrocycleNum: 3, startDate: '2026-03-02', current: true }),
        ]}
        unit="lbs"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Macrocycles' }));
    const rows = screen.getAllByRole('row').slice(1).map((row) => row.textContent);
    expect(rows).toEqual([
      '3 (current)2026-03-02—In progressLogged here',
      '22026-02-092026-02-20Status unknownEarlier records',
      '12026-01-052026-02-01CompletedImported',
    ]);
  });

  it('says so when there are none', async () => {
    const user = userEvent.setup();
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await user.click(screen.getByRole('tab', { name: 'Macrocycles' }));
    expect(screen.getByText('No macrocycles yet.')).toBeInTheDocument();
  });

  // #1257: an import is undone from here once the wizard is gone.
  describe('Undo import', () => {
    const older: ImportBatchSummary = { id: 'b-old', program: '5-3-1', createdAt: '2026-10-01T00:00:00.000Z', macrocycleIds: ['a', 'b'] };
    const newer: ImportBatchSummary = { id: 'b-new', program: 'rpt', createdAt: '2026-11-01T00:00:00.000Z', macrocycleIds: ['b'] };

    beforeEach(() => {
      refresh.mockReset();
      mockUndo.mockReset();
      mockLog.mockReset();
    });

    async function openTab() {
      const user = userEvent.setup();
      render(
        <HistoryTabs
          records={[]}
          tmEntries={[]}
          macrocycles={[
            macrocycle({ id: 'a', macrocycleNum: 1, origin: 'imported' }),
            macrocycle({ id: 'b', macrocycleNum: 2, origin: 'imported' }),
            macrocycle({ id: 'c', macrocycleNum: 3, current: true }),
          ]}
          imports={[newer, older]}
          unit="lbs"
        />,
      );
      await user.click(screen.getByRole('tab', { name: 'Macrocycles' }));
      return user;
    }

    it('offers it only on an imported macrocycle, for the newest import that touched it', async () => {
      const user = await openTab();
      expect(screen.queryByRole('button', { name: 'Undo import of macrocycle 3' })).not.toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
      mockUndo.mockResolvedValue({ batchId: 'b-new', restored: 3, removed: 0, skipped: 0, flagged: [] });

      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 2' }));
      const row = screen.getAllByRole('row')[2];
      const confirm = within(row).getByRole('button', { name: 'Undo import' });
      // Focus moves to the confirm button, which the question describes.
      expect(confirm).toHaveFocus();
      expect(confirm).toHaveAccessibleDescription(/Every set it added goes/);
      await user.click(confirm);

      expect(mockUndo).toHaveBeenCalledWith('rpt', 'b-new', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
    });

    it('reports what the undo did, and moves focus to it', async () => {
      const user = await openTab();
      mockUndo.mockResolvedValue({
        batchId: 'b-old',
        restored: 4,
        removed: 0,
        skipped: 1,
        flagged: [{ key: '1:x', reason: 'modified since import' }],
      });

      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 1' }));
      await user.click(screen.getByRole('button', { name: 'Undo import' }));

      const status = await screen.findByText('Undo complete: 4 restored, 1 skipped, 1 flagged.');
      expect(status.closest('[role="status"]')).not.toBeNull();
      await waitFor(() => expect(status).toHaveFocus());
    });

    it('keeps the outcome, and its focus, when the undo empties the list', async () => {
      const user = userEvent.setup();
      const only = macrocycle({ id: 'a', macrocycleNum: 1, origin: 'imported' });
      const tabs = (macrocycles: MacrocycleSummaryResponse[]) => (
        <HistoryTabs records={[]} tmEntries={[]} macrocycles={macrocycles} imports={[older]} unit="lbs" />
      );
      const { rerender } = render(tabs([only]));
      await user.click(screen.getByRole('tab', { name: 'Macrocycles' }));
      mockUndo.mockResolvedValue({ batchId: 'b-old', restored: 2, removed: 0, skipped: 0, flagged: [] });

      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 1' }));
      await user.click(screen.getByRole('button', { name: 'Undo import' }));
      const outcome = await screen.findByText('Undo complete: 2 restored.');
      await waitFor(() => expect(outcome).toHaveFocus());

      // The refresh brings back no macrocycles.
      rerender(tabs([]));
      expect(screen.getByText('No macrocycles yet.')).toBeInTheDocument();
      expect(screen.getByText('Undo complete: 2 restored.')).toHaveFocus();
    });

    it('clears the last outcome once another undo is begun', async () => {
      const user = await openTab();
      mockUndo.mockResolvedValue({ batchId: 'b-new', restored: 1, removed: 0, skipped: 0, flagged: [] });
      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 2' }));
      await user.click(screen.getByRole('button', { name: 'Undo import' }));
      await screen.findByText('Undo complete: 1 restored.');

      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 1' }));
      expect(screen.queryByText('Undo complete: 1 restored.')).not.toBeInTheDocument();
    });

    it('runs one undo at a time: every Undo waits while one runs', async () => {
      const user = await openTab();
      let finish: (value: { batchId: string; restored: number; removed: number; skipped: number; flagged: [] }) => void = () => {};
      mockUndo.mockReturnValue(new Promise((resolve) => (finish = resolve)));

      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 2' }));
      await user.click(screen.getByRole('button', { name: 'Undo import' }));

      expect(screen.getByRole('button', { name: 'Undo import of macrocycle 1' })).toBeDisabled();
      finish({ batchId: 'b-new', restored: 1, removed: 0, skipped: 0, flagged: [] });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Undo import of macrocycle 1' })).toBeEnabled());
    });

    it('opens one confirm at a time', async () => {
      const user = await openTab();
      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 1' }));
      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 2' }));

      expect(screen.getAllByRole('button', { name: 'Undo import' })).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Undo import of macrocycle 1' })).toBeInTheDocument();
    });

    it('asks first, and does nothing on Cancel, returning focus to the Undo button', async () => {
      const user = await openTab();
      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 1' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockUndo).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Undo import of macrocycle 1' })).toHaveFocus();
    });

    it('shows and reports a failed undo', async () => {
      const user = await openTab();
      const failure = new Error('Undo import failed (HTTP 500)');
      mockUndo.mockRejectedValue(failure);

      await user.click(screen.getByRole('button', { name: 'Undo import of macrocycle 1' }));
      await user.click(screen.getByRole('button', { name: 'Undo import' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Undo import failed (HTTP 500)');
      expect(mockLog).toHaveBeenCalledWith('undoImport', failure, { programId: '5-3-1', batchId: 'b-old' });
      expect(refresh).not.toHaveBeenCalled();
    });

    // #1182: an import that replaced stored history may have added no macrocycle, and undoing it
    // is the only way to put back what it replaced.
    it('offers Undo for an import with no macrocycle here, and shows why one is refused', async () => {
      const user = userEvent.setup();
      const replacing: ImportBatchSummary = { id: 'b-replace', program: 'rpt', createdAt: '2026-11-10T09:00:00.000Z', macrocycleIds: [] };
      render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} imports={[replacing]} unit="lbs" />);
      await user.click(screen.getByRole('tab', { name: 'Macrocycles' }));
      const message = 'A later import replaced your history too. Undo that import first, then this one.';
      mockUndo.mockRejectedValueOnce(new Error(message));

      await user.click(screen.getByRole('button', { name: 'Undo import of 2026-11-10' }));
      await user.click(screen.getByRole('button', { name: 'Undo import' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);

      mockUndo.mockResolvedValueOnce({ batchId: 'b-replace', restored: 5, removed: 0, skipped: 0, flagged: [] });
      await user.click(screen.getByRole('button', { name: 'Undo import' }));
      const outcome = await screen.findByText('Undo complete: 5 restored.');
      await waitFor(() => expect(outcome).toHaveFocus());
      expect(mockUndo).toHaveBeenCalledWith('rpt', 'b-replace', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
      expect(refresh).toHaveBeenCalled();
    });
  });
});

// #1629: the lifter's weigh-ins as a chart and a list, newest first, to add, correct or delete one.
describe('HistoryTabs — Body weight', () => {
  const mockRecord = recordBodyWeight as jest.MockedFunction<typeof recordBodyWeight>;
  const mockDelete = deleteBodyWeight as jest.MockedFunction<typeof deleteBodyWeight>;
  const WEIGH_INS: BodyWeightResponse[] = [
    { date: '2026-11-20', weight: 182, unit: 'lbs' },
    { date: '2026-11-30', weight: 180.5, unit: 'lbs' },
    { date: '2026-11-25', weight: 181, unit: 'lbs' },
  ];

  beforeEach(() => {
    mockRecord.mockReset().mockResolvedValue(undefined);
    mockDelete.mockReset().mockResolvedValue(undefined);
    mockLog.mockReset();
  });

  async function openTab(entries: BodyWeightResponse[] = WEIGH_INS, unit: 'lbs' | 'kg' = 'lbs') {
    const user = userEvent.setup();
    mockFetchWeighIns.mockResolvedValue(entries);
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit={unit} />);
    await openMeasurements(user);
    return user;
  }

  /** The list's rows, each as its date and weight cells. */
  function rows(): string[][] {
    const table = screen.getByRole('table', { name: 'Weigh-ins, newest first' });
    return within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell').slice(0, 2).map((cell) => cell.textContent ?? ''));
  }

  describe('says what a save or delete did (#1972)', () => {
    /** The live region: in the page, empty, before there is anything to say. */
    const done = () => screen.getAllByRole('status').map((el) => el.textContent).filter(Boolean);

    it('after adding, editing and deleting, without moving focus', async () => {
      const user = await openTab();
      await screen.findByRole('table', { name: 'Weigh-ins, newest first' });
      const region = screen.getAllByRole('status').find((el) => el.textContent === '');
      expect(region).toBeDefined();

      const add = screen.getByRole('form', { name: 'Add a weigh-in' });
      await user.clear(within(add).getByLabelText('Date'));
      await user.type(within(add).getByLabelText('Date'), '2026-11-26');
      await user.type(within(add).getByLabelText('Weight (lbs)'), '181.5');
      await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
      await waitFor(() => expect(done()).toEqual(['Saved 181.5 lbs for 2026-11-26.']));
      expect(region).toHaveTextContent('Saved 181.5 lbs for 2026-11-26.');
      expect(within(add).getByLabelText('Weight (lbs)')).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
      const field = screen.getByRole('spinbutton', { name: 'Weight on 2026-11-25 (lbs)' });
      await user.clear(field);
      await user.type(field, '179{Enter}');
      await waitFor(() => expect(done()).toEqual(['Saved 179 lbs for 2026-11-25, replacing 181 lbs.']));
      expect(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' }));
      await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-11-25' }));
      await waitFor(() => expect(done()).toEqual(['Deleted the weigh-in of 2026-11-25.']));
      expect(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-20' })).toHaveFocus();
    });

    // #2872: saving the date's weigh-in again showed the same line, so an edit looked unregistered.
    // spec: requirement-263
    it('says something new when the same date is saved again with another weight', async () => {
      const user = await openTab();
      await screen.findByRole('table', { name: 'Weigh-ins, newest first' });
      const region = screen.getAllByRole('status').find((el) => el.textContent === '');

      const add = screen.getByRole('form', { name: 'Add a weigh-in' });
      await user.clear(within(add).getByLabelText('Date'));
      await user.type(within(add).getByLabelText('Date'), '2026-11-26');
      await user.type(within(add).getByLabelText('Weight (lbs)'), '181.5');
      await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
      await waitFor(() => expect(region).toHaveTextContent('Saved 181.5 lbs for 2026-11-26.'));
      const first = region?.textContent;

      await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-26' }));
      const field = screen.getByRole('spinbutton', { name: 'Weight on 2026-11-26 (lbs)' });
      await user.clear(field);
      await user.type(field, '182{Enter}');
      await waitFor(() => expect(region).toHaveTextContent('Saved 182 lbs for 2026-11-26, replacing 181.5 lbs.'));
      expect(region?.textContent).not.toBe(first);
      // The same status element both times, so it stays in the page and each change is announced (#1972).
      expect(region).toBeInTheDocument();
      expect(screen.getAllByRole('status').filter((el) => el.textContent)).toEqual([region]);

      // The same weight again names no replacement it didn't make.
      await user.clear(within(add).getByLabelText('Date'));
      await user.type(within(add).getByLabelText('Date'), '2026-11-26');
      await user.type(within(add).getByLabelText('Weight (lbs)'), '182');
      await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
      await waitFor(() => expect(region).toHaveTextContent('Saved 182 lbs for 2026-11-26, the weight it already had.'));
    });

    // #2953: Edit left the cursor after the old weight, so typing at once appended to it
    // ("181" then "179" made "181179"), and the save line sat by the add form, far from the row.
    // spec: requirement-270
    it('selects the weight on Edit, so typing replaces it, and marks the saved row', async () => {
      const user = await openTab();
      await screen.findByRole('table', { name: 'Weigh-ins, newest first' });
      const region = screen.getAllByRole('status').find((el) => el.textContent === '');

      await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
      await user.keyboard('179{Enter}');

      await waitFor(() => expect(mockRecord).toHaveBeenCalledWith({ date: '2026-11-25', weight: 179, unit: 'lbs' }));
      await waitFor(() => expect(region).toHaveTextContent('Saved 179 lbs for 2026-11-25, replacing 181 lbs.'));
      // Next to the row that was edited, as well as in the one status line.
      const row = screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }).closest('tr');
      expect(row).toHaveTextContent('Saved');
      expect(screen.getAllByRole('status').filter((el) => el.textContent)).toEqual([region]);

      // The mark goes once something else is saved.
      await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-20' }));
      await user.keyboard('180{Enter}');
      await waitFor(() => expect(region).toHaveTextContent('Saved 180 lbs for 2026-11-20'));
      expect(row).not.toHaveTextContent('Saved');
    });

    it('says nothing but the error after a failed save or delete, and drops the last message', async () => {
      const user = await openTab();
      await user.type(screen.getByLabelText('Weight (lbs)'), '181');
      await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
      await waitFor(() => expect(done()).toHaveLength(1));

      mockRecord.mockRejectedValue(new Error('offline'));
      await user.type(screen.getByLabelText('Weight (lbs)'), '182');
      await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Saving the weigh-in failed.');
      expect(done()).toEqual([]);

      mockDelete.mockRejectedValue(new Error('offline'));
      await user.click(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' }));
      await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-11-25' }));
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Deleting the weigh-in failed.'));
      expect(done()).toEqual([]);
    });
  });

  describe('read when the tab opens (#1681)', () => {
    const mockFetch = fetchBodyWeights as jest.MockedFunction<typeof fetchBodyWeights>;


    it('reads no weigh-ins on Lift History, reads them when the Measurements tab opens, and again on each opening', async () => {
      const user = userEvent.setup();
      let resolve: (entries: BodyWeightResponse[]) => void = () => {};
      mockFetch.mockReturnValueOnce(new Promise((r) => (resolve = r)));
      render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
      expect(mockFetch).not.toHaveBeenCalled();

      await user.click(screen.getByRole('tab', { name: 'Measurements' }));
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Loading your weigh-ins…')).toHaveAttribute('role', 'status');
      expect(screen.queryByText('No weigh-ins yet.')).not.toBeInTheDocument();

      resolve(WEIGH_INS);
      expect(await screen.findByRole('table', { name: 'Weigh-ins, newest first' })).toBeInTheDocument();
      expect(rows().map(([date]) => date)).toEqual(['2026-11-30', '2026-11-25', '2026-11-20']);

      // An import's Undo can remove weigh-ins, so the tab reads again when it next opens, showing the
      // last list meanwhile rather than a loading line.
      let resolveAgain: (entries: BodyWeightResponse[]) => void = () => {};
      mockFetch.mockReturnValueOnce(new Promise((r) => (resolveAgain = r)));
      await user.click(screen.getByRole('tab', { name: 'Lift History' }));
      await user.click(screen.getByRole('tab', { name: 'Measurements' }));
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(rows()).toHaveLength(3);
      expect(screen.queryByText('Loading your weigh-ins…')).not.toBeInTheDocument();

      resolveAgain(WEIGH_INS.slice(0, 1));
      await waitFor(() => expect(rows()).toHaveLength(1));
    });
  });

  it('re-renders only the edited row as its weight is typed (#1681)', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
    const field = screen.getByRole('spinbutton', { name: 'Weight on 2026-11-25 (lbs)' });
    const before = mockNoteScanRenders.mock.calls.length;

    await user.clear(field);
    await user.type(field, '179');

    expect(field).toHaveValue(179);
    expect(mockNoteScanRenders.mock.calls.length).toBe(before);
  });

  it('is the Measurements tab, with no Body weight tab, and holds the weight chart, list and note scan (#1866)', async () => {
    await openTab();
    expect(screen.queryByRole('tab', { name: 'Body weight' })).not.toBeInTheDocument();
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { name: 'Weight' })).toBeInTheDocument();
    expect(within(panel).getByRole('img', { name: /^Body weight from/ })).toBeInTheDocument();
    expect(within(panel).getByRole('table', { name: 'Weigh-ins, newest first' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Find weigh-ins in my notes' })).toBeInTheDocument();
    expect(within(panel).getByRole('form', { name: 'Record measurements' })).toBeInTheDocument();
  });

  it('shows a chart and the weigh-ins newest first', async () => {
    await openTab();
    expect(
      screen.getByRole('img', { name: 'Body weight from 2026-11-20 to 2026-11-30, between 180.5 and 182 lbs: 3 weigh-ins, the latest 180.5 lbs' }),
    ).toBeInTheDocument();
    expect(rows()).toEqual([
      ['2026-11-30', '180.5 lbs'],
      ['2026-11-25', '181 lbs'],
      ['2026-11-20', '182 lbs'],
    ]);
  });

  it('says so when there are none, with no chart', async () => {
    await openTab([]);
    expect(screen.getByText('No weigh-ins yet.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('adds one in the preferred unit and lists it', async () => {
    const user = await openTab();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await user.type(screen.getByLabelText('Weight (lbs)'), '179.8');
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));

    expect(mockRecord).toHaveBeenCalledWith({ date: '2026-12-01', weight: 179.8, unit: 'lbs' });
    await waitFor(() => expect(rows()[0]).toEqual(['2026-12-01', '179.8 lbs']));
    expect(screen.getByLabelText('Weight (lbs)')).toHaveValue(null);
  });

  it('replaces the weigh-in of a date that already has one', async () => {
    const user = await openTab();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-25' } });
    await user.type(screen.getByLabelText('Weight (lbs)'), '183');
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));

    // Three rows before the save as well as after it, so wait for the new weight (#2420).
    await waitFor(() => expect(rows()[1]).toEqual(['2026-11-25', '183 lbs']));
    expect(rows()).toHaveLength(3);
  });

  it('refuses a weight that is not above 0, without saving', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a weight above 0.');
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('edits a weigh-in’s weight', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
    const input = screen.getByLabelText('Weight on 2026-11-25 (lbs)');
    expect(input).toHaveValue(181);
    await user.clear(input);
    await user.type(input, '181.6');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockRecord).toHaveBeenCalledWith({ date: '2026-11-25', weight: 181.6, unit: 'lbs' });
    await waitFor(() => expect(rows()[1]).toEqual(['2026-11-25', '181.6 lbs']));
    expect(screen.queryByLabelText('Weight on 2026-11-25 (lbs)')).not.toBeInTheDocument();
  });

  it('saves an edit with Enter and puts focus back on its Edit button', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
    const input = screen.getByLabelText('Weight on 2026-11-25 (lbs)');
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, '182{Enter}');

    expect(mockRecord).toHaveBeenCalledWith({ date: '2026-11-25', weight: 182, unit: 'lbs' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' })).toHaveFocus());
  });

  it('cancels an edit with Escape, saving nothing', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
    await user.type(screen.getByLabelText('Weight on 2026-11-25 (lbs)'), '9{Escape}');

    expect(mockRecord).not.toHaveBeenCalled();
    expect(rows()[1]).toEqual(['2026-11-25', '181 lbs']);
    expect(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' })).toHaveFocus();
  });

  it('accepts a weight with any number of decimals', async () => {
    await openTab();
    // step="0.1" made the browser refuse 81.65 on submit (jsdom doesn't check steps).
    expect(screen.getByLabelText('Weight (lbs)')).toHaveAttribute('step', 'any');
  });

  it('deletes a weigh-in once the lifter confirms, moving focus to the next row', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' }));
    expect(mockDelete).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-11-25' });
    expect(confirm).toHaveFocus();
    await user.click(confirm);

    expect(mockDelete).toHaveBeenCalledWith('2026-11-25');
    await waitFor(() => expect(rows().map(([date]) => date)).toEqual(['2026-11-30', '2026-11-20']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-20' })).toHaveFocus());
  });

  it('keeps a weigh-in the lifter decides not to delete', async () => {
    const user = await openTab();
    await user.click(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' }));
    await user.click(screen.getByRole('button', { name: 'Keep the weigh-in of 2026-11-25' }));

    expect(mockDelete).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' })).toHaveFocus();
  });

  it('keeps a change when the lifter switches tabs and comes back', async () => {
    const user = await openTab();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await user.type(screen.getByLabelText('Weight (lbs)'), '179.8');
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
    await waitFor(() => expect(rows()).toHaveLength(4));

    await user.click(screen.getByRole('tab', { name: 'Lift History' }));
    await user.click(screen.getByRole('tab', { name: 'Measurements' }));
    expect(rows()[0]).toEqual(['2026-12-01', '179.8 lbs']);
  });

  it('keeps the list and says why when a save or a delete fails', async () => {
    const user = await openTab();
    const reason = 'weight must not be greater than 10000';
    const rejected = new ApiClientError(reason, 400, undefined, { statusCode: 400, message: reason });
    mockRecord.mockRejectedValueOnce(rejected);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await user.type(screen.getByLabelText('Weight (lbs)'), '20000');
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));

    // A rejected request carries the API's reason. Focus goes back to the weight, typed value kept.
    expect(await screen.findByRole('alert')).toHaveTextContent(reason);
    expect(mockLog).toHaveBeenCalledWith('recordBodyWeight', rejected, { date: '2026-12-01' });
    expect(rows()).toHaveLength(3);
    await waitFor(() => expect(screen.getByLabelText('Weight (lbs)')).toHaveFocus());
    expect(screen.getByLabelText('Weight (lbs)')).toHaveValue(20000);

    // An expired session's text says nothing useful to the lifter.
    mockRecord.mockRejectedValueOnce(new ApiClientError('Unauthorized', 401, undefined, { message: 'Unauthorized' }));
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Saving the weigh-in failed. Try again in a moment.'),
    );

    // Nor does a transport failure.
    const outage = new Error('Failed to fetch');
    mockDelete.mockRejectedValueOnce(outage);
    await user.click(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-11-25' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Deleting the weigh-in failed. Try again in a moment.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Failed to fetch');
    expect(mockLog).toHaveBeenCalledWith('deleteBodyWeight', outage, { date: '2026-11-25' });
    expect(rows()).toHaveLength(3);
  });

  it('ignores Enter while a save runs, sending one request', async () => {
    const user = await openTab();
    let finish: () => void = () => {};
    mockRecord.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-25' }));
    const input = screen.getByLabelText('Weight on 2026-11-25 (lbs)');
    await user.clear(input);
    await user.type(input, '182{Enter}{Enter}{Escape}');

    expect(mockRecord).toHaveBeenCalledTimes(1);
    // Escape was ignored too, so the field is still open while the save runs.
    expect(screen.getByLabelText('Weight on 2026-11-25 (lbs)')).toBeInTheDocument();
    finish();
    await waitFor(() => expect(rows()[1]).toEqual(['2026-11-25', '182 lbs']));
  });

  it('takes the newer weigh-ins when the tab is opened again after a failed read (#1681)', async () => {
    const user = userEvent.setup();
    const mockFetch = fetchBodyWeights as jest.MockedFunction<typeof fetchBodyWeights>;
    mockFetch.mockRejectedValueOnce(new Error('API unavailable')).mockResolvedValueOnce(WEIGH_INS);
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await user.click(screen.getByRole('tab', { name: 'Measurements' }));
    // The status says "Loading" until the read settles (#2420).
    await waitFor(() => expect(screen.getByText(/^We couldn’t load your weigh-ins just now\./)).toHaveAttribute('role', 'status'));

    await user.click(screen.getByRole('tab', { name: 'Lift History' }));
    await user.click(screen.getByRole('tab', { name: 'Measurements' }));

    expect(await screen.findByRole('table', { name: 'Weigh-ins, newest first' })).toBeInTheDocument();
    expect(screen.queryByText(/^We couldn’t load your weigh-ins/)).not.toBeInTheDocument();
    expect(rows()).toHaveLength(3);
  });

  // #1732: a refresh that read the list before a save (the time zone cookie's first-visit refresh)
  // lands after it, without the change.
  it('keeps the lifter’s changes when a read that began before them lands', async () => {
    const user = await openTab();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await user.type(screen.getByLabelText('Weight (lbs)'), '179.8');
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    await user.click(screen.getByRole('button', { name: 'Delete weigh-in of 2026-11-25' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-11-25' }));
    await waitFor(() => expect(rows()).toHaveLength(3));

    // The next opening reads a list without the changes (it was read before them).
    mockFetchWeighIns.mockResolvedValueOnce([...WEIGH_INS]);
    await user.click(screen.getByRole('tab', { name: 'Lift History' }));
    await openMeasurements(user);
    await waitFor(() => expect(mockFetchWeighIns).toHaveBeenCalledTimes(2));
    await weighInsRead();

    expect(rows()).toEqual([
      ['2026-12-01', '179.8 lbs'],
      ['2026-11-30', '180.5 lbs'],
      ['2026-11-20', '182 lbs'],
    ]);
  });

  it('takes a read newer than the lifter’s changes as it is', async () => {
    const user = await openTab();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    await user.type(screen.getByLabelText('Weight (lbs)'), '179.8');
    await user.click(screen.getByRole('button', { name: 'Add weigh-in' }));
    await waitFor(() => expect(rows()).toHaveLength(4));

    // A read after the save has the new weigh-in.
    const saved: BodyWeightResponse = { date: '2026-12-01', weight: 179.8, unit: 'lbs' };
    mockFetchWeighIns.mockResolvedValueOnce([...WEIGH_INS, saved]);
    await user.click(screen.getByRole('tab', { name: 'Lift History' }));
    await openMeasurements(user);
    await weighInsRead();
    expect(rows()).toHaveLength(4);
    // A later one without it (an import's Undo took it, say) is newer still, so the row goes.
    mockFetchWeighIns.mockResolvedValueOnce([WEIGH_INS[0]]);
    await user.click(screen.getByRole('tab', { name: 'Lift History' }));
    await openMeasurements(user);

    await waitFor(() => expect(rows()).toEqual([['2026-11-20', '182 lbs']]));
  });

  it('says the weigh-ins couldn’t be loaded instead of that there are none, and logs why (#1681)', async () => {
    const user = userEvent.setup();
    const err = new Error('API unavailable');
    (fetchBodyWeights as jest.MockedFunction<typeof fetchBodyWeights>).mockRejectedValueOnce(err);
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await user.click(screen.getByRole('tab', { name: 'Measurements' }));
    await waitFor(() => expect(screen.getByText(/^We couldn’t load your weigh-ins just now\./)).toHaveAttribute('role', 'status'));
    expect(screen.queryByText('No weigh-ins yet.')).not.toBeInTheDocument();
    expect(mockLog).toHaveBeenCalledWith('fetchBodyWeights', err);
  });

  it('shows weights in kg when that is the preferred unit, and saves in kg', async () => {
    // Two weigh-ins, since one draws no chart (#2848).
    const user = await openTab(
      [
        { date: '2026-11-30', weight: 180, unit: 'lbs' },
        { date: '2026-11-25', weight: 82, unit: 'kg' },
      ],
      'kg',
    );
    // 180 lbs -> 81.65 kg.
    expect(rows()).toEqual([
      ['2026-11-30', '81.65 kg'],
      ['2026-11-25', '82 kg'],
    ]);
    expect(screen.getByRole('img', { name: /between 81\.65 and 82 kg/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-30' }));
    const input = screen.getByLabelText('Weight on 2026-11-30 (kg)');
    expect(input).toHaveValue(81.65);
    await user.clear(input);
    await user.type(input, '81.2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockRecord).toHaveBeenCalledWith({ date: '2026-11-30', weight: 81.2, unit: 'kg' });
    await waitFor(() =>
      expect(rows()).toEqual([
        ['2026-11-30', '81.2 kg'],
        ['2026-11-25', '82 kg'],
      ]),
    );
  });

  it('leaves a weigh-in stored in the other unit alone when an edit saves it unchanged', async () => {
    const user = await openTab([{ date: '2026-11-30', weight: 180, unit: 'lbs' }], 'kg');
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-30' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Saving the 81.65 it was filled with would store 180.007 lbs in place of 180 lbs.
    expect(mockRecord).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Weight on 2026-11-30 (kg)')).not.toBeInTheDocument();
    expect(rows()).toEqual([['2026-11-30', '81.65 kg']]);

    // The same number written differently is unchanged too.
    await user.click(screen.getByRole('button', { name: 'Edit weigh-in of 2026-11-30' }));
    fireEvent.change(screen.getByLabelText('Weight on 2026-11-30 (kg)'), { target: { value: '81.650' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(mockRecord).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Weight on 2026-11-30 (kg)')).not.toBeInTheDocument();
  });
});

describe('HistoryTabs — Body weight, weigh-ins in notes (#1630)', () => {
  const mockScan = fetchBodyWeightNoteCandidates as jest.MockedFunction<typeof fetchBodyWeightNoteCandidates>;
  const mockSaveMany = recordBodyWeights as jest.MockedFunction<typeof recordBodyWeights>;
  const candidate = (
    date: string,
    weight: number,
    extra: Partial<BodyWeightNoteCandidate> = {},
  ): BodyWeightNoteCandidate => ({
    date,
    weight,
    unit: 'lbs',
    sources: [{ lift: 'Chin-up', note: String(weight) }],
    conflict: false,
    ...extra,
  });
  const CANDIDATES = [
    candidate('2025-12-09', 182.1),
    candidate('2025-12-18', 178.6, {
      sources: [
        { lift: 'Chin-up', note: '178.6' },
        { lift: 'Dip', note: '178.6' },
      ],
    }),
    candidate('2025-12-20', 179, { conflict: true }),
    candidate('2025-12-20', 180, { conflict: true }),
    candidate('2026-11-30', 180.5, { recorded: { date: '2026-11-30', weight: 81, unit: 'kg' } }),
  ];

  beforeEach(() => {
    mockScan.mockReset().mockResolvedValue(CANDIDATES);
    mockSaveMany.mockReset().mockResolvedValue(undefined);
    mockLog.mockReset();
  });

  async function scan() {
    const user = userEvent.setup();
    mockFetchWeighIns.mockResolvedValue([{ date: '2026-11-30', weight: 81, unit: 'kg' }]);
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await openMeasurements(user);
    await user.click(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));
    await screen.findByRole('table', { name: 'Weigh-ins found in your notes' });
    return user;
  }
  const box = (name: string) => screen.getByRole('checkbox', { name });

  it('ticks new dates, not a conflict or a date already recorded, and saves nothing yet', async () => {
    await scan();

    expect(box('Save 182.1 lbs for 2025-12-09')).toBeChecked();
    expect(box('Save 178.6 lbs for 2025-12-18')).toBeChecked();
    expect(box('Save 179 lbs for 2025-12-20')).not.toBeChecked();
    expect(box('Save 180 lbs for 2025-12-20')).not.toBeChecked();
    expect(box('Save 180.5 lbs for 2026-11-30')).not.toBeChecked();
    const found = screen.getByRole('table', { name: 'Weigh-ins found in your notes' });
    expect(within(found).getAllByText('Conflict: another weight on this date; only one can be saved')).toHaveLength(2);
    expect(within(found).getByText('Already recorded: 178.57 lbs; saving replaces it')).toBeInTheDocument();
    expect(within(found).getByText('Chin-up: 178.6; Dip: 178.6')).toBeInTheDocument();
    expect(mockSaveMany).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save 2 weigh-ins' })).toBeEnabled();
  });

  it('saves the ticked ones in one request and lists them', async () => {
    const user = await scan();
    // One weight per date: ticking one of a conflict unticks the other.
    await user.click(box('Save 179 lbs for 2025-12-20'));
    await user.click(box('Save 180 lbs for 2025-12-20'));
    expect(box('Save 179 lbs for 2025-12-20')).not.toBeChecked();
    // Each of the date's weights says which one is ticked (#3211 usability test).
    const found = screen.getByRole('table', { name: 'Weigh-ins found in your notes' });
    expect(within(found).getByText('Conflict: this is the weight saved for this date')).toBeInTheDocument();
    expect(within(found).getByText('Conflict: another weight on this date is ticked to save instead')).toBeInTheDocument();
    await user.click(box('Save 182.1 lbs for 2025-12-09'));
    await user.click(screen.getByRole('button', { name: 'Save 2 weigh-ins' }));

    expect(mockSaveMany).toHaveBeenCalledTimes(1);
    expect(mockSaveMany).toHaveBeenCalledWith([
      { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
      { date: '2025-12-20', weight: 180, unit: 'lbs' },
    ]);
    const outcome = await screen.findByText('Saved 2 weigh-ins: 178.6 lbs for 2025-12-18; 180 lbs for 2025-12-20.');
    await waitFor(() => expect(outcome).toHaveFocus());
    const list = screen.getByRole('table', { name: 'Weigh-ins, newest first' });
    expect(within(list).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
      '2026-11-30',
      '2025-12-20',
      '2025-12-18',
    ]);
  });

  // spec: requirement-252
  describe('after the weigh-ins failed to load (#2861)', () => {
    const EARLIER: BodyWeightResponse = { date: '2026-12-22', weight: 181, unit: 'lbs' };
    const listedDates = () =>
      within(screen.getByRole('table', { name: 'Weigh-ins, newest first' }))
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0].textContent);

    async function saveTwoAfterAFailedLoad() {
      const user = userEvent.setup();
      mockFetchWeighIns.mockRejectedValueOnce(new Error('401'));
      render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
      await user.click(screen.getByRole('tab', { name: 'Measurements' }));
      await screen.findByText(/^We couldn’t load your weigh-ins just now\./);
      await user.click(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));
      await screen.findByRole('table', { name: 'Weigh-ins found in your notes' });
      await user.click(screen.getByRole('button', { name: 'Save 2 weigh-ins' }));
      await screen.findByText(/^Saved 2 weigh-ins: /);
    }

    it('reads the whole list again after a save, so an earlier weigh-in is not left out', async () => {
      mockFetchWeighIns.mockResolvedValue([
        EARLIER,
        { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
        { date: '2025-12-09', weight: 182.1, unit: 'lbs' },
      ]);
      await saveTwoAfterAFailedLoad();

      await waitFor(() => expect(listedDates()).toEqual(['2026-12-22', '2025-12-18', '2025-12-09']));
      expect(mockFetchWeighIns).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/couldn’t load/)).not.toBeInTheDocument();
    });

    it('says the list shows only the saved ones when the read fails again', async () => {
      mockFetchWeighIns.mockRejectedValue(new Error('401'));
      await saveTwoAfterAFailedLoad();
      await waitFor(() => expect(mockFetchWeighIns).toHaveBeenCalledTimes(2));
      await weighInsRead().catch(() => undefined);

      expect(listedDates()).toEqual(['2025-12-18', '2025-12-09']);
      expect(
        screen.getByText(
          'We couldn’t load your earlier weigh-ins, so this list shows only the ones saved since. Refresh the page in a moment to see them all.',
        ),
      ).toHaveAttribute('role', 'status');
    });
  });

  it('says so when the notes hold none', async () => {
    mockScan.mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await openMeasurements(user);
    await user.click(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));

    expect(await screen.findByText(/No weigh-ins found in your notes/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Save \d+ weigh-in/ })).not.toBeInTheDocument();
  });

  it('reports a failed read or save and keeps the list to try again', async () => {
    mockScan.mockRejectedValueOnce(new Error('network'));
    const user = userEvent.setup();
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" />);
    await openMeasurements(user);
    await user.click(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reading your notes failed. Try again in a moment.');
    expect(mockLog).toHaveBeenCalledWith('fetchBodyWeightNoteCandidates', expect.any(Error));

    await user.click(screen.getByRole('button', { name: 'Find weigh-ins in my notes' }));
    mockSaveMany.mockRejectedValueOnce(new Error('network'));
    await user.click(await screen.findByRole('button', { name: 'Save 2 weigh-ins' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Saving the weigh-ins failed. Try again in a moment.');
    expect(mockLog).toHaveBeenCalledWith('recordBodyWeights', expect.any(Error), { count: 2 });
    expect(screen.getByRole('table', { name: 'Weigh-ins found in your notes' })).toBeInTheDocument();
    expect(screen.queryByText('No weigh-ins yet.')).toBeInTheDocument();
  });
});
