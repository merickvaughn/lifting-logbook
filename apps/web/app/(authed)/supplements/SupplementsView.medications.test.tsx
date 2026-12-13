import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Medication } from '@lifting-logbook/types';
import { STACK } from '@/lib/__tests__/supplementsTestStack';
import SupplementsView from './SupplementsView';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({
  createMedication: jest.fn(),
  updateMedication: jest.fn(),
  deleteMedication: jest.fn(),
  updateSupplementItem: jest.fn(),
  fetchSupplementChanges: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

import { createMedication, deleteMedication, updateMedication } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

// Clearly labeled example medications, as in the mockup.
const ANTIBIOTIC: Medication = { id: 'm1', name: 'Example antibiotic', drugClass: 'quinolone-antibiotic' };
const THINNER: Medication = { id: 'm2', name: 'Example blood thinner', drugClass: 'anticoagulant' };

// The shared stack's magnesium and fish oil items, given the ingredients the rules read.
const INGREDIENTS: Record<string, { key: string; amount: number; unit: 'mg' }> = {
  mag: { key: 'magnesium', amount: 200, unit: 'mg' },
  'fish-oil': { key: 'epa+dha', amount: 1000, unit: 'mg' },
};
const stack = { ...STACK, items: STACK.items.map((i) => (INGREDIENTS[i.id] ? { ...i, ingredients: [INGREDIENTS[i.id]!] } : i)) };

beforeEach(() => jest.clearAllMocks());

describe('medication interaction flags (#1382)', () => {
  it('flags the affected rows only, and says nothing without a medication', () => {
    const { unmount } = render(<SupplementsView stack={stack} medications={[ANTIBIOTIC]} />);
    expect(within(screen.getByRole('button', { name: /Magnesium glycinate/ })).getByText(/May interact with Example antibiotic/)).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /Fish oil/ })).queryByText(/May interact/)).toBeNull();
    expect(within(screen.getByRole('button', { name: /Nutricost Pre-X/ })).queryByText(/May interact/)).toBeNull();
    unmount();

    render(<SupplementsView stack={stack} />);
    expect(screen.queryByText(/May interact/)).toBeNull();
  });

  it('shows the advice, its source and a pharmacist note in the detail panel', async () => {
    render(<SupplementsView stack={stack} medications={[THINNER]} />);
    await userEvent.click(screen.getByRole('button', { name: /Fish oil/ }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByRole('heading', { name: 'Medication interactions' })).toBeInTheDocument();
    expect(within(panel).getByText(/Example blood thinner\./)).toBeInTheDocument();
    expect(within(panel).getByText(/omega-3 can thin the blood/i)).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /NIH ODS: Omega-3/ })).toHaveAttribute('href', expect.stringContaining('ods.od.nih.gov'));
    expect(within(panel).getByText('Confirm with a pharmacist.')).toBeInTheDocument();
  });

  it('leaves the panel without the section for an unaffected item', async () => {
    render(<SupplementsView stack={stack} medications={[THINNER]} />);
    await userEvent.click(screen.getByRole('button', { name: /Magnesium glycinate/ }));
    expect(screen.queryByRole('heading', { name: 'Medication interactions' })).toBeNull();
  });
});

describe('Medications dialog', () => {
  const open = async (medications: Medication[]) => {
    render(<SupplementsView stack={stack} medications={medications} />);
    await userEvent.click(screen.getByRole('button', { name: 'Medications' }));
    return screen.getByRole('dialog', { name: 'Medications' });
  };

  it('adds a medication with its class, then refreshes the page', async () => {
    (createMedication as jest.Mock).mockResolvedValue({ ...THINNER });
    const dialog = await open([]);
    expect(within(dialog).getByText('No medications yet.')).toBeInTheDocument();
    const name = within(dialog).getByLabelText('Name');
    await userEvent.click(name);
    await userEvent.paste('Example blood thinner');
    await userEvent.selectOptions(within(dialog).getByLabelText('Drug class'), 'anticoagulant');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add medication' }));
    expect(createMedication).toHaveBeenCalledWith({ name: 'Example blood thinner', drugClass: 'anticoagulant' });
    expect(refresh).toHaveBeenCalled();
  });

  it('renames a medication and removes another', async () => {
    (updateMedication as jest.Mock).mockResolvedValue(ANTIBIOTIC);
    (deleteMedication as jest.Mock).mockResolvedValue(undefined);
    const dialog = await open([ANTIBIOTIC, THINNER]);
    await userEvent.selectOptions(within(dialog).getByLabelText('Drug class of Example antibiotic'), 'other');
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Save' })[0]);
    expect(updateMedication).toHaveBeenCalledWith('m1', { name: 'Example antibiotic', drugClass: 'other' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Example blood thinner' }));
    expect(deleteMedication).toHaveBeenCalledWith('m2');
  });

  it('reports a failed write and keeps the dialog open', async () => {
    const err = new Error('boom');
    (deleteMedication as jest.Mock).mockRejectedValue(err);
    const dialog = await open([ANTIBIOTIC]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Example antibiotic' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Couldn’t save that change');
    expect(logClientError).toHaveBeenCalledWith('medications.delete', err, { id: 'm1' });
    expect(refresh).not.toHaveBeenCalled();
  });
});
