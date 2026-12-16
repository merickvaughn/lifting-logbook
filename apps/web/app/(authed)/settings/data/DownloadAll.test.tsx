import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiClientError } from '@lifting-logbook/api-client';
import DownloadAll from './DownloadAll';
import { downloadDataExport } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

jest.mock('@/lib/client-api', () => ({ downloadDataExport: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const download = downloadDataExport as jest.Mock;

describe('Settings → Data', () => {
  const saved: { href: string; download: string }[] = [];
  let click: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    saved.length = 0;
    URL.createObjectURL = jest.fn(() => 'blob:export');
    URL.revokeObjectURL = jest.fn();
    click = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ href: this.href, download: this.download });
      });
  });

  afterEach(() => click.mockRestore());

  it('saves the archive under a dated name, then releases its URL once the browser has had time', async () => {
    const archive = new Blob(['zip']);
    download.mockResolvedValue(archive);
    const later = jest.spyOn(global, 'setTimeout');
    render(<DownloadAll />);

    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));
    // Busy but not disabled, so a browser keeps focus on it.
    const preparing = screen.getByRole('button', { name: 'Preparing…' });
    expect(preparing).toHaveAttribute('aria-disabled', 'true');
    expect(preparing).not.toBeDisabled();
    fireEvent.click(preparing);
    expect(download).toHaveBeenCalledTimes(1);

    await screen.findByRole('button', { name: 'Download my data' });
    expect(URL.createObjectURL).toHaveBeenCalledWith(archive);
    expect(saved).toEqual([
      {
        href: 'blob:export',
        download: expect.stringMatching(/^lifting-logbook-export-\d{4}-\d{2}-\d{2}\.zip$/),
      },
    ]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    const revoke = later.mock.calls.find(([, delay]) => delay === 40_000);
    later.mockRestore();
    (revoke![0] as () => void)();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export');
  });

  // #1869
  it('says the download finished, and clears that when another starts', async () => {
    download.mockResolvedValue(new Blob(['zip']));
    render(<DownloadAll />);

    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Your download has started: lifting-logbook-export-\d{4}-\d{2}-\d{2}\.zip\.$/,
      ),
    );
    download.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  // #1869: the other download may have finished by the time this is read.
  it('says in the past tense that another download was being prepared', async () => {
    download.mockRejectedValue(
      new ApiClientError('Your download is still being prepared. Please wait for it to finish.', 429),
    );
    render(<DownloadAll />);

    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Another download, perhaps in another tab, was still being prepared, so this one didn’t start. Check your downloads, or try again in a minute.',
    );
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('explains a download that timed out in its own words', async () => {
    download.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    render(<DownloadAll />);

    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Your download took too long');
  });

  it('shows and reports a failed download, and lets the user try again', async () => {
    const failure = new Error('Server said no');
    download.mockRejectedValue(failure);
    render(<DownloadAll />);

    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Server said no');
    expect(logClientError).toHaveBeenCalledWith('downloadDataExport', failure);
    expect(saved).toEqual([]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download my data' })).toBeEnabled());
  });

  it('says what the archive holds and links to import', () => {
    render(<DownloadAll />);

    expect(screen.getByRole('link', { name: 'Import' })).toHaveAttribute('href', '/import');
    for (const file of ['custom-lifts.csv', 'lift-records.csv', 'training-maxes.csv', 'strength-goals.csv', 'program-spec.csv', 'day-groups.csv', 'complexes.csv', 'groups.csv', 'equipment.csv']) {
      expect(screen.getByText(file)).toBeInTheDocument();
    }
    const [listed] = screen.getAllByText('logbook.json');
    expect(listed?.parentElement).toHaveTextContent('logbook.json is the complete record');
    expect(screen.getByText('custom-lifts.csv').parentElement).toHaveTextContent('Upload it first');
  });

  // #1531: no import reads supplements or focus blocks back, and the page says so.
  it('says supplements and focus blocks are not restored by importing', () => {
    render(<DownloadAll />);

    expect(screen.getByText(/Your supplements and focus blocks are only in/)).toHaveTextContent(
      "importing doesn't bring them back",
    );
  });
});
