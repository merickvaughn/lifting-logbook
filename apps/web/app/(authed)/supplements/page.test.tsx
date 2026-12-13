import { render, screen } from '@testing-library/react';
import { STACK } from '@/lib/__tests__/supplementsTestStack';

jest.mock('@/lib/api', () => ({ fetchSupplements: jest.fn(), fetchMedications: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/client-api', () => ({
  updateSupplementItem: jest.fn(),
  fetchSupplementChanges: jest.fn().mockResolvedValue([]),
  fetchSupplementsAsOf: jest.fn().mockResolvedValue({ items: [], dayTypes: [], firstChangeDate: null, anomalies: [] }),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { fetchMedications, fetchSupplements } from '@/lib/api';
import { fetchSupplementsAsOf } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import SupplementsPage from './page';

const page = (search: { history?: string | string[] } = {}) => SupplementsPage({ searchParams: Promise.resolve(search) });

beforeEach(() => {
  jest.clearAllMocks();
  (fetchMedications as jest.Mock).mockResolvedValue({ medications: [] });
});

describe('SupplementsPage', () => {
  it('renders the stack when the fetch succeeds', async () => {
    (fetchSupplements as jest.Mock).mockResolvedValue(STACK);
    render(await page());
    expect(screen.queryByText(/medication interaction flags aren’t shown/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'What I’m on' })).toBeInTheDocument();
    // Data-level: a fallback could not produce the lifter's own items.
    expect(screen.getByRole('button', { name: /Nutricost Pre-X/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('renders an error state, and reports it on the server and through logClientError, when the fetch fails', async () => {
    const serverLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Error('API 500 Internal Server Error for /supplements');
    (fetchSupplements as jest.Mock).mockRejectedValue(err);
    render(await page());
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load your supplements');
    expect(screen.queryByRole('button', { name: /Nutricost Pre-X/ })).toBeNull();
    expect(serverLog).toHaveBeenCalledWith('[SupplementsPage] supplements fetch failed', err);
    expect(logClientError).toHaveBeenCalledWith('supplements.load', expect.objectContaining({ message: 'API 500 Internal Server Error for /supplements' }));
    serverLog.mockRestore();
  });

  it('passes the lifter\'s medications to the page, so an interaction is flagged (#1382)', async () => {
    (fetchSupplements as jest.Mock).mockResolvedValue({
      ...STACK,
      items: STACK.items.map((i) => (i.id === 'mag' ? { ...i, ingredients: [{ key: 'magnesium', amount: 200, unit: 'mg' }] } : i)),
    });
    (fetchMedications as jest.Mock).mockResolvedValue({
      medications: [{ id: 'm1', name: 'Example antibiotic', drugClass: 'quinolone-antibiotic' }],
    });
    render(await page());
    expect(screen.getByText(/May interact with Example antibiotic/)).toBeInTheDocument();
  });

  // The medications fetch falls back to none, so the page still shows the stack: data-level, the
  // stack renders and no flag appears; the failure is logged on the server.
  it('shows the stack without flags, and logs, when the medications fetch fails', async () => {
    const serverLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Error('API 500 for /medications');
    (fetchSupplements as jest.Mock).mockResolvedValue(STACK);
    (fetchMedications as jest.Mock).mockRejectedValue(err);
    render(await page());
    expect(screen.getByRole('button', { name: /Nutricost Pre-X/ })).toBeInTheDocument();
    expect(screen.queryByText(/May interact/)).toBeNull();
    // Flags are safety information, so their absence is said, not silent.
    expect(screen.getByRole('status')).toHaveTextContent('medication interaction flags aren’t shown');
    expect(serverLog).toHaveBeenCalledWith('[SupplementsPage] medications fetch failed', err);
    serverLog.mockRestore();
  });

  it('opens History at the date a Lift History link gives', async () => {
    (fetchSupplements as jest.Mock).mockResolvedValue(STACK);
    render(await page({ history: '2026-06-01' }));
    expect(screen.getByRole('dialog', { name: 'Supplement history' })).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveValue('2026-06-01');
    expect(fetchSupplementsAsOf).toHaveBeenCalledWith('2026-06-01');
    expect(await screen.findByText('No changes yet.')).toBeInTheDocument();
  });

  it.each([['06/01/2026'], ['2026-02-30'], [['2026-06-01', '2026-06-02']]])('opens no dialog for a history value of %p', async (history) => {
    (fetchSupplements as jest.Mock).mockResolvedValue(STACK);
    render(await page({ history }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchSupplementsAsOf).not.toHaveBeenCalled();
  });
});
