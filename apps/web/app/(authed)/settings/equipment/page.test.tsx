import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import type { EquipmentItem } from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS } from '@lifting-logbook/types/values';
import { fetchEquipment } from '@/lib/api';
import { putEquipment } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import EquipmentSettingsPage from './page';

jest.mock('@/lib/api', () => ({ fetchEquipment: jest.fn() }));
jest.mock('@/lib/client-api', () => ({ putEquipment: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const mockPut = jest.mocked(putEquipment);

async function open(equipment: EquipmentItem[] | null) {
  jest.mocked(fetchEquipment).mockResolvedValue({ equipment });
  render((await EquipmentSettingsPage()) as ReactElement);
  return userEvent.setup();
}

const everything = () => screen.getByRole('radio', { name: 'I have everything' });
const some = () => screen.getByRole('radio', { name: 'Only what I tick' });
const item = (name: string) => screen.getByRole('checkbox', { name });
const save = () => screen.getByRole('button', { name: 'Save equipment' });

describe('Settings > Equipment (#2287)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPut.mockImplementation(async (body) => ({ equipment: body.equipment }));
  });

  it('opens on everything, with no checklist, when no list is saved', async () => {
    await open(null);
    expect(everything()).toBeChecked();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('opens on the checklist with nothing ticked when an empty list is saved', async () => {
    await open([]);
    expect(some()).toBeChecked();
    expect(screen.getByText(/^Nothing ticked: only lifts that need no equipment/)).toBeInTheDocument();
    for (const { label } of EQUIPMENT_ITEMS) expect(item(label)).not.toBeChecked();
  });

  it('saves what is ticked, in checklist order', async () => {
    const user = await open(null);
    await user.click(some());
    await user.click(item('Dumbbells'));
    await user.click(item('Barbell and plates'));
    expect(screen.getByText('2 of 16 ticked')).toBeInTheDocument();
    await user.click(save());
    expect(mockPut).toHaveBeenCalledWith({ equipment: ['barbell', 'dumbbells'] });
    expect(await screen.findByText('Saved: 2 items.')).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('takes no change while a save is in flight', async () => {
    let finish = () => {};
    mockPut.mockImplementation((body) => new Promise((resolve) => { finish = () => resolve({ equipment: body.equipment }); }));
    const user = await open(['rack']);
    await user.click(save());
    expect(everything()).toBeDisabled();
    expect(item('Dumbbells')).toBeDisabled();
    finish();
    expect(await screen.findByText('Saved: 1 item.')).toBeInTheDocument();
    expect(item('Dumbbells')).toBeEnabled();
  });

  it('clears the list by saving "I have everything", and keeps the ticks for a change of mind', async () => {
    const user = await open(['rack']);
    await user.click(everything());
    await user.click(save());
    expect(mockPut).toHaveBeenCalledWith({ equipment: null });
    expect(await screen.findByText('Saved: you have everything.')).toBeInTheDocument();

    await user.click(some());
    expect(item('Squat or power rack')).toBeChecked();
    expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();
  });

  it('selects and clears everything at once', async () => {
    const user = await open(['rack']);
    const all = item('Select all equipment');
    await user.click(all);
    expect(screen.getByText('16 of 16 ticked')).toBeInTheDocument();
    await user.click(all);
    await user.click(save());
    expect(mockPut).toHaveBeenCalledWith({ equipment: [] });
  });

  it('says what an item also covers', async () => {
    await open([]);
    expect(item('Adjustable bench')).toHaveAccessibleDescription('Also counts as a flat bench');
    expect(item('Dual cable or crossover')).toHaveAccessibleDescription('Also counts as a single cable stack');
    expect(item('Dumbbells')).not.toHaveAccessibleDescription();
  });

  it('says a failed save could not be confirmed, keeps the ticks and logs the error', async () => {
    const failure = new Error('API 503');
    mockPut.mockRejectedValue(failure);
    const user = await open(['rack']);
    await user.click(item('Dumbbells'));
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm your equipment was saved.');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(item('Dumbbells')).toBeChecked();
    expect(logClientError).toHaveBeenCalledWith('putEquipment', failure);
  });

  it('shows no form when the list could not be read, so a saved list is not overwritten', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(fetchEquipment).mockRejectedValue(new Error('API 503'));
    render((await EquipmentSettingsPage()) as ReactElement);
    expect(within(screen.getByRole('status')).getByText(/^We couldn’t load your equipment/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(error).toHaveBeenCalledWith('[EquipmentSettingsPage] equipment fetch failed', 'API 503');
    error.mockRestore();
  });
});
