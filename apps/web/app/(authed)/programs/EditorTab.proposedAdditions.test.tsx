import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProposedAdditionResponse } from '@lifting-logbook/types';
import { fetchProposedAdditions } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import EditorTab from './EditorTab';

jest.mock('./ProgramEditor', () => ({ __esModule: true, default: () => <p>editor</p> }));
jest.mock('./actions', () => ({ fetchCustomProgram: jest.fn(), deleteCustomProgram: jest.fn() }));
jest.mock('@/lib/client-api', () => ({ fetchProposedAdditions: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const entry = (over: Partial<ProposedAdditionResponse>): ProposedAdditionResponse => ({
  id: 'e', lift: 'Face Pull', liftName: 'Face Pull', programId: null, day: null, note: null,
  createdAt: '2026-12-01T00:00:00Z', ...over,
});

function renderTab() {
  render(
    <EditorTab
      activeProgram={null}
      defaultWeightIncrement={null}
      customPrograms={[
        { id: 'p1', name: 'LG_Modified', description: null, baseTemplate: null, createdAt: '' },
        { id: 'p2', name: 'Summer Block', description: null, baseTemplate: null, createdAt: '' },
      ]}
      complexes={[]}
      volumeInputs={{} as never}
      onProgramSaved={jest.fn()}
    />,
  );
}

// spec: requirement-268
describe('EditorTab — proposed additions under each program (#2854)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('lists, read-only, the entries naming each program under its name', async () => {
    jest.mocked(fetchProposedAdditions).mockResolvedValue([
      entry({ id: 'a', lift: 'Upright Row', liftName: 'Upright Row' }),
      entry({ id: 'b', lift: 'Face Pull', liftName: 'Face Pull', programId: 'p1', day: 2, note: 'light' }),
      entry({ id: 'c', lift: 'Spider Curl', liftName: 'Spider Curl', programId: 'p1', day: 1 }),
    ]);
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: 'Edit Custom' }));

    const list = await screen.findByRole('list', { name: 'Proposed additions for LG_Modified' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Spider Curl, Day 1',
      'Face Pull, Day 2 (light)',
    ]);
    // Nothing to edit here, and a program no entry names lists nothing.
    expect(within(list).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Proposed additions for Summer Block' })).not.toBeInTheDocument();
    expect(screen.queryByText('Upright Row')).not.toBeInTheDocument();
  });

  it('leaves the lists out and logs when the list can’t be read', async () => {
    const failure = new Error('network down');
    jest.mocked(fetchProposedAdditions).mockRejectedValue(failure);
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: 'Edit Custom' }));
    expect(await screen.findByText('LG_Modified')).toBeInTheDocument();
    // Wait for the failed read to settle before checking that no list shows.
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('fetchProposedAdditions', failure));
    expect(screen.queryByRole('list', { name: /Proposed additions for/ })).not.toBeInTheDocument();
  });
});
