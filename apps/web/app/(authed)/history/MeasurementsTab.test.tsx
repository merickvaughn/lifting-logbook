import { render, screen, waitFor, within } from '@testing-library/react';
import { ApiClientError } from '@lifting-logbook/api-client';
import userEvent from '@testing-library/user-event';
import type { BodyMeasurementResponse } from '@lifting-logbook/types';
import { recordMeasurements } from '@/lib/client-api';
import { saveLengthUnit } from '../settings/units/actions';
import HistoryTabs from './HistoryTabs';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/lib/client-api', () => ({
  undoImport: jest.fn(),
  recordBodyWeight: jest.fn(),
  deleteBodyWeight: jest.fn(),
  // The tab reads the weigh-ins when it opens (#1681); these tests are about the other measurements.
  fetchBodyWeights: jest.fn(async () => []),
  fetchBodyWeightNoteCandidates: jest.fn(),
  recordBodyWeights: jest.fn(),
  recordMeasurements: jest.fn(),
}));
jest.mock('../settings/units/actions', () => ({ saveLengthUnit: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockRecord = recordMeasurements as jest.MockedFunction<typeof recordMeasurements>;
const mockSaveUnit = saveLengthUnit as jest.MockedFunction<typeof saveLengthUnit>;

const m = (
  date: string,
  kind: string,
  value: number,
  side: BodyMeasurementResponse['side'] = 'none',
  unit: BodyMeasurementResponse['unit'] = 'in',
): BodyMeasurementResponse => ({ date, kind, side, value, unit });

beforeEach(() => {
  mockRecord.mockReset().mockResolvedValue(undefined);
  mockSaveUnit.mockReset().mockResolvedValue({} as Awaited<ReturnType<typeof saveLengthUnit>>);
});

async function openTab(measurements: BodyMeasurementResponse[] = [], lengthUnit: 'in' | 'cm' = 'in') {
  const user = userEvent.setup();
  render(
    <HistoryTabs
      records={[]}
      tmEntries={[]}
      macrocycles={[]}
      measurements={measurements}
      lengthUnit={lengthUnit}
      unit="lbs"
    />,
  );
  await user.click(screen.getByRole('tab', { name: 'Measurements' }));
  return user;
}

const form = () => screen.getByRole('form', { name: 'Record measurements' });

/** The latest-values table's rows, as measurement, value and date. */
function latestRows(): string[][] {
  const table = screen.getByRole('table', { name: 'Latest measurements' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => [
      within(row).getByRole('rowheader').firstChild?.textContent ?? '',
      ...within(row).getAllByRole('cell').map((c) => c.textContent ?? ''),
    ]);
}

describe('MeasurementsTab (#1866)', () => {
  it('records a limb split left and right as two values', async () => {
    const user = await openTab();
    await user.click(within(form()).getByRole('button', { name: 'Upper arm: add other side' }));
    await user.type(within(form()).getByRole('spinbutton', { name: 'Upper arm, left (in)' }), '15');
    await user.type(within(form()).getByRole('spinbutton', { name: 'Upper arm, right (in)' }), '14.5');
    await user.clear(within(form()).getByLabelText('Measurement date'));
    await user.type(within(form()).getByLabelText('Measurement date'), '2026-12-01');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));

    expect(mockRecord).toHaveBeenCalledWith('2026-12-01', [
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 14.5, unit: 'in' },
    ]);
    expect(await screen.findByText('Saved 2 measurements for 2026-12-01.')).toBeInTheDocument();
    expect(latestRows()).toEqual([
      ['Upper arm (left)', '15 in', '2026-12-01'],
      ['Upper arm (right)', '14.5 in', '2026-12-01'],
    ]);
  });

  it("shows each kind's latest value with its date", async () => {
    await openTab([m('2026-11-01', 'chest', 40), m('2026-11-20', 'chest', 41), m('2026-11-10', 'neck', 15.5)]);
    expect(latestRows()).toEqual([
      ['Neck (collar)', '15.5 in', '2026-11-10'],
      ['Chest', '41 in', '2026-11-20'],
    ]);
  });

  it('charts the measurement picked, one line per side', async () => {
    const user = await openTab([
      m('2026-11-01', 'chest', 40),
      m('2026-11-01', 'upper_arm', 14.5, 'left'),
      m('2026-11-01', 'upper_arm', 14.2, 'right'),
      m('2026-11-20', 'upper_arm', 15, 'left'),
      m('2026-11-20', 'upper_arm', 14.6, 'right'),
    ]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Upper arm');
    const chart = screen.getByRole('img', { name: /^Upper arm over time, left and right/ });
    expect(chart.querySelectorAll('polyline')).toHaveLength(2);
    expect([...chart.querySelectorAll('g')].map((g) => g.getAttribute('data-side'))).toEqual(['left', 'right']);
    expect(screen.getByText('Left: dotted line. Right: dashed line.')).toBeInTheDocument();
    // The values behind the chart, by date, so a past value can be read and compared.
    const byDate = screen.getByRole('table', { name: 'Upper arm by date, newest first' });
    expect(
      within(byDate)
        .getAllByRole('row')
        .map((r) => [...r.children].map((c) => c.textContent)),
    ).toEqual([
      ['Date', 'Left', 'Right'],
      ['2026-11-20', '15 in', '14.6 in'],
      ['2026-11-01', '14.5 in', '14.2 in'],
    ]);
  });

  it('shows a stored 15 in as 38.1 cm once the length unit is cm, and changes no stored value', async () => {
    const user = await openTab([m('2026-11-01', 'upper_arm', 15)]);
    expect(latestRows()).toEqual([['Upper arm', '15 in', '2026-11-01']]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lengths in' }), 'cm');

    expect(mockSaveUnit).toHaveBeenCalledWith('cm');
    expect(latestRows()).toEqual([['Upper arm', '38.1 cm', '2026-11-01']]);
    expect(mockRecord).not.toHaveBeenCalled();
    // The stored value and unit are as they were, so switching back shows them exactly.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lengths in' }), 'in');
    expect(latestRows()).toEqual([['Upper arm', '15 in', '2026-11-01']]);
  });

  it('puts the unit back and says so when saving it fails', async () => {
    mockSaveUnit.mockRejectedValueOnce(new Error('API down'));
    const user = await openTab([m('2026-11-01', 'upper_arm', 15)]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lengths in' }), 'cm');
    expect(await screen.findByRole('alert')).toHaveTextContent('Saving the length unit failed.');
    expect(screen.getByRole('combobox', { name: 'Lengths in' })).toHaveValue('in');
    expect(latestRows()).toEqual([['Upper arm', '15 in', '2026-11-01']]);
  });

  it('offers Around / Flat on exactly the four flat-span fields, and saves a flat entry doubled', async () => {
    const user = await openTab();
    const toggles = within(form()).getAllByRole('group', { name: / around or flat$/ });
    expect(toggles.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Chest: around or flat',
      'Natural waist: around or flat',
      'Hips / seat: around or flat',
      'Pant waist: around or flat',
    ]);
    const chest = within(form()).getByRole('group', { name: 'Chest: around or flat' });
    expect(within(chest).getByRole('button', { name: 'Around' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(chest).getByRole('button', { name: 'Flat' }));
    await user.type(within(form()).getByRole('spinbutton', { name: 'Chest (in, flat)' }), '52');
    expect(within(form()).getByText('Flat 52 in → saves 104 in around')).toBeInTheDocument();
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));

    expect(mockRecord).toHaveBeenCalledWith(expect.any(String), [{ kind: 'chest', side: 'none', value: 104, unit: 'in' }]);
  });

  it('shows flat widths for the flat-span kinds only', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 104), m('2026-11-01', 'upper_arm', 15)]);
    await user.click(screen.getByRole('checkbox', { name: 'Show flat widths' }));
    expect(latestRows()).toEqual([
      ['Chest', '52 in flat', '2026-11-01'],
      ['Upper arm', '15 in', '2026-11-01'],
    ]);
  });

  it('shows a field’s hint from its info button by keyboard, as the button’s description', async () => {
    const user = await openTab();
    const info = within(form()).getByRole('button', { name: 'How to measure Chest' });
    for (let i = 0; i < 100 && document.activeElement !== info; i++) await user.tab();
    expect(info).toHaveFocus();

    const tip = screen.getByRole('tooltip');
    expect(tip).toBeVisible();
    expect(info).toHaveAttribute('aria-describedby', tip.id);
    expect(info).toHaveAccessibleDescription(/around/i);
    expect(tip).toHaveTextContent(/flat measurement/i);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('names the field and refuses to send when a value isn’t a number above 0', async () => {
    const user = await openTab();
    await user.type(within(form()).getByRole('spinbutton', { name: 'Neck (collar) (in)' }), '0');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Neck (collar) needs a number above 0.');
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('shows the hint on a click, which a tap also fires after hover and focus', async () => {
    const user = await openTab();
    await user.click(within(form()).getByRole('button', { name: 'How to measure Chest' }));
    expect(screen.getByRole('tooltip')).toBeVisible();
  });

  it('holds the length-unit select while its save is pending', async () => {
    let finish: (v: Awaited<ReturnType<typeof saveLengthUnit>>) => void = () => {};
    mockSaveUnit.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const user = await openTab([m('2026-11-01', 'upper_arm', 15)]);
    const select = screen.getByRole('combobox', { name: 'Lengths in' });
    await user.selectOptions(select, 'cm');
    expect(select).toBeDisabled();
    finish({} as Awaited<ReturnType<typeof saveLengthUnit>>);
    await waitFor(() => expect(select).toBeEnabled());
  });

  it.each([
    ['values[0]: chest 900 in is above the 120 in limit', 'chest 900 in is above the 120 in limit'],
    ['values[1].kind wingspan is not a measurement', 'kind wingspan is not a measurement'],
  ])('shows the API’s reason without its entry prefix (%s)', async (reason, shown) => {
    mockRecord.mockRejectedValueOnce(new ApiClientError(reason, 400, undefined, { statusCode: 400, message: reason }));
    const user = await openTab();
    await user.type(within(form()).getByRole('spinbutton', { name: 'Chest (in)' }), '42');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(new RegExp(`^${shown}$`));
  });

  it('keeps a recorded value when the page then passes a list read before the save', async () => {
    const before = [m('2026-11-01', 'chest', 40)];
    const user = userEvent.setup();
    const props = { records: [], tmEntries: [], macrocycles: [], lengthUnit: 'in' as const, unit: 'lbs' as const };
    const { rerender } = render(<HistoryTabs {...props} measurements={before} />);
    await user.click(screen.getByRole('tab', { name: 'Measurements' }));
    await user.clear(within(form()).getByLabelText('Measurement date'));
    await user.type(within(form()).getByLabelText('Measurement date'), '2026-12-01');
    await user.type(within(form()).getByRole('spinbutton', { name: 'Chest (in)' }), '42');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await waitFor(() => expect(latestRows()).toEqual([['Chest', '42 in', '2026-12-01']]));

    // A refresh that read its list before the save (#1732) still shows the recorded value…
    rerender(<HistoryTabs {...props} measurements={[...before]} />);
    expect(latestRows()).toEqual([['Chest', '42 in', '2026-12-01']]);
    // …and a list that has it takes over, so a later change on the server shows.
    rerender(<HistoryTabs {...props} measurements={[...before, m('2026-12-01', 'chest', 42)]} />);
    rerender(<HistoryTabs {...props} measurements={[m('2026-12-01', 'chest', 43)]} />);
    expect(latestRows()).toEqual([['Chest', '43 in', '2026-12-01']]);
  });
});
