import { render, screen } from '@testing-library/react';
import { makeBlock } from '@lifting-logbook/view-models/test-support/focusBlockFixture';

jest.mock('@/lib/client-api', () => ({ fetchFocusBlocks: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

import { fetchFocusBlocks } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import FocusWorkLink from './FocusWorkLink';

const fetchBlocks = fetchFocusBlocks as jest.MockedFunction<typeof fetchFocusBlocks>;

// The program page's link to the Focus page names what it's for (#2560).
describe('FocusWorkLink', () => {
  it('says it edits the blocks once the lifter has one running', async () => {
    fetchBlocks.mockResolvedValue([makeBlock({ status: 'active' })]);
    render(<FocusWorkLink />);
    expect(await screen.findByRole('link', { name: 'Edit focus blocks' })).toHaveAttribute('href', '/programs/focus');
  });

  it('says it edits the blocks when one is only queued', async () => {
    fetchBlocks.mockResolvedValue([makeBlock({ status: 'queued' })]);
    render(<FocusWorkLink />);
    expect(await screen.findByRole('link', { name: 'Edit focus blocks' })).toBeInTheDocument();
  });

  it('still says it sets focus work up with no blocks', async () => {
    fetchBlocks.mockResolvedValue([]);
    render(<FocusWorkLink />);
    await screen.findByRole('link', { name: 'Set up focus work' });
    expect(fetchBlocks).toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Edit focus blocks' })).not.toBeInTheDocument();
  });

  it('says it sets focus work up when every block has ended', async () => {
    fetchBlocks.mockResolvedValue([makeBlock({ status: 'ended' })]);
    render(<FocusWorkLink />);
    // Wait for the read to settle before checking the wording didn't change.
    await screen.findByRole('link');
    await Promise.resolve();
    expect(screen.getByRole('link')).toHaveTextContent('Set up focus work');
  });

  it('keeps the setup wording and reports it when the blocks fail to load', async () => {
    const failure = new Error('down');
    fetchBlocks.mockRejectedValue(failure);
    render(<FocusWorkLink />);
    await screen.findByRole('link', { name: 'Set up focus work' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(logClientError).toHaveBeenCalledWith('fetchFocusBlocks', failure, { on: 'program page' });
  });
});
