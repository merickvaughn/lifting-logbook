import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { BodyFatHistoryResponse, BodyFatMethod, BodyMeasurementResponse } from '@lifting-logbook/types';
import { deleteMeasurement, fetchBodyFatHistory, fetchPhysiqueSettings, recordMeasurements } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { saveBodyFatFormula, saveLengthUnit } from '../settings/units/actions';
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
  deleteMeasurement: jest.fn(),
  fetchBodyFatHistory: jest.fn(),
  fetchPhysiqueSettings: jest.fn(),
}));
jest.mock('../settings/units/actions', () => ({ saveLengthUnit: jest.fn(), saveBodyFatFormula: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockRecord = recordMeasurements as jest.MockedFunction<typeof recordMeasurements>;
const mockSaveUnit = saveLengthUnit as jest.MockedFunction<typeof saveLengthUnit>;
const mockFatHistory = fetchBodyFatHistory as jest.MockedFunction<typeof fetchBodyFatHistory>;
const mockSaveFormula = saveBodyFatFormula as jest.MockedFunction<typeof saveBodyFatFormula>;
const mockPhysiqueSettings = fetchPhysiqueSettings as jest.MockedFunction<typeof fetchPhysiqueSettings>;
const NO_FAT_HISTORY = { formula: null, methods: [], method: null, readings: [] };

const m = (
  date: string,
  kind: string,
  value: number,
  side: BodyMeasurementResponse['side'] = 'none',
  unit: BodyMeasurementResponse['unit'] = 'in',
): BodyMeasurementResponse => ({ date, kind, side, value, unit });

beforeEach(() => {
  mockRecord.mockReset().mockResolvedValue(undefined);
  mockSaveUnit.mockReset().mockResolvedValue({ midThighDistanceCm: 15.24 } as Awaited<ReturnType<typeof saveLengthUnit>>);
  mockFatHistory.mockReset().mockResolvedValue(NO_FAT_HISTORY);
  mockSaveFormula.mockReset().mockResolvedValue({} as Awaited<ReturnType<typeof saveBodyFatFormula>>);
  mockPhysiqueSettings.mockReset().mockResolvedValue({ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null });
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
      // The date's cell holds the row's Delete too (#2966), so its text ends with the button's.
      ...within(row)
        .getAllByRole('cell')
        .map((c) => (c.textContent ?? '').replace(/(Delete|Confirm deleteKeep)$/, '')),
    ]);
}

describe('Measurements tab lists on a phone (#2966)', () => {
  it('has three Latest columns, with each row Delete in its date cell', async () => {
    await openTab([m('2026-11-01', 'chest', 40), m('2026-11-10', 'neck', 15.5)]);
    const table = screen.getByRole('table', { name: 'Latest measurements' });
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Measurement', 'Value', 'Date']);
    for (const row of within(table).getAllByRole('row').slice(1)) {
      const cells = within(row).getAllByRole('cell');
      expect(cells).toHaveLength(2);
      expect(within(cells[1]).getByRole('button', { name: /^Delete / })).toBeInTheDocument();
    }
  });
});

/** A button in the latest-values table; the newest value's Delete is in the by-date table too (#2167). */
const latestButton = (name: string) =>
  within(screen.getByRole('table', { name: 'Latest measurements' })).getByRole('button', { name });

/** The by-date table's button, and its rows without their Delete buttons' text. */
const byDateTable = () => screen.getByRole('table', { name: / by date, newest first$/ });
const byDateButton = (name: string) => within(byDateTable()).getByRole('button', { name });
const byDateRows = () =>
  within(byDateTable())
    .getAllByRole('row')
    .slice(1)
    .map((r) => [...r.children].map((c) => (c.textContent ?? '').replace(/Delete$/, '')));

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
    // The message names each value, as the Latest table does, under the form (#2938).
    expect(
      await within(form()).findByText('Saved 2 measurements for 2026-12-01: Upper arm (left) 15 in; Upper arm (right) 14.5 in.', {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(within(form()).getByRole('link', { name: 'See your latest values' })).toHaveAttribute('href', '#latest-measurements');
    expect(latestRows()).toEqual([
      ['Upper arm (left)', '15 in', '2026-12-01'],
      ['Upper arm (right)', '14.5 in', '2026-12-01'],
    ]);
  });

  it('puts the latest values and chart before the record form, with a link to the form (#2938)', async () => {
    await openTab([m('2026-11-01', 'chest', 40), m('2026-11-20', 'chest', 41)]);
    const table = screen.getByRole('table', { name: 'Latest measurements' });
    const chart = screen.getByRole('img', { name: /^Chest over time/ });
    const following = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(following(table, form())).toBe(true);
    expect(following(chart, form())).toBe(true);
    // Links at the tab's top skip the weight section, or go to the form; each lands on a heading that takes focus.
    expect(screen.getByRole('link', { name: 'measurement chart' })).toHaveAttribute('href', '#measurement-chart');
    expect(screen.getByRole('combobox', { name: 'Chart' })).toHaveAttribute('id', 'measurement-chart');
    expect(screen.getByRole('link', { name: 'record new measurements' })).toHaveAttribute('href', '#record-measurements');
    const formHeading = within(form()).getByRole('heading', { name: 'Record measurements' });
    expect(formHeading).toHaveAttribute('id', 'record-measurements');
    expect(formHeading).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('heading', { name: 'Latest' })).toHaveAttribute('id', 'latest-measurements');
    expect(screen.getByRole('heading', { name: 'Latest' })).toHaveAttribute('tabindex', '-1');
  });

  it('offers no links past the weight section before anything is recorded, since the form comes first then', async () => {
    await openTab();
    expect(screen.queryByRole('link', { name: 'record new measurements' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'measurement chart' })).toBeNull();
  });

  it('says "Saved again" when a save repeats the last one, so it does not read as the old message', async () => {
    const user = await openTab();
    const chest = () => within(form()).getByRole('spinbutton', { name: 'Chest (in)' });
    const status = () => within(form()).getByRole('status');
    // The live region is in the page, empty, before any save, so each save's text is announced.
    expect(status()).toBeEmptyDOMElement();
    await user.clear(within(form()).getByLabelText('Measurement date'));
    await user.type(within(form()).getByLabelText('Measurement date'), '2026-12-01');
    await user.type(chest(), '40');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await waitFor(() => expect(status()).toHaveTextContent(/^Saved 1 measurement for 2026-12-01: Chest 40 in\./));
    await user.type(chest(), '40');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await waitFor(() => expect(status()).toHaveTextContent(/^Saved again: 1 measurement for 2026-12-01: Chest 40 in\./));
    await user.type(chest(), '41');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await waitFor(() => expect(status()).toHaveTextContent(/^Saved 1 measurement for 2026-12-01: Chest 41 in\./));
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
    // Left points are round and right points square, so the lines differ by more than their dashes (#2939).
    const [left, right] = [...chart.querySelectorAll('g')];
    expect(left.querySelectorAll('circle')).toHaveLength(2);
    expect(left.querySelectorAll('rect')).toHaveLength(0);
    expect(right.querySelectorAll('rect')).toHaveLength(2);
    expect(right.querySelectorAll('circle')).toHaveLength(0);
    // The legend draws a sample of each line, with its pattern and marker, beside its name (#2939).
    const legend = screen.getByRole('list', { name: 'Lines' });
    const items = within(legend).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      'Left, dotted line, round points',
      'Right, dashed line, hollow square points',
    ]);
    const sample = (i: HTMLElement) => i.querySelector('svg[aria-hidden="true"]');
    expect(sample(items[0])?.querySelector('polyline')?.getAttribute('class')).toBe(left.querySelector('polyline')?.getAttribute('class'));
    expect(sample(items[0])?.querySelector('circle')).not.toBeNull();
    expect(sample(items[1])?.querySelector('polyline')?.getAttribute('class')).toBe(right.querySelector('polyline')?.getAttribute('class'));
    expect(sample(items[1])?.querySelector('rect')).not.toBeNull();
    // The values behind the chart, by date, so a past value can be read and compared.
    const byDate = screen.getByRole('table', { name: 'Upper arm by date, newest first' });
    expect(within(byDate).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Date', 'Left', 'Right']);
    expect(byDateRows()).toEqual([
      ['2026-11-20', '15 in', '14.6 in'],
      ['2026-11-01', '14.5 in', '14.2 in'],
    ]);
  });

  it('names the one-value line in the key when it is charted beside sides (#2939)', async () => {
    const user = await openTab([
      m('2026-10-01', 'upper_arm', 14),
      m('2026-10-15', 'upper_arm', 14.1),
      m('2026-11-01', 'upper_arm', 14.5, 'left'),
      m('2026-11-20', 'upper_arm', 15, 'left'),
    ]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Upper arm');
    const items = within(screen.getByRole('list', { name: 'Lines' })).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual(['One value, solid line, round points', 'Left, dotted line, round points']);
  });

  it('shows a stored 15 in as 38.1 cm once the length unit is cm, and changes no stored value', async () => {
    const user = await openTab([m('2026-11-01', 'upper_arm', 15)]);
    expect(latestRows()).toEqual([['Upper arm', '15 in', '2026-11-01']]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lengths in' }), 'cm');

    expect(mockSaveUnit).toHaveBeenCalledWith('cm');
    expect(latestRows()).toEqual([['Upper arm', '38.1 cm', '2026-11-01']]);
    expect(mockRecord).not.toHaveBeenCalled();
    // The stored value and unit are as they were, so switching back shows them exactly. The select
    // is disabled until the first save settles (#2420).
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Lengths in' })).toBeEnabled());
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

  it('records a skinfold in mm and shows it in mm whatever the length unit (#2272)', async () => {
    const user = await openTab([m('2026-11-01', 'skinfold_triceps', 12.5, 'none', 'mm')], 'in');
    expect(latestRows()).toEqual([['Triceps skinfold', '12.5 mm', '2026-11-01']]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lengths in' }), 'cm');
    expect(latestRows()).toEqual([['Triceps skinfold', '12.5 mm', '2026-11-01']]);

    expect(within(form()).getByRole('group', { name: 'Skinfolds (calipers, in mm)' })).toBeInTheDocument();
    await user.type(within(form()).getByRole('spinbutton', { name: 'Abdomen skinfold (mm)' }), '18');
    await user.clear(within(form()).getByLabelText('Measurement date'));
    await user.type(within(form()).getByLabelText('Measurement date'), '2026-12-01');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await waitFor(() =>
      expect(mockRecord).toHaveBeenCalledWith('2026-12-01', [
        { kind: 'skinfold_abdomen', side: 'none', value: 18, unit: 'mm' },
      ]),
    );
  });

  it('names the mid-thigh distance from settings in the Mid-thigh hint (#2272)', async () => {
    const user = userEvent.setup();
    render(
      <HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} lengthUnit="cm" midThighDistanceCm={18} unit="kg" />,
    );
    await user.click(screen.getByRole('tab', { name: 'Measurements' }));
    await user.click(within(form()).getByRole('button', { name: 'How to measure Mid-thigh' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Your mid-thigh distance is 18 cm.');
  });

  it('names the distance the API gives for the new length unit after a unit change (#2272)', async () => {
    // Unset, the distance defaults to 6 in, or 15 cm once the length unit is cm.
    mockSaveUnit.mockResolvedValueOnce({ midThighDistanceCm: 15 } as Awaited<ReturnType<typeof saveLengthUnit>>);
    const user = await openTab();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lengths in' }), 'cm');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Lengths in' })).toBeEnabled());
    await user.click(within(form()).getByRole('button', { name: 'How to measure Mid-thigh' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Your mid-thigh distance is 15 cm.');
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
    finish({ midThighDistanceCm: 15 } as Awaited<ReturnType<typeof saveLengthUnit>>);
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

describe('The measurements a lifter records come first in the form (#2988)', () => {
  const legends = () => within(form()).getAllByRole('group').filter((g) => g.tagName === 'FIELDSET').map((g) => g.querySelector('legend')?.textContent);
  const yours = () => within(form()).getByRole('group', { name: 'Measurements you record' });

  it('puts the kinds already recorded first, once each, and Chest is two Tabs from the date', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 40), m('2026-11-01', 'upper_arm', 15, 'left'), m('2026-10-01', 'chest', 39)]);
    expect(legends()[0]).toBe('Measurements you record');
    expect(within(yours()).getByText('The kinds you’ve recorded before. Every other kind is below, in its group.')).toBeInTheDocument();
    expect(within(yours()).getAllByRole('spinbutton').map((f) => f.getAttribute('aria-label'))).toEqual(['Chest (in)', 'Upper arm (in)']);
    expect(within(form()).getAllByRole('spinbutton', { name: 'Chest (in)' })).toHaveLength(1);
    expect(within(form()).getAllByRole('spinbutton', { name: 'Upper arm (in)' })).toHaveLength(1);

    await user.click(within(form()).getByLabelText('Measurement date'));
    // Chest's info button, then Chest; on main Chest is about 16 Tabs away.
    await user.tab();
    expect(within(form()).getByRole('button', { name: 'How to measure Chest' })).toHaveFocus();
    await user.tab();
    expect(within(form()).getByRole('spinbutton', { name: 'Chest (in)' })).toHaveFocus();
  });

  it('keeps the catalog groups as they are before anything is recorded', async () => {
    await openTab();
    expect(within(form()).queryByRole('group', { name: 'Measurements you record' })).not.toBeInTheDocument();
    expect(legends()).not.toContain('Measurements you record');
  });

  it('still records any kind, and a save moves no field', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 40)]);
    const before = legends();
    await user.type(within(form()).getByRole('spinbutton', { name: 'Calf (in)' }), '15');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await within(form()).findByText(/^Saved 1 measurement for/);
    expect(mockRecord).toHaveBeenCalledWith(expect.any(String), [{ kind: 'calf', side: 'none', value: 15, unit: 'in' }]);
    expect(legends()).toEqual(before);
    expect(within(yours()).queryByRole('spinbutton', { name: 'Calf (in)' })).not.toBeInTheDocument();
  });
});

describe('Deleting a measurement (#1999)', () => {
  const mockDelete = deleteMeasurement as jest.MockedFunction<typeof deleteMeasurement>;
  const mockLog = logClientError as jest.MockedFunction<typeof logClientError>;
  beforeEach(() => {
    mockDelete.mockReset().mockResolvedValue(undefined);
    mockLog.mockReset();
  });

  it('asks to confirm, deletes the value, and shows the earlier one in its place', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 40), m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Chest of 2026-11-20'));
    expect(mockDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' }));

    expect(mockDelete).toHaveBeenCalledWith('2026-11-20', 'chest', 'none');
    await waitFor(() => expect(latestRows()).toEqual([['Chest', '40 in', '2026-11-01']]));
    await waitFor(() => expect(latestButton('Delete Chest of 2026-11-01')).toHaveFocus());
  });

  it('Keep sends nothing and returns focus to Delete', async () => {
    const user = await openTab([m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Chest of 2026-11-20'));
    await user.click(screen.getByRole('button', { name: 'Keep Chest of 2026-11-20' }));

    expect(mockDelete).not.toHaveBeenCalled();
    expect(latestRows()).toEqual([['Chest', '41 in', '2026-11-20']]);
    expect(latestButton('Delete Chest of 2026-11-20')).toHaveFocus();
  });

  it('deletes one side of a split measurement and leaves the other', async () => {
    const user = await openTab([m('2026-11-01', 'upper_arm', 14.5, 'left'), m('2026-11-01', 'upper_arm', 14.2, 'right')]);

    await user.click(latestButton('Delete Upper arm (left) of 2026-11-01'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Upper arm (left) of 2026-11-01' }));

    expect(mockDelete).toHaveBeenCalledWith('2026-11-01', 'upper_arm', 'left');
    await waitFor(() => expect(latestRows()).toEqual([['Upper arm (right)', '14.2 in', '2026-11-01']]));
  });

  it('shows the API reason when the delete is refused and keeps the row', async () => {
    mockDelete.mockRejectedValue(
      new ApiClientError('date must be a calendar date', 400, undefined, { message: 'date must be a calendar date' }),
    );
    const user = await openTab([m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Chest of 2026-11-20'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('date must be a calendar date');
    expect(latestRows()).toEqual([['Chest', '41 in', '2026-11-20']]);
    expect(mockLog).toHaveBeenCalledWith('deleteMeasurement', expect.any(ApiClientError), {
      date: '2026-11-20',
      kind: 'chest',
      side: 'none',
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' })).toHaveFocus());

    // Keeping the value clears the failure, which no longer applies.
    await user.click(screen.getByRole('button', { name: 'Keep Chest of 2026-11-20' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('falls back to a generic message when the delete fails otherwise', async () => {
    mockDelete.mockRejectedValue(new Error('offline'));
    const user = await openTab([m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Chest of 2026-11-20'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Deleting the measurement failed. Try again in a moment.');
    expect(latestRows()).toEqual([['Chest', '41 in', '2026-11-20']]);
  });

  it('moves focus to the section heading when the last value is deleted', async () => {
    const user = await openTab([m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Chest of 2026-11-20'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Body measurements' })).toHaveFocus());
    expect(screen.getByText('No measurements yet.')).toBeInTheDocument();
    expect(screen.getByText('Deleted Chest of 2026-11-20.')).toHaveAttribute('role', 'status');
  });

  it('moves focus to the next row’s Delete when the deleted row leaves the table', async () => {
    const user = await openTab([m('2026-11-10', 'neck', 15.5), m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Neck (collar) of 2026-11-10'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Neck (collar) of 2026-11-10' }));

    await waitFor(() => expect(latestButton('Delete Chest of 2026-11-20')).toHaveFocus());
    expect(screen.getByText('Deleted Neck (collar) of 2026-11-10.')).toBeInTheDocument();
  });

  it('Escape cancels the confirm step like Keep', async () => {
    const user = await openTab([m('2026-11-20', 'chest', 41)]);

    await user.click(latestButton('Delete Chest of 2026-11-20'));
    await user.keyboard('{Escape}');

    expect(mockDelete).not.toHaveBeenCalled();
    expect(latestButton('Delete Chest of 2026-11-20')).toHaveFocus();
  });
});

describe('Deleting an older measurement (#2167)', () => {
  const mockDelete = deleteMeasurement as jest.MockedFunction<typeof deleteMeasurement>;
  beforeEach(() => mockDelete.mockReset().mockResolvedValue(undefined));

  it('deletes an older value from the by-date table after confirming, and the others stay', async () => {
    const user = await openTab([m('2026-10-01', 'chest', 39), m('2026-11-01', 'chest', 60), m('2026-11-20', 'chest', 41)]);
    await user.click(byDateButton('Delete Chest of 2026-11-01'));
    expect(mockDelete).not.toHaveBeenCalled();
    expect(byDateButton('Confirm delete: Chest of 2026-11-01')).toHaveFocus();
    await user.click(byDateButton('Confirm delete: Chest of 2026-11-01'));

    expect(mockDelete).toHaveBeenCalledWith('2026-11-01', 'chest', 'none');
    await waitFor(() =>
      expect(byDateRows()).toEqual([
        ['2026-11-20', '41 in'],
        ['2026-10-01', '39 in'],
      ]),
    );
    expect(latestRows()).toEqual([['Chest', '41 in', '2026-11-20']]);
    expect(screen.getByText('Deleted Chest of 2026-11-01.')).toHaveAttribute('role', 'status');
    await waitFor(() => expect(byDateButton('Delete Chest of 2026-10-01')).toHaveFocus());
  });

  it('says where the older values are, once there are any', async () => {
    await openTab([m('2026-10-01', 'chest', 39), m('2026-11-20', 'chest', 41)]);
    expect(screen.getByText(/^To see or delete an older value, pick its measurement under Chart/)).toBeInTheDocument();
  });

  it('points nowhere when every value is in the latest table', async () => {
    await openTab([m('2026-11-20', 'chest', 41)]);
    expect(screen.queryByText(/^To see or delete an older value/)).not.toBeInTheDocument();
  });

  it('drops what the last delete did when another measurement is charted', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 60), m('2026-11-20', 'chest', 41), m('2026-11-20', 'neck', 15.5)]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Chest');
    await user.click(byDateButton('Delete Chest of 2026-11-01'));
    await user.click(byDateButton('Confirm delete: Chest of 2026-11-01'));
    expect(await screen.findByText('Deleted Chest of 2026-11-01.')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Neck (collar)');
    expect(screen.queryByText('Deleted Chest of 2026-11-01.')).not.toBeInTheDocument();
  });

  it('asks to confirm only where Delete was pressed, for a value both tables show', async () => {
    const user = await openTab([m('2026-11-20', 'chest', 41)]);
    await user.click(byDateButton('Delete Chest of 2026-11-20'));
    expect(screen.getAllByRole('button', { name: 'Confirm delete: Chest of 2026-11-20' })).toHaveLength(1);
    expect(latestButton('Delete Chest of 2026-11-20')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(byDateButton('Delete Chest of 2026-11-20')).toHaveFocus();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('deletes one side of an older date and leaves the other, which takes focus', async () => {
    const user = await openTab([
      m('2026-11-01', 'upper_arm', 14.5, 'left'),
      m('2026-11-01', 'upper_arm', 14.2, 'right'),
      m('2026-11-20', 'upper_arm', 15, 'left'),
    ]);
    await user.click(byDateButton('Delete Upper arm (left) of 2026-11-01'));
    await user.click(byDateButton('Confirm delete: Upper arm (left) of 2026-11-01'));
    expect(mockDelete).toHaveBeenCalledWith('2026-11-01', 'upper_arm', 'left');
    await waitFor(() =>
      expect(byDateRows()).toEqual([
        ['2026-11-20', '15 in', '—'],
        ['2026-11-01', '—', '14.2 in'],
      ]),
    );
    await waitFor(() => expect(byDateButton('Delete Upper arm (right) of 2026-11-01')).toHaveFocus());
  });

  it('moves focus to the Chart picker when a kind’s last value is deleted and others are left', async () => {
    const user = await openTab([m('2026-11-01', 'neck', 15), m('2026-11-01', 'chest', 40)]);
    await user.click(byDateButton('Delete Neck (collar) of 2026-11-01'));
    await user.click(byDateButton('Confirm delete: Neck (collar) of 2026-11-01'));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Chart' })).toHaveFocus());
    expect(screen.getByRole('table', { name: 'Chest by date, newest first' })).toBeInTheDocument();
    expect(screen.getByText('Deleted Neck (collar) of 2026-11-01.')).toBeInTheDocument();
  });

  it('keeps the value and says so beside the by-date table when the delete fails', async () => {
    mockDelete.mockRejectedValue(new Error('offline'));
    const user = await openTab([m('2026-11-01', 'chest', 40), m('2026-11-20', 'chest', 41)]);
    await user.click(byDateButton('Delete Chest of 2026-11-01'));
    await user.click(byDateButton('Confirm delete: Chest of 2026-11-01'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Deleting the measurement failed. Try again in a moment.');
    expect(alert.nextElementSibling).toContainElement(byDateTable());
    await waitFor(() => expect(byDateButton('Confirm delete: Chest of 2026-11-01')).toHaveFocus());
    expect(byDateRows()).toHaveLength(2);
    expect(screen.queryByText(/^Deleted/)).toBeNull();
  });
});

describe('Body fat by method (#2072)', () => {
  const fat = (date: string, value: number, method?: BodyMeasurementResponse['method']): BodyMeasurementResponse => ({
    ...m(date, 'body_fat', value, 'none', '%'),
    ...(method && { method }),
  });
  const fatField = () => within(form()).getByRole('spinbutton', { name: 'Body fat (%)' });
  const methodSelect = () => within(form()).getByRole('combobox', { name: 'Method' });

  it('saves the chosen method with the body-fat reading', async () => {
    const user = await openTab();
    await user.type(fatField(), '18.5');
    await user.selectOptions(methodSelect(), 'DEXA (dual-energy X-ray absorptiometry)');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    expect(mockRecord).toHaveBeenCalledWith(expect.any(String), [
      { kind: 'body_fat', side: 'none', value: 18.5, unit: '%', method: 'dexa' },
    ]);
  });

  it('refuses a body-fat reading without a method, and offers no "Not recorded"', async () => {
    const user = await openTab();
    expect(within(methodSelect()).queryByRole('option', { name: 'Not recorded' })).toBeNull();
    await user.type(fatField(), '18.5');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose how body fat was measured.');
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('offers the tape-calculated methods and Jackson-Pollock, now that Settings holds the age (#2276)', async () => {
    await openTab();
    const calculated = within(methodSelect())
      .getAllByRole('option')
      .map((o) => o.textContent)
      .filter((t) => t?.includes('calculated'));
    expect(calculated).toEqual([
      'US Navy tape method (calculated from tape)',
      'Relative Fat Mass (calculated from tape)',
      'Jackson-Pollock seven-site (skinfolds) (calculated)',
    ]);
  });

  it('points to Physique settings when Jackson-Pollock is chosen and no age is set (#2276)', async () => {
    const user = await openTab();
    await user.selectOptions(methodSelect(), 'Jackson-Pollock seven-site (skinfolds) (calculated)');
    expect(await within(form()).findByText(/This method needs your age, which isn’t set\./)).toBeInTheDocument();
    expect(within(form()).getByRole('link', { name: 'Set your age in Physique settings' })).toHaveAttribute('href', '/settings/physique');
    expect(within(form()).getByText(/your seven skinfolds, recorded on one date, and your age/)).toBeInTheDocument();
  });

  it('fills in a live region that was there, empty, before the age was read (#2276)', async () => {
    let answer: (stored: Awaited<ReturnType<typeof fetchPhysiqueSettings>>) => void = () => {};
    mockPhysiqueSettings.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const user = await openTab();
    await user.selectOptions(methodSelect(), 'Jackson-Pollock seven-site (skinfolds) (calculated)');
    await waitFor(() => expect(mockPhysiqueSettings).toHaveBeenCalled());
    const regionsBefore = [...form().querySelectorAll('[aria-live]')];

    await act(async () => answer({ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null }));
    const hint = await within(form()).findByText(/This method needs your age, which isn’t set\./);
    const region = hint.closest('[aria-live]');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(regionsBefore).toContain(region);
  });

  it('says nothing about the age once one is set, and says when it could not be read (#2276)', async () => {
    mockPhysiqueSettings.mockResolvedValue({ age: 34, ageSetOn: '2026-12-01', settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null });
    const user = await openTab();
    await user.selectOptions(methodSelect(), 'Jackson-Pollock seven-site (skinfolds) (calculated)');
    await waitFor(() => expect(mockPhysiqueSettings).toHaveBeenCalled());
    // Let the read settle before asserting nothing is said, or this passes while it is in flight.
    await act(async () => {
      await mockPhysiqueSettings.mock.results[0]?.value;
    });
    expect(within(form()).queryByText(/This method needs your age/)).toBeNull();
    expect(within(form()).queryByRole('link', { name: 'Set your age in Physique settings' })).toBeNull();

    cleanup();
    mockPhysiqueSettings.mockRejectedValue(new Error('down'));
    const again = await openTab();
    await again.selectOptions(methodSelect(), 'Jackson-Pollock seven-site (skinfolds) (calculated)');
    expect(await within(form()).findByText(/We couldn’t read your age just now\./)).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('fetchPhysiqueSettings', expect.any(Error));
  });

  it('opens on the Measurements tab when asked to, as the Physique page links it (#2276)', () => {
    render(<HistoryTabs records={[]} tmEntries={[]} macrocycles={[]} unit="lbs" initialTab="measurements" />);
    expect(screen.getByRole('tab', { name: 'Measurements' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('form', { name: 'Record measurements' })).toBeInTheDocument();
  });

  it('links to the Physique page (#2276)', async () => {
    await openTab();
    expect(screen.getByRole('link', { name: 'See what your measurements show on the Physique page' })).toHaveAttribute('href', '/physique');
  });

  it('charts a Jackson-Pollock reading the API serves (#2275)', async () => {
    mockFatHistory.mockImplementation(async (method) =>
      method === 'jackson_pollock_7'
        ? { formula: 'male', methods: ['jackson_pollock_7', 'dexa'], method: 'jackson_pollock_7', readings: [{ date: '2026-11-02', method: 'jackson_pollock_7', percent: 14.6, calculated: true }] }
        : { formula: 'male', methods: ['jackson_pollock_7', 'dexa'], method: 'dexa', readings: [] },
    );
    const user = await openTab([fat('2026-11-01', 20, 'dexa')]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Body-fat method' }),
      'Jackson-Pollock seven-site (skinfolds) (calculated)',
    );
    const table = await screen.findByRole('table', { name: 'Body fat, Jackson-Pollock seven-site (skinfolds) by date, newest first' });
    expect(within(table).getAllByRole('row')[1]?.textContent).toBe('2026-11-0214.6 %');
  });

  it('keeps a latest row per method, and deletes a reading by its method', async () => {
    const mockDelete = deleteMeasurement as jest.MockedFunction<typeof deleteMeasurement>;
    mockDelete.mockReset().mockResolvedValue(undefined);
    const user = await openTab([fat('2026-11-01', 20, 'dexa'), fat('2026-11-01', 22, 'calipers')]);
    expect(latestRows()).toEqual([
      ['Body fat: Calipers (skinfold)', '22 %', '2026-11-01'],
      ['Body fat: DEXA (dual-energy X-ray absorptiometry)', '20 %', '2026-11-01'],
    ]);
    await user.click(latestButton('Delete Body fat: Calipers (skinfold) of 2026-11-01'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Body fat: Calipers (skinfold) of 2026-11-01' }));
    expect(mockDelete).toHaveBeenCalledWith('2026-11-01', 'body_fat', 'none', 'calipers');
    await waitFor(() =>
      expect(latestRows()).toEqual([['Body fat: DEXA (dual-energy X-ray absorptiometry)', '20 %', '2026-11-01']]),
    );
  });

  it("with two methods, filters the chart to the chosen method's history, starting on the newest reading's", async () => {
    const user = await openTab([
      fat('2026-10-01', 21, 'dexa'),
      fat('2026-11-01', 20, 'dexa'),
      fat('2026-11-15', 24, 'calipers'),
    ]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    const filter = screen.getByRole('combobox', { name: 'Body-fat method' });
    expect(filter).toHaveValue('calipers');
    expect(byDateRows()).toEqual([['2026-11-15', '24 %']]);
    await user.selectOptions(filter, 'DEXA (dual-energy X-ray absorptiometry)');
    expect(byDateRows()).toEqual([
      ['2026-11-01', '20 %'],
      ['2026-10-01', '21 %'],
    ]);
  });

  it("deletes an older body-fat reading by its method, leaving another method's reading of that date (#2167)", async () => {
    const mockDelete = deleteMeasurement as jest.MockedFunction<typeof deleteMeasurement>;
    mockDelete.mockReset().mockResolvedValue(undefined);
    const user = await openTab([
      fat('2026-11-20', 22, 'calipers'),
      fat('2026-11-06', 35, 'calipers'),
      fat('2026-11-06', 20, 'dexa'),
    ]);
    await user.click(byDateButton('Delete Body fat: Calipers (skinfold) of 2026-11-06'));
    await user.click(byDateButton('Confirm delete: Body fat: Calipers (skinfold) of 2026-11-06'));
    expect(mockDelete).toHaveBeenCalledWith('2026-11-06', 'body_fat', 'none', 'calipers');
    await waitFor(() => expect(byDateRows()).toEqual([['2026-11-20', '22 %']]));
    expect(latestRows()).toEqual([
      ['Body fat: Calipers (skinfold)', '22 %', '2026-11-20'],
      ['Body fat: DEXA (dual-energy X-ray absorptiometry)', '20 %', '2026-11-06'],
    ]);
  });

  /** An API answer with a US Navy and a Relative Fat Mass series beside a recorded one. */
  const calculatedHistory = async (method?: BodyFatMethod): Promise<BodyFatHistoryResponse> => {
    const reading = (date: string, of: BodyFatMethod, percent: number) => ({ date, method: of, percent, calculated: true });
    const readings = {
      us_navy: [reading('2026-11-02', 'us_navy', 18.1), reading('2026-11-20', 'us_navy', 17.3)],
      relative_fat_mass: [reading('2026-11-20', 'relative_fat_mass', 19.4)],
    }[method === 'relative_fat_mass' ? 'relative_fat_mass' : 'us_navy'];
    return { formula: 'male', methods: ['us_navy', 'relative_fat_mass', 'dexa'], method: method ?? 'us_navy', readings };
  };

  it('shows the newest calculated percentage for each calculated method, marked calculated, with no Delete (#2170)', async () => {
    mockFatHistory.mockImplementation(calculatedHistory);
    const user = await openTab([m('2026-11-20', 'chest', 40), m('2026-11-20', 'wrist', 7), fat('2026-11-01', 20, 'dexa')]);
    await screen.findByRole('rowheader', { name: /US Navy tape method \(calculated\)/ });
    const rows = latestRows();
    expect(rows).toEqual(
      expect.arrayContaining([
        ['Body fat: DEXA (dual-energy X-ray absorptiometry)', '20 %', '2026-11-01'],
        ['Body fat: US Navy tape method (calculated)', '17.3 %', '2026-11-20'],
        ['Body fat: Relative Fat Mass (calculated)', '19.4 %', '2026-11-20'],
      ]),
    );
    expect(screen.getByRole('rowheader', { name: /US Navy tape method/ })).toHaveTextContent(
      'The app calculates this from your height, neck and natural waist. To change it, correct those.',
    );
    expect(screen.getByRole('button', { name: 'How Body fat: US Navy tape method is calculated' })).toBeInTheDocument();
    const names = rows.map(([name]) => name);
    expect(names.indexOf('Body fat: US Navy tape method (calculated)')).toBe(
      names.indexOf('Body fat: DEXA (dual-energy X-ray absorptiometry)') + 1,
    );
    const latest = screen.getByRole('table', { name: 'Latest measurements' });
    expect(within(latest).getByRole('button', { name: /^Delete Body fat: DEXA/ })).toBeInTheDocument();
    for (const row of within(latest).getAllByRole('row', { name: /\(calculated\)/ })) {
      expect(within(row).queryByRole('button', { name: /^Delete/ })).toBeNull();
    }
    // Nor does the by-date table of a calculated method.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    await waitFor(() => expect(byDateRows()).toEqual([['2026-11-20', '17.3 %'], ['2026-11-02', '18.1 %']]));
    expect(within(byDateTable()).queryByRole('button')).toBeNull();
  });

  it('says so when a calculated percentage can’t be read, and still shows the recorded values (#2170)', async () => {
    mockFatHistory.mockImplementation(async (method) => {
      if (method === 'relative_fat_mass') throw new Error('offline');
      return calculatedHistory(method);
    });
    await openTab([fat('2026-11-01', 20, 'dexa')]);
    expect(await screen.findByText(/^We couldn’t load your calculated body fat just now/)).toBeInTheDocument();
    expect(latestRows()).toEqual([['Body fat: DEXA (dual-energy X-ray absorptiometry)', '20 %', '2026-11-01']]);
    expect(logClientError).toHaveBeenCalledWith('fetchBodyFatHistory', expect.any(Error));
  });

  it('shows no method filter with one method', async () => {
    // Two dates, so the chart is drawn (#2862).
    const user = await openTab([fat('2026-10-01', 21, 'dexa'), fat('2026-11-01', 20, 'dexa'), m('2026-11-01', 'chest', 40)]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    expect(screen.queryByRole('combobox', { name: 'Body-fat method' })).toBeNull();
    expect(screen.getByRole('img', { name: /^Body fat, DEXA .* over time/ })).toBeInTheDocument();
  });

  it('charts a calculated method from the API once it is offered', async () => {
    mockFatHistory.mockImplementation(async (method) =>
      method === 'us_navy'
        ? { formula: 'male', methods: ['us_navy', 'dexa'], method: 'us_navy', readings: [{ date: '2026-11-02', method: 'us_navy', percent: 17.3, calculated: true }] }
        : { formula: 'male', methods: ['us_navy', 'dexa'], method: 'dexa', readings: [] },
    );
    const user = await openTab([fat('2026-11-01', 20, 'dexa')]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Body-fat method' }), 'US Navy tape method (calculated)');
    const table = await screen.findByRole('table', { name: 'Body fat, US Navy tape method by date, newest first' });
    expect(within(table).getAllByRole('row')[1]?.textContent).toBe('2026-11-0217.3 %');
    expect(mockFatHistory).toHaveBeenCalledWith('us_navy');
  });

  it('asks for the formula, with the label and note from the proposal, when a calculated method is chosen and it is blank', async () => {
    const user = await openTab();
    await user.selectOptions(methodSelect(), 'US Navy tape method (calculated from tape)');
    expect(within(form()).queryByRole('spinbutton', { name: 'Body fat (%)' })).toBeNull();
    const prompt = await within(form()).findByRole('group', { name: 'Body-fat formula: male / female' });
    expect(prompt).toHaveAccessibleDescription(
      'These formulas were developed on groups of men and women. For most people, pick your sex at birth. If hormone therapy has changed your body composition, neither is validated for you; pick the one that matches your results from other methods, or use another method.',
    );
    await user.click(within(prompt).getByRole('radio', { name: 'Female' }));
    // The API answers the read after the save with the saved formula.
    mockFatHistory.mockResolvedValue({ ...NO_FAT_HISTORY, formula: 'female' });
    await user.click(within(prompt).getByRole('button', { name: 'Save formula' }));
    expect(mockSaveFormula).toHaveBeenCalledWith('female');
    await waitFor(() => expect(within(form()).queryByRole('group', { name: 'Body-fat formula: male / female' })).toBeNull());
    expect(await screen.findByText('Saved the body-fat formula: female.')).toBeInTheDocument();
    expect(await within(form()).findByText(/calculates this from your height, neck, natural waist and hips\. .* It uses the female formula\./)).toBeInTheDocument();
  });

  it('does not ask for the formula once it is set', async () => {
    mockFatHistory.mockResolvedValue({ ...NO_FAT_HISTORY, formula: 'male' });
    const user = await openTab();
    await user.selectOptions(methodSelect(), 'Relative Fat Mass (calculated from tape)');
    // Naming the formula shows the read has settled; until then the tab never asks for one (#2420).
    expect(await within(form()).findByText(/calculates this from your height and natural waist.* It uses the male formula\./)).toBeInTheDocument();
    expect(within(form()).queryByRole('group', { name: 'Body-fat formula: male / female' })).toBeNull();
  });

  it('shows the saved formula, and lets it be changed', async () => {
    mockFatHistory.mockResolvedValue({ ...NO_FAT_HISTORY, formula: 'male' });
    const user = await openTab();
    await waitFor(() => expect(mockFatHistory).toHaveBeenCalled());
    await user.selectOptions(methodSelect(), 'US Navy tape method (calculated from tape)');
    expect(await within(form()).findByText(/from your height, neck and natural waist\. .* It uses the male formula\./)).toBeInTheDocument();
    await user.click(within(form()).getByRole('button', { name: 'Change formula' }));
    const prompt = within(form()).getByRole('group', { name: 'Body-fat formula: male / female' });
    expect(within(prompt).getByRole('radio', { name: 'Male' })).toBeChecked();
    await user.click(within(prompt).getByRole('radio', { name: 'Female' }));
    await user.click(within(prompt).getByRole('button', { name: 'Save formula' }));
    expect(mockSaveFormula).toHaveBeenCalledWith('female');
  });

  it('never asks for the formula while the setting is unread or its read failed', async () => {
    let fail: (e: Error) => void = () => {};
    mockFatHistory.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    const user = await openTab();
    await user.selectOptions(methodSelect(), 'US Navy tape method (calculated from tape)');
    expect(within(form()).queryByRole('group', { name: 'Body-fat formula: male / female' })).toBeNull();
    fail(new Error('network'));
    expect(await within(form()).findByText(/couldn’t read your body-fat formula/)).toBeInTheDocument();
    expect(within(form()).queryByRole('group', { name: 'Body-fat formula: male / female' })).toBeNull();
    expect(logClientError).toHaveBeenCalledWith('fetchBodyFatHistory', expect.any(Error));
  });

  it('reads the body-fat history again for a body-fat source, not for another kind', async () => {
    const user = await openTab();
    await waitFor(() => expect(mockFatHistory).toHaveBeenCalledTimes(1));
    await user.type(within(form()).getByRole('spinbutton', { name: 'Chest (in)' }), '40');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await screen.findByText(/Saved 1 measurement/);
    expect(mockFatHistory).toHaveBeenCalledTimes(1);
    await user.type(within(form()).getByRole('spinbutton', { name: 'Natural waist (in)' }), '34');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await waitFor(() => expect(mockFatHistory).toHaveBeenCalledTimes(2));
  });

  it('starts the chart on the method the API says is newest, else breaks a same-date tie by list order', async () => {
    const readings = [fat('2026-11-01', 20, 'dexa'), fat('2026-11-01', 23, 'calipers')];
    let user = await openTab(readings);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    expect(screen.getByRole('combobox', { name: 'Body-fat method' })).toHaveValue('calipers');
    cleanup();
    mockFatHistory.mockResolvedValue({ ...NO_FAT_HISTORY, methods: ['dexa', 'calipers'] });
    user = await openTab(readings);
    await waitFor(() => expect(mockFatHistory).toHaveBeenCalled());
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Body fat');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Body-fat method' })).toHaveValue('dexa'));
  });

  it('clears a "Deleted" message once measurements are saved', async () => {
    const mockDelete = deleteMeasurement as jest.MockedFunction<typeof deleteMeasurement>;
    mockDelete.mockReset().mockResolvedValue(undefined);
    const user = await openTab([m('2026-11-01', 'chest', 40), m('2026-11-01', 'neck', 15)]);
    await user.click(latestButton('Delete Chest of 2026-11-01'));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-01' }));
    await screen.findByText('Deleted Chest of 2026-11-01.');
    await user.type(within(form()).getByRole('spinbutton', { name: 'Chest (in)' }), '41');
    await user.click(within(form()).getByRole('button', { name: 'Save measurements' }));
    await screen.findByText(/Saved 1 measurement/);
    expect(screen.queryByText('Deleted Chest of 2026-11-01.')).toBeNull();
  });
});

// The measurement chart with fewer than two dates or one value, as the weight chart after #2848 (#2862).
describe('Measurement chart with one date or one value (#2862)', () => {
  /** The chart's text labels: the value axis top to bottom, then the dates. */
  const chartLabels = () => [...document.querySelectorAll('svg text')].map((t) => t.textContent ?? '');

  it('draws no chart for readings on one date, says when one appears, and still lists them', async () => {
    const user = await openTab([m('2026-11-01', 'upper_arm', 14.5, 'left'), m('2026-11-01', 'upper_arm', 14.2, 'right')]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Upper arm');
    expect(screen.queryByRole('img')).toBeNull();
    expect(document.querySelector('svg')).toBeNull();
    expect(screen.getByText('The chart starts once readings are on two dates.')).toBeInTheDocument();
    // No line, so no line legend.
    expect(screen.queryByRole('list', { name: 'Lines' })).toBeNull();
    expect(byDateRows()).toEqual([['2026-11-01', '14.5 in', '14.2 in']]);
  });

  it('labels a value once when every reading has it', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 32), m('2026-11-10', 'chest', 32), m('2026-11-20', 'chest', 32)]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Chest');
    expect(screen.getByRole('img', { name: 'Chest over time, steady at 32 in' })).toBeInTheDocument();
    expect(chartLabels()).toEqual(['32 in', '2026-11-01', '2026-11-20']);
    expect(screen.queryByText(/two dates/)).toBeNull();
  });

  it('draws two or more distinct values as before, labelled at the top and bottom', async () => {
    const user = await openTab([m('2026-11-01', 'chest', 33), m('2026-11-10', 'chest', 32.5), m('2026-11-20', 'chest', 32)]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), 'Chest');
    expect(screen.getByRole('img', { name: 'Chest over time, between 32 and 33 in' })).toBeInTheDocument();
    // Each value label carries its unit, as the table does (#2864).
    expect(chartLabels()).toEqual(['33 in', '32 in', '2026-11-01', '2026-11-20']);
    expect(document.querySelectorAll('svg circle')).toHaveLength(3);
  });
});

// A small change in a measurement looks small: the axis spans at least a minimum per unit (#2965).
describe('Measurement chart value axis (#2965)', () => {
  // The chart is 200 tall with 24 above and below its plot, so the plot is 152 high, centred on 100.
  const heights = () => [...document.querySelectorAll('svg circle')].map((c) => Number(c.getAttribute('cy')));
  const valueLabels = () => [...document.querySelectorAll('svg text')].slice(0, 2);
  const chart = async (kind: string, label: string, values: [string, number][], unit?: BodyMeasurementResponse['unit'], lengths?: 'in' | 'cm') => {
    const user = await openTab(values.map(([d, v]) => m(d, kind, v, 'none', unit)), lengths);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Chart' }), label);
  };

  it.each([
    ['in', 'chest', 'Chest', 1, 2, undefined, 'in'],
    ['cm', 'chest', 'Chest', 2, 5, 'cm', 'cm'],
    ['%', 'body_fat', 'Body fat', 1, 5, '%', 'in'],
    ['mm', 'skinfold_triceps', 'Triceps skinfold', 2, 10, 'mm', 'in'],
  ] as const)('draws a small change in %s across its share of the minimum span, centred', async (_u, kind, label, change, span, unit, lengths) => {
    await chart(kind, label, [['2026-11-01', 40 + change], ['2026-11-20', 40]], unit, lengths);
    const [high, low] = heights();
    expect(low - high).toBeCloseTo((change / span) * 152);
    expect((high + low) / 2).toBeCloseTo(100);
  });

  it('uses the readings own range when it is wider than the minimum', async () => {
    await chart('chest', 'Chest', [['2026-10-01', 44], ['2026-11-01', 41], ['2026-11-20', 40]]);
    expect(heights()).toEqual([24, 138, 176]);
  });

  it('puts the highest and lowest labels level with their points, at least 16 apart', async () => {
    await chart('chest', 'Chest', [['2026-11-01', 40.1], ['2026-11-20', 40]]);
    const [high, low] = valueLabels().map((t) => Number(t.getAttribute('y')));
    expect(valueLabels().map((t) => t.textContent)).toEqual(['40.1 in', '40 in']);
    expect(low - high).toBeCloseTo(16);
    expect((high + low) / 2).toBeCloseTo(100);
  });

  it('keeps each label level with its point when the points are far apart', async () => {
    await chart('chest', 'Chest', [['2026-11-01', 42], ['2026-11-20', 40]]);
    const [high, low] = heights();
    expect(valueLabels().map((t) => Number(t.getAttribute('y')))).toEqual([high, low]);
  });
});

// The chart's viewBox is as wide as it renders, so a phone doesn't scale its labels down (#2863).
describe('Measurement chart width (#2863)', () => {
  const original = globalThis.ResizeObserver;
  afterEach(() => {
    globalThis.ResizeObserver = original;
  });

  it('takes the rendered width as its viewBox width', async () => {
    let report: ((width: number) => void) | undefined;
    globalThis.ResizeObserver = class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        report = (width) => this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    await openTab([m('2026-11-01', 'chest', 33), m('2026-11-20', 'chest', 32)]);
    const chart = screen.getByRole('img', { name: /^Chest over time/ });
    expect(chart).toHaveAttribute('viewBox', '0 0 600 200');
    act(() => report?.(340));
    expect(chart).toHaveAttribute('viewBox', '0 0 340 200');
  });
});

// Any date's values can be read from the measurement chart, by tap, click or keyboard (#2991).
describe('The measurement chart reads a picked date (#2991)', () => {
  const arms = [
    m('2026-11-01', 'upper_arm', 14.5, 'left'),
    m('2026-11-01', 'upper_arm', 14.2, 'right'),
    m('2026-11-20', 'upper_arm', 15, 'left'),
    m('2026-11-30', 'upper_arm', 15.2, 'left'),
    m('2026-11-30', 'upper_arm', 14.8, 'right'),
  ];
  const readout = () => screen.getByText(/^2026-11-\d\d: /);

  it('reads the newest date first, each side named with its unit, in a live line', async () => {
    await openTab(arms);
    expect(readout()).toHaveTextContent('2026-11-30: Left 15.2 in, Right 14.8 in');
    expect(readout()).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: 'Later date' })).toHaveAttribute('aria-disabled', 'true');
    // A ring for each side's point: round on the left, square on the right.
    const rings = [...screen.getByRole('img', { name: /^Upper arm over time/ }).querySelectorAll('rect[data-picked]')];
    expect(rings.map((r) => r.getAttribute('rx'))).toEqual(['7', '0']);
  });

  it('steps by keyboard through the dates, naming only the sides read that date', async () => {
    const user = await openTab(arms);
    const earlier = screen.getByRole('button', { name: 'Earlier date' });
    earlier.focus();
    await user.keyboard('{Enter}');
    expect(readout()).toHaveTextContent('2026-11-20: Left 15 in');
    expect(readout()).not.toHaveTextContent('Right');
    await user.keyboard('{Enter}');
    expect(readout()).toHaveTextContent('2026-11-01: Left 14.5 in, Right 14.2 in');
    expect(earlier).toHaveAttribute('aria-disabled', 'true');
    expect(earlier).toHaveFocus();
  });

  it('picks the date nearest a tap on the chart, and reads a one-value kind without a side', async () => {
    const user = await openTab([...arms, m('2026-11-01', 'chest', 40), m('2026-11-30', 'chest', 41)]);
    expect(readout()).toHaveTextContent('2026-11-30: 41 in');
    const chart = screen.getByRole('img', { name: /^Chest over time/ });
    jest.spyOn(chart, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 600 } as DOMRect);
    // 2026-11-01 is at 72; a tap at 90 is nearest it, not on it.
    act(() => {
      chart.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 90 }));
    });
    expect(readout()).toHaveTextContent('2026-11-01: 40 in');
    // Another kind with a reading that date keeps it picked.
    const picker = screen.getByRole('combobox', { name: 'Chart' });
    await user.selectOptions(picker, 'Upper arm');
    expect(readout()).toHaveTextContent('2026-11-01: Left 14.5 in, Right 14.2 in');
    // One without reads its own newest: Chest has no 2026-11-20.
    await user.click(screen.getByRole('button', { name: 'Later date' }));
    expect(readout()).toHaveTextContent('2026-11-20: Left 15 in');
    await user.selectOptions(picker, 'Chest');
    expect(readout()).toHaveTextContent('2026-11-30: 41 in');
  });
});
