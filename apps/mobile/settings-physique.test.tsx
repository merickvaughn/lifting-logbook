import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import type { LiftAliasResponse, PhysiqueSettingsResponse } from '@lifting-logbook/types';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import LiftAliasesScreen from './app/(authed)/settings/lift-aliases';
import PhysiqueSettingsScreen from './app/(authed)/settings/physique';
import RootLayout from './app/_layout';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings: { initialRouteName: '(tabs)' } },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/settings/physique': PhysiqueSettingsScreen,
  '(authed)/settings/lift-aliases': LiftAliasesScreen,
};

let stored: PhysiqueSettingsResponse;
let patches: { url: string; body: Record<string, unknown> }[];
let failPhysiqueRead: boolean;
let failPhysiqueSave: number | null;
/** The lifter's weight unit from `GET /users/me/settings`, or `'fail'` for a failed read. */
let userUnit: 'lbs' | 'kg' | 'fail';
/** When set, a save waits for this before answering. */
let holdSave: Promise<void> | null;
let aliases: LiftAliasResponse[];
let deletes: string[];
let failDelete: boolean;
let failAliasRead: boolean;

const alias = (id: string, name: string, lift: string): LiftAliasResponse => ({
  id,
  name,
  liftId: lift.toLowerCase().replace(/ /g, '-'),
  lift,
});

const realFetch = global.fetch;
beforeEach(() => {
  stored = {
    age: 34,
    ageSetOn: '2026-01-02',
    settings: DEFAULT_PHYSIQUE_SETTINGS,
    maintenanceRange: { bottom: 170, top: 180, unit: 'lbs' },
  };
  patches = [];
  failPhysiqueRead = false;
  failPhysiqueSave = null;
  userUnit = 'lbs';
  holdSave = null;
  aliases = [alias('a-2', 'Incl. Bench', 'Incline Bench Press'), alias('a-1', 'Sqaut', 'Back Squat')];
  deletes = [];
  failDelete = false;
  failAliasRead = false;
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    if (url.includes('/users/me/settings/physique')) {
      if (init?.method === 'PATCH') {
        if (failPhysiqueSave) return json({ message: 'Server error' }, failPhysiqueSave);
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patches.push({ url, body });
        stored = {
          ...stored,
          ...('age' in body ? { age: body.age as number | null, ageSetOn: body.age === null ? null : '2026-12-30' } : {}),
          ...('maintenanceRange' in body ? { maintenanceRange: body.maintenanceRange as PhysiqueSettingsResponse['maintenanceRange'] } : {}),
          settings: (body.settings as PhysiqueSettingsResponse['settings'] | null) ?? DEFAULT_PHYSIQUE_SETTINGS,
        };
        return holdSave ? holdSave.then(() => json(stored)) : json(stored);
      }
      return failPhysiqueRead ? json({ message: 'Server error' }, 503) : json(stored);
    }
    if (url.endsWith('/users/me/settings')) {
      return userUnit === 'fail' ? json({ message: 'Server error' }, 503) : json({ unit: userUnit, lengthUnit: 'in' });
    }
    if (url.includes('/lifts/aliases/') && init?.method === 'DELETE') {
      if (failDelete) return json({ message: 'Server error' }, 500);
      const id = decodeURIComponent(url.split('/lifts/aliases/')[1] ?? '');
      deletes.push(id);
      aliases = aliases.filter((a) => a.id !== id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.endsWith('/lifts/aliases')) return failAliasRead ? json({ message: 'Server error' }, 503) : json(aliases);
    return json({});
  }) as typeof fetch;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save Physique settings' }));

// spec: requirement-328

describe('Settings → Physique (#3378)', () => {
  it('sends the settings whole, and leaves out an age and range that didn’t change', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.press(await screen.findByRole('checkbox', { name: 'Compare left and right' }));
    save();
    await screen.findByText('Saved your Physique settings.');
    expect(patches).toHaveLength(1);
    expect(patches[0]!.url).toMatch(/\/users\/me\/settings\/physique\?today=\d{4}-\d{2}-\d{2}$/);
    expect(patches[0]!.body).toEqual({
      settings: {
        ...DEFAULT_PHYSIQUE_SETTINGS,
        leftRight: { ...DEFAULT_PHYSIQUE_SETTINGS.leftRight, enabled: !DEFAULT_PHYSIQUE_SETTINGS.leftRight.enabled },
        ratio: { enabled: DEFAULT_PHYSIQUE_SETTINGS.ratio.enabled, bands: {} },
      },
    });
  });

  it('sends a changed age and range', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.changeText(await screen.findByLabelText('Age (whole years)'), '35');
    fireEvent.changeText(screen.getByLabelText('Top (lb)'), '185');
    save();
    await screen.findByText('Saved your Physique settings.');
    expect(patches[0]!.body).toMatchObject({ age: 35, maintenanceRange: { bottom: 170, top: 185, unit: 'lbs' } });
  });

  it('refuses one range edge alone, naming it, without sending', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.changeText(await screen.findByLabelText('Top (lb)'), '');
    save();
    const message = 'Enter both the bottom and the top of the range, or leave both empty to clear it.';
    // Beside the field, and again by Save, which may be a long way down the screen.
    expect(await screen.findAllByText(message)).toHaveLength(2);
    expect(patches).toEqual([]);
  });

  it('refuses a number out of range and a band whose lowest is above its highest', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.changeText(await screen.findByLabelText('Age (whole years)'), '7');
    save();
    expect((await screen.findAllByText(/^Age must be a whole number from \d+ to \d+\.$/)).length).toBe(2);
    fireEvent.changeText(screen.getByLabelText('Age (whole years)'), '34');
    fireEvent.changeText(screen.getByLabelText('Shoulders to waist, lowest'), '1.6');
    fireEvent.changeText(screen.getByLabelText('Shoulders to waist, highest'), '1.4');
    save();
    expect((await screen.findAllByText(/: the lowest must not be above the highest\.$/)).length).toBe(2);
    expect(patches).toEqual([]);
  });

  it('converts the typed edges when the unit changes, and gives them back exactly', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    await screen.findByLabelText('Bottom (lb)');
    fireEvent.press(screen.getByRole('tab', { name: 'kg' }));
    expect(screen.getByLabelText('Bottom (kg)').props.value).toBe('77.11');
    fireEvent.press(screen.getByRole('tab', { name: 'lbs' }));
    expect(screen.getByLabelText('Bottom (lb)').props.value).toBe('170');
    expect(screen.getByLabelText('Top (lb)').props.value).toBe('180');
  });

  it('restores the defaults by sending no settings', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.press(await screen.findByRole('button', { name: 'Restore defaults' }));
    await screen.findByText('Restored the default Physique settings.');
    expect(patches.map((p) => p.body)).toEqual([{ settings: null }]);
  });

  it('keeps the entry and says so when the save fails', async () => {
    failPhysiqueSave = 500;
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.changeText(await screen.findByLabelText('Age (whole years)'), '35');
    save();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Couldn’t save. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByLabelText('Age (whole years)').props.value).toBe('35');
    // Health data: the warning names the operation only.
    expect(console.warn).toHaveBeenCalledWith('[settings] physique settings save failed');
  });

  it('reads a decimal comma as a point', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    fireEvent.changeText(await screen.findByLabelText('Top (lb)'), '185,5');
    expect(screen.getByLabelText('Top (lb)').props.value).toBe('185.5');
    save();
    await screen.findByText('Saved your Physique settings.');
    expect(patches[0]!.body).toMatchObject({ maintenanceRange: { bottom: 170, top: 185.5, unit: 'lbs' } });
  });

  it('counts two quick taps on two areas, before the screen redraws', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    const [first, second] = (await screen.findAllByRole('checkbox')).filter((c) =>
      /^(Chest|Waist|Upper arm|Forearm|Thigh|Calf|Neck|Shoulders)/.test(String(c.props.accessibilityLabel)),
    );
    // One act: both taps land before React redraws, as a quick double tap can on a phone.
    act(() => {
      fireEvent.press(first!);
      fireEvent.press(second!);
    });
    save();
    await screen.findByText('Saved your Physique settings.');
    const areas = (patches[0]!.body.settings as { frame: { areas: Record<string, boolean> } }).frame.areas;
    expect(Object.values(areas).filter(Boolean)).toHaveLength(
      Object.values(DEFAULT_PHYSIQUE_SETTINGS.frame.areas).filter(Boolean).length + 2,
    );
  });

  it('locks the form while a save runs', async () => {
    let release = () => undefined as void;
    holdSave = new Promise<void>((r) => {
      release = r;
    });
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    await screen.findByLabelText('Age (whole years)');
    save();
    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeTruthy();
    expect(screen.getByLabelText('Age (whole years)').props.editable).toBe(false);
    expect(screen.getByLabelText('Shoulders to waist, lowest').props.editable).toBe(false);
    expect(screen.getByRole('checkbox', { name: 'Compare left and right' }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole('tab', { name: 'kg' }).props.accessibilityState).toMatchObject({ disabled: true });
    release();
    await screen.findByText('Saved your Physique settings.');
    expect(patches).toHaveLength(1);
    expect(screen.getByLabelText('Age (whole years)').props.editable).toBe(true);
  });

  it('starts a range not yet set in the lifter’s weight unit', async () => {
    stored = { ...stored, maintenanceRange: null };
    userUnit = 'kg';
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    expect(await screen.findByLabelText('Bottom (kg)')).toBeTruthy();
  });

  it('starts a range not yet set in lb, and warns, when the weight unit can’t be read', async () => {
    stored = { ...stored, maintenanceRange: null };
    userUnit = 'fail';
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    expect(await screen.findByLabelText('Bottom (lb)')).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[settings] user settings read failed; the range unit starts at the default');
  });

  it('shows no form when the read fails, and offers Retry', async () => {
    failPhysiqueRead = true;
    renderRouter(ROUTES, { initialUrl: '/settings/physique' });
    expect(await screen.findByText('Couldn’t load your Physique settings. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save Physique settings' })).toBeNull();
    failPhysiqueRead = false;
    fireEvent.press(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Save Physique settings' })).toBeTruthy();
  });
});

describe('Settings → Lift Aliases (#3378)', () => {
  it('lists each alias with its lift and removes one', async () => {
    renderRouter(ROUTES, { initialUrl: '/settings/lift-aliases' });
    expect(await screen.findByText('Incline Bench Press', { exact: false })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove Sqaut' }));
    await screen.findByText('Removed Sqaut.');
    expect(deletes).toEqual(['a-1']);
    expect(screen.queryByRole('button', { name: 'Remove Sqaut' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Incl. Bench' })).toBeTruthy();
  });

  it('keeps the alias and says so when a remove fails', async () => {
    failDelete = true;
    renderRouter(ROUTES, { initialUrl: '/settings/lift-aliases' });
    fireEvent.press(await screen.findByRole('button', { name: 'Remove Sqaut' }));
    expect(await screen.findByText('Couldn’t remove the alias. Try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Sqaut' })).toBeTruthy();
    // The operation only: the error's text can carry an alias's spelling.
    expect(console.warn).toHaveBeenCalledWith('[settings] lift alias remove failed');
  });

  it('says so when there are none', async () => {
    aliases = [];
    renderRouter(ROUTES, { initialUrl: '/settings/lift-aliases' });
    expect(await screen.findByText('No aliases yet.')).toBeTruthy();
  });

  it('shows no list when the read fails, and offers Retry', async () => {
    failAliasRead = true;
    renderRouter(ROUTES, { initialUrl: '/settings/lift-aliases' });
    expect(await screen.findByText('Couldn’t load your lift aliases. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByText('No aliases yet.')).toBeNull();
    failAliasRead = false;
    fireEvent.press(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Remove Sqaut' })).toBeTruthy();
  });
});
