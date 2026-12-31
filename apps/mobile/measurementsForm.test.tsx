import { addDaysUTC, localToday, parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import type { BodyMeasurementResponse, UserSettingsResponse } from '@lifting-logbook/types';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { ChoiceSheet } from './components/ChoiceSheet';
import { MeasurementsForm } from './components/MeasurementsForm';
import { Screen } from './components/Screen';
import { ThemeProvider } from './theme';

jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/physique' }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

// #3210: the Physique tab records body measurements itself, with the web form's rules.
const SETTINGS: UserSettingsResponse = {
  activeProgram: null,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: 'lbs',
  lengthUnit: 'in',
  defaultProgression: null,
  bodyFatFormula: null,
  midThighDistanceCm: 15,
  phaseSuggestionDays: 14,
  complianceGoal: 90,
};
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = global.fetch;

/** What the lifter has recorded before. */
let recorded: Partial<BodyMeasurementResponse>[];
/** How a save answers. */
let saving: 'ok' | 'refused' | 'offline';
/** The age Physique settings hold. */
let age: number | null;
let fetchMock: jest.Mock;

beforeEach(() => {
  resetClerk();
  recorded = [{ date: '2026-12-01', kind: 'neck', side: 'none', value: 15, unit: 'in' }];
  saving = 'ok';
  age = null;
  fetchMock = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/measurements?')) return json(recorded);
    if (url.includes('/measurements/')) {
      if (saving === 'offline') return Promise.reject(new TypeError('Network request failed'));
      if (saving === 'refused') {
        return json({ statusCode: 400, error: 'Bad Request', code: 'invalid-input', message: 'values[0]: Neck must be at most 40 in.' }, 400);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.endsWith('/users/me/settings/physique')) return json({ age });
    if (url.endsWith('/users/me/settings') && init?.method === 'PATCH') return json({ ...SETTINGS, ...JSON.parse(String(init.body)) });
    return json({ code: 'not-found', message: `no stub for ${url}` }, 404);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function showForm(onSaved = jest.fn()) {
  render(
    <ThemeProvider>
      <Screen>
        <MeasurementsForm settings={SETTINGS} onSaved={onSaved} />
      </Screen>
    </ThemeProvider>,
  );
  await screen.findByRole('button', { name: 'Measurements you record, 1 kind' });
  return onSaved;
}

const open = (legend: RegExp) => fireEvent.press(screen.getByRole('button', { name: legend }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const saves = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
const yesterday = () => toIsoDate(addDaysUTC(parseIsoDate(localToday()), -1));

it('puts the kinds the lifter records first, open, and every other group closed', async () => {
  await showForm();
  expect(screen.getByRole('button', { name: 'Measurements you record, 1 kind' }).props.accessibilityState).toMatchObject({ expanded: true });
  expect(screen.getByLabelText('Neck (collar) (in)')).toBeTruthy();
  const around = screen.getByRole('button', { name: /^Around the body, / });
  expect(around.props.accessibilityState).toMatchObject({ expanded: false });
  expect(screen.queryByLabelText('Chest (in)')).toBeNull();
  open(/^Around the body, /);
  expect(screen.getByLabelText('Chest (in)')).toBeTruthy();
  // Neck is the lifter's own, so it isn't in its group as well.
  expect(screen.getAllByLabelText('Neck (collar) (in)')).toHaveLength(1);
});

// spec: requirement-149, requirement-150
it('saves a limb by side, a flat span as around and body fat with its method, for the chosen day', async () => {
  const onSaved = await showForm();
  fireEvent.press(screen.getByRole('button', { name: /^Earlier day, / }));
  expect(screen.getByText(`For yesterday, ${yesterday()}`)).toBeTruthy();
  type('Neck (collar) (in)', '15.5');
  open(/^Around the body, /);
  fireEvent.press(screen.getByRole('button', { name: 'Upper arm: add other side' }));
  type('Upper arm, left (in)', '14');
  type('Upper arm, right (in)', '14,2');
  fireEvent.press(screen.getAllByRole('tab', { name: 'Flat' })[0]);
  type('Chest (in, flat)', '20');
  expect(screen.getByText('Flat 20 in → saves 40 in around')).toBeTruthy();
  open(/^Body composition, /);
  fireEvent.press(screen.getByRole('button', { name: 'Method: Choose…' }));
  fireEvent.press(screen.getByRole('radio', { name: 'DEXA (dual-energy X-ray absorptiometry)' }));
  type('Body fat (%)', '18');
  fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));

  expect(
    await screen.findByText(
      `Saved 5 measurements for ${yesterday()}: Neck (collar) 15.5 in; Chest 40 in around (from 20 in flat); Upper arm (left) 14 in; Upper arm (right) 14.2 in; Body fat: DEXA (dual-energy X-ray absorptiometry) 18 %.`,
    ),
  ).toBeTruthy();
  const [[url, init]] = saves() as [[string, RequestInit]];
  expect(url).toMatch(new RegExp(`/measurements/${yesterday()}$`));
  expect(JSON.parse(String(init.body))).toEqual({
    values: [
      { kind: 'neck', side: 'none', value: 15.5, unit: 'in' },
      { kind: 'chest', side: 'none', value: 40, unit: 'in' },
      { kind: 'upper_arm', side: 'left', value: 14, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 14.2, unit: 'in' },
      { kind: 'body_fat', side: 'none', value: 18, unit: '%', method: 'dexa' },
    ],
  });
  // The screen reads its findings again, and the fields are cleared for the next entry.
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Neck (collar) (in)').props.value).toBe('');
  // Saving the same again says so.
  type('Neck (collar) (in)', '15.5');
  fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));
  expect(await screen.findByText(/^Saved 1 measurement for /)).toBeTruthy();
});

it('refuses an empty form, a value that isn’t a number above 0, and body fat with no method, without a request', async () => {
  await showForm();
  const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter at least one measurement.');
  type('Neck (collar) (in)', '0');
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('Neck (collar) needs a number above 0.');
  type('Neck (collar) (in)', '');
  open(/^Body composition, /);
  type('Body fat (%)', '18');
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose how body fat was measured.');
  expect(saves()).toHaveLength(0);
});

it('says why a save failed: the API’s words naming the field, or the connection', async () => {
  await showForm();
  type('Neck (collar) (in)', '99');
  saving = 'refused';
  fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Neck must be at most 40 in.');
  saving = 'offline';
  fireEvent.press(screen.getByRole('button', { name: 'Save measurements' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the measurements. Check your connection and try again.'));
  // Nothing typed is lost.
  expect(screen.getByLabelText('Neck (collar) (in)').props.value).toBe('99');
});

it('says what a calculated method is worked out from, and asks for the body-fat formula when none is set', async () => {
  await showForm();
  open(/^Body composition, /);
  fireEvent.press(screen.getByRole('button', { name: 'Method: Choose…' }));
  fireEvent.press(screen.getByRole('radio', { name: 'US Navy tape method (calculated from tape)' }));
  expect(screen.getByText(/^The app calculates this from your height, neck and natural waist, and your hips too with the female formula\./)).toBeTruthy();
  // No percentage to type.
  expect(screen.queryByLabelText('Body fat (%)')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Save formula' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose male or female to save.');
  fireEvent.press(screen.getByRole('tab', { name: 'Female' }));
  fireEvent.press(screen.getByRole('button', { name: 'Save formula' }));
  expect(await screen.findByText('Saved the body-fat formula: female.')).toBeTruthy();
  const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH');
  expect(JSON.parse(String((patch?.[1] as RequestInit).body))).toEqual({ bodyFatFormula: 'female' });
  expect(screen.getByText(/your height, neck, natural waist and hips\. Record those here; no percentage is saved\. It uses the female formula\./)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Change formula' })).toBeTruthy();
});

it('says where to set the age Jackson-Pollock needs', async () => {
  await showForm();
  open(/^Body composition, /);
  // Jest draws the sheet's first ten options only, and this is the eleventh: choose it as the sheet does.
  act(() => screen.UNSAFE_getByType(ChoiceSheet).props.onChange('jackson_pollock_7'));
  expect(screen.getByRole('button', { name: 'Method: Jackson-Pollock seven-site (skinfolds) (calculated)' })).toBeTruthy();
  expect(await screen.findByText('This method needs your age, which isn’t set.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Set your age in Physique settings on the web' })).toBeTruthy();
});
