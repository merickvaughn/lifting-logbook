import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import type { PhysiqueSettingsResponse, UpdatePhysiqueSettingsRequest } from '@lifting-logbook/types';
import { fetchPhysique } from '@/lib/api';
import { updatePhysiqueSettings } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import PhysiquePage from '../../physique/page';
import { physiqueFixture } from '../../physique/physiqueFixture';
import PhysiqueSettingsForm from './PhysiqueSettingsForm';

jest.mock('@/lib/client-api', () => ({ updatePhysiqueSettings: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-12-14' }));
jest.mock('@/lib/api', () => ({ fetchPhysique: jest.fn() }));
jest.mock('@/lib/preferences', () => ({ getPreferredLengthUnit: jest.fn().mockResolvedValue('cm') }));
jest.mock('@/lib/userToday', () => ({ getUserToday: jest.fn().mockResolvedValue('2026-12-14') }));

const mockUpdate = jest.mocked(updatePhysiqueSettings);

/** A deep copy (jsdom has no structuredClone). */
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const DEFAULTS: PhysiqueSettingsResponse = { age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null };

/** The settings the fake API holds: PATCH writes them, and GET /physique runs its checks with them. */
let stored: PhysiqueSettingsResponse;

beforeEach(() => {
  stored = clone(DEFAULTS);
  mockUpdate.mockReset().mockImplementation(async (body: UpdatePhysiqueSettingsRequest, today: string) => {
    if (body.age !== undefined) stored = { ...stored, age: body.age, ageSetOn: body.age === null ? null : today };
    if (body.maintenanceRange !== undefined) stored = { ...stored, maintenanceRange: body.maintenanceRange };
    if (body.settings !== undefined) {
      stored = { ...stored, settings: body.settings === null ? DEFAULT_PHYSIQUE_SETTINGS : { ...DEFAULT_PHYSIQUE_SETTINGS, ...body.settings } };
    }
    return clone(stored);
  });
  jest.mocked(fetchPhysique).mockImplementation(async () => physiqueFixture({ settings: stored.settings }));
  jest.mocked(logClientError).mockReset();
});

function renderForm(initial: PhysiqueSettingsResponse = DEFAULTS) {
  const user = userEvent.setup();
  render(<PhysiqueSettingsForm initial={initial} unit="lbs" />);
  return user;
}

const group = (name: string) => screen.getByRole('group', { name });
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Save Physique settings' }));

async function physiqueFindingTitles(): Promise<string[]> {
  cleanup();
  render((await PhysiquePage()) as ReactElement);
  return within(screen.getByRole('region', { name: 'Findings' }))
    .queryAllByRole('heading', { level: 3 })
    .filter((h) => h.textContent?.match(/^\d+\./))
    .map((h) => h.textContent ?? '');
}

describe('PhysiqueSettingsForm (#2276)', () => {
  it('changing a Physique setting changes the page’s findings', async () => {
    expect(await physiqueFindingTitles()).toEqual([
      '1. Forearm, leftLeft and right',
      '2. Upper arm, leftLeft and right',
      '3. ThighChange over time',
    ]);

    cleanup();
    let user = renderForm(clone(stored));
    const threshold = within(group('Left and right')).getByRole('spinbutton', { name: /Flag a difference above/ });
    await user.clear(threshold);
    await user.type(threshold, '1');
    await save(user);
    await screen.findByText('Saved your Physique settings.');
    // The calves, 1.6% apart, now pass the threshold.
    expect(await physiqueFindingTitles()).toEqual([
      '1. Forearm, leftLeft and right',
      '2. Upper arm, leftLeft and right',
      '3. Calf, leftLeft and right',
      '4. ThighChange over time',
    ]);

    // Turning a check off takes its findings away.
    cleanup();
    user = renderForm(clone(stored));
    await user.click(within(group('Change over time')).getByRole('checkbox', { name: 'Flag an area that hasn’t grown' }));
    await save(user);
    await screen.findByText('Saved your Physique settings.');
    expect(await physiqueFindingTitles()).toEqual([
      '1. Forearm, leftLeft and right',
      '2. Upper arm, leftLeft and right',
      '3. Calf, leftLeft and right',
    ]);
  });

  it('sends the settings whole with the lifter’s day, and the age only when it changed', async () => {
    const user = renderForm({ ...DEFAULTS, age: 34, ageSetOn: '2026-01-02' });
    await save(user);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate).toHaveBeenLastCalledWith({ settings: DEFAULT_PHYSIQUE_SETTINGS }, '2026-12-14');

    const age = within(group('Age')).getByRole('spinbutton', { name: 'Age, whole years' });
    await user.clear(age);
    await user.type(age, '35');
    await save(user);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
    expect(mockUpdate).toHaveBeenLastCalledWith({ settings: DEFAULT_PHYSIQUE_SETTINGS, age: 35 }, '2026-12-14');
    expect(await within(group('Age')).findByText(/Entered 2026-12-14\./)).toBeInTheDocument();

    await user.clear(age);
    await save(user);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(3));
    expect(mockUpdate).toHaveBeenLastCalledWith({ settings: DEFAULT_PHYSIQUE_SETTINGS, age: null }, '2026-12-14');
  });

  it('treats an age typed as 34.0 with 34 stored as unchanged, so its date stays (#2276)', async () => {
    const user = renderForm({ ...DEFAULTS, age: 34, ageSetOn: '2026-01-02' });
    const age = within(group('Age')).getByRole('spinbutton', { name: 'Age, whole years' });
    // Set whole: typing it would pass through "34.", which a number input drops.
    fireEvent.change(age, { target: { value: '34.0' } });
    expect(age).toHaveDisplayValue('34.0');
    await save(user);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate).toHaveBeenLastCalledWith({ settings: DEFAULT_PHYSIQUE_SETTINGS }, '2026-12-14');
  });

  it('asks again about an age entered a year or more ago', async () => {
    renderForm({ ...DEFAULTS, age: 34, ageSetOn: '2025-12-14' });
    await waitFor(() =>
      expect(group('Age')).toHaveTextContent('Entered 2025-12-14. That was a year or more ago: check it is still right.'),
    );
  });

  it('reads the day only in the browser, so the server render has no day-dependent text to mismatch (#2276)', () => {
    const html = renderToString(<PhysiqueSettingsForm initial={{ ...DEFAULTS, age: 34, ageSetOn: '2025-12-14' }} unit="lbs" />);
    expect(html).toContain('Entered 2025-12-14.');
    expect(html).not.toContain('a year or more ago');
  });

  it('puts each input’s unit in its name (#2276)', () => {
    renderForm();
    for (const name of [
      'Age, whole years',
      'Flag a difference above, percent',
      'Flag an area under this share of the size your frame predicts, percent',
      'Least growth, percent',
      'Window, months',
    ]) {
      expect(screen.getByRole('spinbutton', { name })).toBeInTheDocument();
    }
  });

  it('says which frame areas are measured differently from the formula, and which way that shifts them (#2438)', () => {
    renderForm();
    const areas = within(screen.getByRole('group', { name: 'Areas to compare' }));
    expect(areas.getByText(/differently from the formula, and the others the same way:$/)).toBeInTheDocument();
    expect(areas.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Forearm: .*fist clenched.*too low\.$/),
      expect.stringMatching(/^Neck \(collar\): .*narrowest point.*too high\.$/),
      expect.stringMatching(/^Thigh: .*midway between hip and knee.*too high\.$/),
    ]);
  });

  it('saves a frame area and a ratio band, leaving an empty band out', async () => {
    const user = renderForm();
    await user.click(within(group('Areas to compare')).getByRole('checkbox', { name: 'Calf' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Shoulders to waist, lowest' }), '1.5');
    await save(user);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    const sent = mockUpdate.mock.calls[0]?.[0].settings;
    expect(sent?.frame?.areas?.calf).toBe(true);
    expect(sent?.ratio?.bands).toEqual({ shoulders_to_waist: { min: 1.5 } });
  });

  it.each([
    ['a threshold outside its limits', 'Flag a difference above', '0.1', 'Left and right difference must be a number from 0.5 to 50.'],
    ['a window that is not whole months', 'Window', '2.5', 'Window must be a whole number from 1 to 24.'],
    ['an age outside its limits', 'Age', '7', 'Age must be a whole number from 13 to 100.'],
  ])('refuses %s, pointing only that field at the message, and sends nothing', async (_, label, value, message) => {
    const user = renderForm();
    const field = screen.getByRole('spinbutton', { name: new RegExp(`^${label}`) });
    await user.clear(field);
    await user.type(field, value);
    await save(user);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(field).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    for (const other of screen.getAllByRole('spinbutton').filter((input) => input !== field)) {
      expect(other).not.toHaveAttribute('aria-describedby');
      expect(other).not.toHaveAttribute('aria-invalid');
    }
    expect(mockUpdate).not.toHaveBeenCalled();

    // Editing clears the problem until the next Save.
    await user.type(field, '1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute('aria-describedby');
    expect(field).not.toHaveAttribute('aria-invalid');
  });

  it('refuses a band whose lowest is above its highest', async () => {
    const user = renderForm();
    await user.type(screen.getByRole('spinbutton', { name: 'Chest to waist, lowest' }), '2');
    await user.type(screen.getByRole('spinbutton', { name: 'Chest to waist, highest' }), '1');
    await save(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Chest to waist: the lowest must not be above the highest.');
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('restores the defaults', async () => {
    const user = renderForm({ ...DEFAULTS, settings: { ...DEFAULT_PHYSIQUE_SETTINGS, change: { enabled: false, thresholdPercent: 2, windowMonths: 6 } } });
    await user.click(screen.getByRole('button', { name: 'Restore defaults' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ settings: null }, '2026-12-14'));
    expect(await screen.findByText('Restored the default Physique settings.')).toBeInTheDocument();
    expect(within(group('Change over time')).getByRole('spinbutton', { name: /^Window/ })).toHaveValue(3);
  });

  // spec: requirement-245
  describe('maintenance range (#2874)', () => {
    const range = () => group('Maintenance range');
    const edge = (name: 'Bottom' | 'Top') => within(range()).getByRole('spinbutton', { name: new RegExp(`^${name}, `) });
    const unitSelect = () => within(range()).getByRole('combobox', { name: 'Maintenance range unit' });

    it('saves a range, changes it to kg, and clears it, sending it only when it changed', async () => {
      const user = renderForm();
      expect(unitSelect()).toHaveValue('lbs');
      await user.type(edge('Bottom'), '160');
      await user.type(edge('Top'), '175');
      await save(user);
      await screen.findByText('Saved your Physique settings.');
      expect(mockUpdate).toHaveBeenLastCalledWith(
        { settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } },
        '2026-12-14',
      );

      // Saving again without a change leaves the range out.
      await save(user);
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
      expect(mockUpdate).toHaveBeenLastCalledWith({ settings: DEFAULT_PHYSIQUE_SETTINGS }, '2026-12-14');

      await user.selectOptions(unitSelect(), 'kg');
      await user.clear(edge('Bottom'));
      await user.type(edge('Bottom'), '72.5');
      await user.clear(edge('Top'));
      await user.type(edge('Top'), '79.4');
      expect(edge('Bottom')).toHaveAccessibleName('Bottom, kilograms');
      await save(user);
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(3));
      expect(mockUpdate).toHaveBeenLastCalledWith(
        { settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: { bottom: 72.5, top: 79.4, unit: 'kg' } },
        '2026-12-14',
      );

      await user.clear(edge('Bottom'));
      await user.clear(edge('Top'));
      await save(user);
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(4));
      expect(mockUpdate).toHaveBeenLastCalledWith({ settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null }, '2026-12-14');
      expect(edge('Bottom')).toHaveValue(null);
    });

    it('converts the edges already typed when the unit changes, so 160 lb never becomes 160 kg', async () => {
      const user = renderForm({ ...DEFAULTS, maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } });
      await user.selectOptions(unitSelect(), 'kg');
      expect(edge('Bottom')).toHaveValue(72.57);
      expect(edge('Top')).toHaveValue(79.38);
      // Back to the unit they were entered in, exactly as entered.
      await user.selectOptions(unitSelect(), 'lbs');
      expect(edge('Bottom')).toHaveValue(160);
      expect(edge('Top')).toHaveValue(175);
      // An empty edge stays empty.
      await user.clear(edge('Top'));
      await user.selectOptions(unitSelect(), 'kg');
      expect(edge('Top')).toHaveValue(null);
    });

    it('keeps an edge on a bound accepted when the unit changes: 20 lb becomes 9.08 kg, not 9.07', async () => {
      mockUpdate.mockImplementation(async (body) => ({ ...DEFAULTS, maintenanceRange: body.maintenanceRange ?? null }));
      const user = renderForm({ ...DEFAULTS, maintenanceRange: { bottom: 20, top: 1000, unit: 'lbs' } });
      await user.selectOptions(unitSelect(), 'kg');
      expect(edge('Bottom')).toHaveValue(9.08);
      expect(edge('Top')).toHaveValue(453.59);
      await save(user);
      expect(mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ maintenanceRange: { bottom: 9.08, top: 453.59, unit: 'kg' } }),
        expect.anything(),
      );
    });

    it('opens on a stored range in its own unit', () => {
      renderForm({ ...DEFAULTS, maintenanceRange: { bottom: 72.5, top: 79.4, unit: 'kg' } });
      expect(edge('Bottom')).toHaveValue(72.5);
      expect(edge('Top')).toHaveValue(79.4);
      expect(unitSelect()).toHaveValue('kg');
    });

    it.each([
      ['only a bottom', { Bottom: '160' }, 'Top', 'Enter both the bottom and the top of the range, or leave both empty to clear it.'],
      ['only a top', { Top: '175' }, 'Bottom', 'Enter both the bottom and the top of the range, or leave both empty to clear it.'],
      ['a bottom above the top', { Bottom: '175', Top: '160' }, 'Bottom', 'The bottom must be below the top.'],
      ['a bottom equal to the top', { Bottom: '170', Top: '170' }, 'Bottom', 'The bottom must be below the top.'],
      ['a bottom under 20 lb', { Bottom: '15', Top: '175' }, 'Bottom', 'The bottom must be a weight from 20 lbs to 1000 lbs.'],
      ['a top over 1000 lb', { Bottom: '160', Top: '1200' }, 'Top', 'The top must be a weight from 20 lbs to 1000 lbs.'],
    ] as const)('refuses %s, pointing that edge at the message, and sends nothing', async (_name, typed, field, message) => {
      const user = renderForm();
      for (const [name, value] of Object.entries(typed)) await user.type(edge(name as 'Bottom' | 'Top'), value);
      await save(user);
      // Shown inside the range group, beside the edge, which takes focus.
      expect(within(range()).getByRole('alert')).toHaveTextContent(message);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(edge(field)).toHaveFocus();
      expect(edge(field)).toHaveAttribute('aria-invalid', 'true');
      expect(edge(field)).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
      expect(edge(field === 'Bottom' ? 'Top' : 'Bottom')).not.toHaveAttribute('aria-invalid');
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('refuses a kg edge outside the weigh-in bounds in kg', async () => {
      const user = renderForm();
      await user.selectOptions(unitSelect(), 'kg');
      await user.type(edge('Bottom'), '70');
      await user.type(edge('Top'), '500');
      await save(user);
      expect(screen.getByRole('alert')).toHaveTextContent('The top must be a weight from 9.08 kg to 453.59 kg.');
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('shows a refusal from the API in its words', async () => {
      mockUpdate.mockRejectedValue(new Error('The bottom must be below the top.'));
      const user = renderForm();
      await user.type(edge('Bottom'), '160');
      await user.type(edge('Top'), '175');
      await save(user);
      expect(await screen.findByRole('alert')).toHaveTextContent('The bottom must be below the top.');
    });

    it('leaves the range alone when the defaults are restored', async () => {
      const user = renderForm({ ...DEFAULTS, maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } });
      stored = { ...DEFAULTS, maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } };
      await user.click(screen.getByRole('button', { name: 'Restore defaults' }));
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ settings: null }, '2026-12-14'));
      expect(await screen.findByText('Restored the default Physique settings.')).toBeInTheDocument();
      expect(edge('Bottom')).toHaveValue(160);
    });
  });

  it('says a failed save failed, logging the operation with no values', async () => {
    mockUpdate.mockRejectedValue(new Error('today is required (YYYY-MM-DD)'));
    const user = renderForm();
    await save(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('today is required (YYYY-MM-DD)');
    expect(logClientError).toHaveBeenCalledWith('updatePhysiqueSettings', expect.any(Error));
    expect(jest.mocked(logClientError).mock.calls[0]).toHaveLength(2);
  });
});
