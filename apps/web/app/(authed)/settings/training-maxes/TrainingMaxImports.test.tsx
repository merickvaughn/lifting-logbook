import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { undoImport } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { localDateTime } from '@lifting-logbook/view-models/trainingMaxes';
import TrainingMaxImports, { TrainingMaxImportsLink } from './TrainingMaxImports';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({ undoImport: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-11-22' }));
// A time only the view-model could give, so a test can tell the list shows the label's local time
// and not one it formats itself: a UTC runner prints the same text for both (#3302 review).
let mockWhen: string | null = null;
jest.mock('@lifting-logbook/view-models/trainingMaxes', () => {
  const actual = jest.requireActual('@lifting-logbook/view-models/trainingMaxes');
  return {
    ...actual,
    trainingMaxImportLabel: (...args: Parameters<typeof actual.trainingMaxImportLabel>) => {
      const label = actual.trainingMaxImportLabel(...args);
      return mockWhen === null ? label : { ...label, when: mockWhen, undoLabel: `${label.undoLabelUntimed}, ${mockWhen}` };
    },
  };
});
const mockUndo = undoImport as jest.MockedFunction<typeof undoImport>;
const mockLog = logClientError as jest.MockedFunction<typeof logClientError>;

const NEWER: TrainingMaxImportBatchSummary = {
  id: 'tm-new',
  program: '5-3-1',
  createdAt: '2026-11-21T18:04:09.000Z',
  lifts: ['Squat', 'Bench Press'],
};
const OLDER: TrainingMaxImportBatchSummary = { id: 'tm-old', program: '5-3-1', createdAt: '2026-11-20T09:30:00.000Z', lifts: ['Deadlift'] };
const props = { programName: '5/3/1', customLifts: [] };
const NEWER_UNDO = `Undo the import of Bench Press and Squat into 5/3/1, ${localDateTime(NEWER.createdAt)}`;
const OLDER_UNDO = `Undo the import of Deadlift into 5/3/1, ${localDateTime(OLDER.createdAt)}`;

describe('TrainingMaxImports (#1405)', () => {
  beforeEach(() => {
    mockUndo.mockReset();
    mockLog.mockReset();
    refresh.mockReset();
  });

  it('renders nothing when there is no import to undo', () => {
    const { container } = render(<TrainingMaxImports {...props} imports={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each import with its own Undo', () => {
    render(<TrainingMaxImports {...props} imports={[NEWER, OLDER]} />);
    expect(screen.getByRole('heading', { name: 'Imported training maxes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: NEWER_UNDO })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: OLDER_UNDO })).toBeInTheDocument();
  });

  // spec: requirement-365
  it('names each import by its program and lifts, with an evening import at its local time and no UTC (#3302, #3461)', () => {
    // 01:27 UTC on 30 December is the evening of 29 December west of UTC. localDateTime's own
    // child-process test pins the zones (packages/view-models/src/localDateTime.timezone.test.ts);
    // this checks the list shows that local time, not the UTC one it used to.
    const evening = { ...NEWER, createdAt: '2026-12-30T01:27:00.000Z' };
    const custom = { ...OLDER, lifts: ['custom-1', 'Squat', 'Deadlift', 'Bench Press'] };
    render(
      <TrainingMaxImports programName="5/3/1" customLifts={[{ id: 'custom-1', name: 'Zercher Squat' }]} imports={[evening, custom]} />,
    );
    expect(screen.getByText('Bench Press and Squat into 5/3/1')).toBeInTheDocument();
    expect(screen.getByText('Bench Press, Deadlift, Squat and 1 more into 5/3/1')).toBeInTheDocument();
    const time = screen.getByText(localDateTime(evening.createdAt));
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('dateTime', evening.createdAt);
    expect(screen.queryByText(/UTC/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Import of/)).not.toBeInTheDocument();
  });

  // spec: requirement-365
  it("shows the label's local time, not a time of its own, in the list and the Undo's name (#3302)", () => {
    mockWhen = 'the lifter’s local time';
    try {
      render(<TrainingMaxImports {...props} imports={[OLDER]} />);
      expect(screen.getByText('the lifter’s local time').tagName).toBe('TIME');
      expect(
        screen.getByRole('button', { name: 'Undo the import of Deadlift into 5/3/1, the lifter’s local time' }),
      ).toBeInTheDocument();
    } finally {
      mockWhen = null;
    }
  });

  it('renders no time on the server, whose zone isn’t the lifter’s, so hydration matches (#3302)', () => {
    mockWhen = 'the lifter’s local time';
    try {
      const html = renderToString(<TrainingMaxImports {...props} imports={[OLDER]} />);
      expect(html).toMatch(/<time [^>]*><\/time>/);
      expect(html).not.toContain('the lifter’s local time');
      expect(html).toContain('aria-label="Undo the import of Deadlift into 5/3/1"');
    } finally {
      mockWhen = null;
    }
  });

  it("asks first, then undoes the batch by its program and ID and shows the restored count", async () => {
    const user = userEvent.setup();
    mockUndo.mockResolvedValue({ batchId: 'tm-old', restored: 10, removed: 0, skipped: 0, flagged: [] });
    render(<TrainingMaxImports {...props} imports={[NEWER, OLDER]} />);

    // Newest first, and the question names the import it undoes (usability run, #3302).
    expect(screen.getByText(/^Newest first\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: OLDER_UNDO }));
    expect(mockUndo).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Undo import' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Undo import' })).toHaveAccessibleDescription('Undo the import of Deadlift into 5/3/1?');
    await user.click(screen.getByRole('button', { name: 'Undo import' }));

    expect(await screen.findByText('Undo complete: 10 restored.')).toHaveFocus();
    expect(mockUndo).toHaveBeenCalledWith('5-3-1', 'tm-old', '2026-11-22');
    expect(refresh).toHaveBeenCalled();
  });

  it('shows what was skipped and flagged', async () => {
    const user = userEvent.setup();
    mockUndo.mockResolvedValue({
      batchId: 'tm-new',
      restored: 1,
      removed: 0,
      skipped: 1,
      flagged: [{ key: 'bench-press', reason: 'weight modified after import (expected 185, found 190)' }],
    });
    render(<TrainingMaxImports {...props} imports={[NEWER]} />);

    await user.click(screen.getByRole('button', { name: NEWER_UNDO }));
    await user.click(screen.getByRole('button', { name: 'Undo import' }));

    expect(await screen.findByText('Undo complete: 1 restored, 1 skipped, 1 flagged.')).toBeInTheDocument();
  });

  it('does nothing on Cancel, returning focus to the Undo button', async () => {
    const user = userEvent.setup();
    render(<TrainingMaxImports {...props} imports={[NEWER]} />);

    await user.click(screen.getByRole('button', { name: NEWER_UNDO }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(mockUndo).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: NEWER_UNDO })).toHaveFocus();
  });

  it('runs one undo at a time', async () => {
    const user = userEvent.setup();
    let finish: (value: { batchId: string; restored: number; removed: number; skipped: number; flagged: [] }) => void = () => {};
    mockUndo.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<TrainingMaxImports {...props} imports={[NEWER, OLDER]} />);

    await user.click(screen.getByRole('button', { name: NEWER_UNDO }));
    await user.click(screen.getByRole('button', { name: 'Undo import' }));

    expect(screen.getByRole('button', { name: OLDER_UNDO })).toBeDisabled();
    finish({ batchId: 'tm-new', restored: 1, removed: 0, skipped: 0, flagged: [] });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: OLDER_UNDO })).toBeEnabled(),
    );
  });

  it('shows and reports a failed undo', async () => {
    const user = userEvent.setup();
    const failure = new Error('Undo import failed (HTTP 500)');
    mockUndo.mockRejectedValue(failure);
    render(<TrainingMaxImports {...props} imports={[NEWER]} />);

    await user.click(screen.getByRole('button', { name: NEWER_UNDO }));
    await user.click(screen.getByRole('button', { name: 'Undo import' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Undo import failed (HTTP 500)');
    expect(mockLog).toHaveBeenCalledWith('undoImport', failure, { programId: '5-3-1', batchId: 'tm-new' });
    expect(refresh).not.toHaveBeenCalled();
    // The confirm button was disabled while the undo ran; focus comes back to it for a retry.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo import' })).toHaveFocus());
  });

  it('says Undo is unavailable when the list could not be read', () => {
    render(<TrainingMaxImports {...props} imports={[]} failed />);
    expect(screen.getByRole('heading', { name: 'Imported training maxes' })).toBeInTheDocument();
    expect(screen.getByText(/Undoing a training-max import isn’t available right now/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('announces the outcome in a status region mounted before it appears', async () => {
    const user = userEvent.setup();
    mockUndo.mockResolvedValue({ batchId: 'tm-new', restored: 2, removed: 0, skipped: 0, flagged: [] });
    render(<TrainingMaxImports {...props} imports={[NEWER]} />);
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await user.click(screen.getByRole('button', { name: NEWER_UNDO }));
    await user.click(screen.getByRole('button', { name: 'Undo import' }));

    await waitFor(() => expect(status).toHaveTextContent('Undo complete: 2 restored.'));
  });
});

describe('TrainingMaxImportsLink (#3302)', () => {
  it('links to the imports heading, naming how many there are', () => {
    const { rerender } = render(<TrainingMaxImportsLink count={1} />);
    expect(screen.getByRole('link', { name: 'Undo your training-max import' })).toHaveAttribute(
      'href',
      '#training-max-imports-heading',
    );
    rerender(<TrainingMaxImportsLink count={3} />);
    expect(screen.getByRole('link', { name: 'Undo one of your 3 training-max imports' })).toBeInTheDocument();
  });

  it('is not shown when there is no import', () => {
    const { container } = render(<TrainingMaxImportsLink count={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});
