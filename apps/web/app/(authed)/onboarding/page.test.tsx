import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';

jest.mock('@/lib/api', () => ({
  fetchEquipment: jest.fn(),
  fetchLiftCatalog: jest.fn(),
  fetchMacrocycleDashboard: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
}));

jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

// Stub the client flow so the test isolates the page's catalog-fetch fallback.
// It echoes the resolved catalog so we can assert what the page passed down.
jest.mock('./OnboardingFlow', () => ({
  OnboardingFlow: ({ catalog, equipment }: { catalog: string[]; equipment: string[] | null | undefined }) => (
    <div data-catalog={JSON.stringify(catalog)} data-equipment={equipment === undefined ? 'left out' : JSON.stringify(equipment)}>
      onboarding-flow
    </div>
  ),
}));

import { fetchEquipment, fetchLiftCatalog, fetchMacrocycleDashboard, fetchTrainingMaxes } from '@/lib/api';
import OnboardingPage from './page';
import { DEFAULT_LIFTS } from '@lifting-logbook/view-models/onboarding';

const mockedFetch = fetchLiftCatalog as unknown as jest.Mock;
const mockedFetchDashboard = fetchMacrocycleDashboard as unknown as jest.Mock;
const mockedFetchMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockedFetchEquipment = jest.mocked(fetchEquipment);

beforeEach(() => {
  mockedFetchEquipment.mockResolvedValue({ equipment: null });
});

describe('OnboardingPage — saved equipment (#2287)', () => {
  beforeEach(() => {
    mockedFetchDashboard.mockResolvedValue(null);
    mockedFetchMaxes.mockResolvedValue([]);
    mockedFetch.mockResolvedValue(['Squat']);
  });

  it.each([
    ['a saved list', ['rack' as const], '[&quot;rack&quot;]'],
    ['an empty list', [], '[]'],
    ['no saved list', null, 'null'],
  ])('hands the flow %s', async (_name, equipment, shown) => {
    mockedFetchEquipment.mockResolvedValue({ equipment });
    expect(renderToStaticMarkup((await OnboardingPage()) as ReactElement)).toContain(`data-equipment="${shown}"`);
  });

  it('leaves out the step when the list cannot be read, and logs why', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockedFetchEquipment.mockRejectedValue(new Error('API down'));
    expect(renderToStaticMarkup((await OnboardingPage()) as ReactElement)).toContain('data-equipment="left out"');
    expect(errSpy).toHaveBeenCalledWith(
      'OnboardingPage: equipment fetch failed, leaving out the equipment step',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

describe('OnboardingPage — existing-macrocycle guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedFetchMaxes.mockResolvedValue([]);
  });

  it('redirects to /macrocycle/1 when a macrocycle already exists', async () => {
    mockedFetchDashboard.mockResolvedValue({ macrocycleNum: 1, program: '5-3-1' });

    await expect(OnboardingPage()).rejects.toThrow('REDIRECT:/macrocycle/1');
  });

  it('redirects to /macrocycle/3 matching the existing macrocycleNum', async () => {
    mockedFetchDashboard.mockResolvedValue({ macrocycleNum: 3, program: '5-3-1' });

    await expect(OnboardingPage()).rejects.toThrow('REDIRECT:/macrocycle/3');
  });
});

// #1550: onboarding writes new training maxes, so a lifter who already has them starts the next
// macrocycle from /macrocycle instead.
describe('OnboardingPage — stored training maxes guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedFetchDashboard.mockResolvedValue(null);
  });

  it('redirects to /macrocycle when training maxes exist but no macrocycle is current', async () => {
    mockedFetchMaxes.mockResolvedValue([{ lift: 'Squat', weight: 300, unit: 'lbs', dateUpdated: '2026-11-01' }]);

    await expect(OnboardingPage()).rejects.toThrow('REDIRECT:/macrocycle');
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('redirects to /macrocycle when the dashboard check throws and training maxes exist', async () => {
    mockedFetchDashboard.mockRejectedValue(new Error('API down'));
    mockedFetchMaxes.mockResolvedValue([{ lift: 'Squat', weight: 300, unit: 'lbs', dateUpdated: '2026-11-01' }]);

    await expect(OnboardingPage()).rejects.toThrow('REDIRECT:/macrocycle');
  });

  it('throws rather than render the flow when the training maxes cannot be read', async () => {
    mockedFetchMaxes.mockRejectedValue(new Error('API 500'));

    await expect(OnboardingPage()).rejects.toThrow('API 500');
  });
});

describe('OnboardingPage — catalog fetch fallback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // No existing macrocycle and no training maxes — proceed to render the onboarding flow.
    mockedFetchDashboard.mockResolvedValue(null);
    mockedFetchMaxes.mockResolvedValue([]);
  });

  it('passes the fetched catalog to the flow on success', async () => {
    const fetched = ['Squat', 'Bench Press', 'My Custom Lift'];
    mockedFetch.mockResolvedValue(fetched);

    const element = (await OnboardingPage()) as ReactElement;
    const html = renderToStaticMarkup(element);

    expect(html).toContain('onboarding-flow');
    // Data-level assertion: the real fetched catalog — including the custom
    // lift that no fallback would produce — reached the flow.
    expect(html).toContain('My Custom Lift');
  });

  it('falls back to the full built-in PICKER_LIFT_NAMES when the fetch fails', async () => {
    mockedFetch.mockRejectedValue(new Error('API down'));
    // Silence the intentional error log this path emits.
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const element = (await OnboardingPage()) as ReactElement;
    const html = renderToStaticMarkup(element);

    expect(html).toContain('onboarding-flow');

    // The fallback must be the full built-in catalog, NOT the three seeded
    // DEFAULT_LIFTS. Overhead Press is in PICKER_LIFT_NAMES but not DEFAULT_LIFTS, so
    // its presence proves the picker stays searchable when the API is down (#458).
    const overheadInDefaults = (DEFAULT_LIFTS as readonly string[]).includes('Overhead Press');
    expect(overheadInDefaults).toBe(false);
    expect(PICKER_LIFT_NAMES).toContain('Overhead Press');
    expect(html).toContain('Overhead Press');
    // A catalog lift outside the presets is there too (#2117).
    expect(html).toContain('Clean and Press');

    // The catalog handed down is exactly the built-in list. Parse the echoed
    // attribute rather than matching React's escaped serialization, so the
    // assertion tracks the data contract instead of the renderer's escaping rules.
    const encoded = html.match(/data-catalog="([^"]*)"/)?.[1];
    if (encoded === undefined) throw new Error('data-catalog attribute not found in rendered output');
    // Farmer's Carry joined the list in #2117, so the apostrophe's escape is undone too.
    const passedCatalog = JSON.parse(encoded.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&'));
    expect(passedCatalog).toEqual([...PICKER_LIFT_NAMES]);

    // The failure is surfaced, not silently swallowed.
    expect(errSpy).toHaveBeenCalledWith(
      'OnboardingPage: lift catalog fetch failed, falling back to built-in PICKER_LIFT_NAMES',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('still renders the flow when the dashboard check itself throws (API unavailable)', async () => {
    mockedFetchDashboard.mockRejectedValue(new Error('API down'));
    const fetched = ['Squat'];
    mockedFetch.mockResolvedValue(fetched);

    const element = (await OnboardingPage()) as ReactElement;
    const html = renderToStaticMarkup(element);

    expect(html).toContain('onboarding-flow');
  });
});
