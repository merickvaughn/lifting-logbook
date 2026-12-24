import { render, screen } from '@testing-library/react';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import PhysiqueSettingsForm from './PhysiqueSettingsForm';

// Defaults that differ from core's real ones, so a hint typed into the copy can't pass (#2276).
jest.mock('@lifting-logbook/core', () => {
  const actual = jest.requireActual('@lifting-logbook/core');
  return {
    ...actual,
    DEFAULT_PHYSIQUE_SETTINGS: {
      ...actual.DEFAULT_PHYSIQUE_SETTINGS,
      leftRight: { enabled: true, thresholdPercent: 4 },
      change: { enabled: true, thresholdPercent: 2, windowMonths: 6 },
    },
  };
});
jest.mock('@/lib/client-api', () => ({ updatePhysiqueSettings: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-12-14' }));

it('builds the default hints from core’s defaults', () => {
  render(
    <PhysiqueSettingsForm initial={{ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null }} unit="lbs" />,
  );
  expect(screen.getByText(/^Default 4%: a tape measurement/)).toBeInTheDocument();
  expect(screen.getByText(/^Default 2% over 6 months, only while/)).toBeInTheDocument();
});
