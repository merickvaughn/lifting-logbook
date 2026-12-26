import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import { fetchPhysiqueSettings } from '@/lib/api';
import PhysiqueSettingsPage from './page';

jest.mock('@/lib/api', () => ({ fetchPhysiqueSettings: jest.fn() }));
jest.mock('@/lib/client-api', () => ({ updatePhysiqueSettings: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/preferences', () => ({ getPreferredUnit: jest.fn().mockResolvedValue('kg') }));

describe('Settings > Physique page (#2276)', () => {
  it('opens the form on the stored settings, age and maintenance range (#2874)', async () => {
    jest.mocked(fetchPhysiqueSettings).mockResolvedValue({
      age: 41,
      ageSetOn: '2026-12-01',
      settings: DEFAULT_PHYSIQUE_SETTINGS,
      maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' },
    });
    render((await PhysiqueSettingsPage()) as ReactElement);
    expect(screen.getByRole('spinbutton', { name: 'Age, whole years' })).toHaveValue(41);
    expect(screen.getByRole('checkbox', { name: 'Compare left and right' })).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: 'Bottom, pounds' })).toHaveValue(160);
    expect(screen.getByRole('spinbutton', { name: 'Top, pounds' })).toHaveValue(175);
    // The stored range's unit, not the preferred kg.
    expect(screen.getByRole('combobox', { name: 'Maintenance range unit' })).toHaveValue('lbs');
  });

  it('starts a range not yet set in the lifter’s weight unit (#2874)', async () => {
    jest.mocked(fetchPhysiqueSettings).mockResolvedValue({ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null });
    render((await PhysiqueSettingsPage()) as ReactElement);
    expect(screen.getByRole('combobox', { name: 'Maintenance range unit' })).toHaveValue('kg');
    expect(screen.getByRole('spinbutton', { name: 'Bottom, kilograms' })).toHaveValue(null);
  });

  it('says so when the settings could not be read, logging the error message only', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(fetchPhysiqueSettings).mockRejectedValue(new Error('API 503'));
    render((await PhysiqueSettingsPage()) as ReactElement);
    expect(screen.getByRole('status')).toHaveTextContent('We couldn’t load your Physique settings just now.');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(error).toHaveBeenCalledWith('[PhysiqueSettingsPage] physique settings fetch failed', 'API 503');
    error.mockRestore();
  });
});
