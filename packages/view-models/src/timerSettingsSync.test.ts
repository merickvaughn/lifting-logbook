import { defaultTimerSettings, normalizeTimerSettings } from '@lifting-logbook/core';
import type { TimerSettings } from '@lifting-logbook/core';
import type { PutTimerSettingsRequest } from '@lifting-logbook/types';
import { saveTimerSettings, syncTimerSettings } from './timerSettingsSync';
import type { TimerSettingsLocal, TimerSettingsServer } from './timerSettingsSync';

function fakes(serverSettings: Record<string, unknown> | null | Error, saved: TimerSettings | null) {
  const server: jest.Mocked<TimerSettingsServer> = {
    fetchTimerSettings: jest.fn(async () => {
      if (serverSettings instanceof Error) throw serverSettings;
      return { settings: serverSettings };
    }),
    putTimerSettings: jest.fn(async (_body: PutTimerSettingsRequest): Promise<unknown> => ({ settings: null })),
  };
  const local: jest.Mocked<TimerSettingsLocal> = {
    hasSaved: jest.fn(() => saved !== null),
    load: jest.fn(async () => saved ?? defaultTimerSettings()),
    save: jest.fn(async (_settings: TimerSettings) => undefined),
  };
  return { server, local, onUploadError: jest.fn() };
}

const mine: TimerSettings = { ...defaultTimerSettings(), preset: 'Strength' };

describe('syncTimerSettings (#962, #3149)', () => {
  it('returns the server’s settings, normalized, and uploads nothing', async () => {
    const { server, local, onUploadError } = fakes({ preset: 'Hypertrophy' }, mine);
    await expect(syncTimerSettings(server, local, onUploadError)).resolves.toEqual(
      normalizeTimerSettings({ preset: 'Hypertrophy' }),
    );
    expect(server.putTimerSettings).not.toHaveBeenCalled();
  });

  it('uploads the settings saved on this device when the server has none, and keeps them', async () => {
    const { server, local, onUploadError } = fakes(null, mine);
    await expect(syncTimerSettings(server, local, onUploadError)).resolves.toBeNull();
    expect(server.putTimerSettings).toHaveBeenCalledWith({ settings: { ...mine } });
  });

  it('uploads nothing when neither the server nor the device has settings', async () => {
    const { server, local, onUploadError } = fakes(null, null);
    await expect(syncTimerSettings(server, local, onUploadError)).resolves.toBeNull();
    expect(server.putTimerSettings).not.toHaveBeenCalled();
  });

  it('keeps the local settings, reporting nothing, when the server can’t be reached', async () => {
    const { server, local, onUploadError } = fakes(new Error('offline'), mine);
    await expect(syncTimerSettings(server, local, onUploadError)).resolves.toBeNull();
    expect(onUploadError).not.toHaveBeenCalled();
  });

  it('reports a failed upload of the device’s settings', async () => {
    const { server, local, onUploadError } = fakes(null, mine);
    const failure = new Error('500');
    server.putTimerSettings.mockRejectedValueOnce(failure);
    await syncTimerSettings(server, local, onUploadError);
    expect(onUploadError).toHaveBeenCalledWith(failure, { action: 'upload-local' });
  });
});

describe('saveTimerSettings (#962, #3149)', () => {
  it('saves on the device, then on the server', async () => {
    const { server, local, onUploadError } = fakes(null, null);
    await saveTimerSettings(mine, server, local, onUploadError);
    expect(local.save).toHaveBeenCalledWith(mine);
    expect(server.putTimerSettings).toHaveBeenCalledWith({ settings: { ...mine } });
  });

  it('keeps the device’s copy and reports a failed server save', async () => {
    const { server, local, onUploadError } = fakes(null, null);
    const failure = new Error('offline');
    server.putTimerSettings.mockRejectedValueOnce(failure);
    await expect(saveTimerSettings(mine, server, local, onUploadError)).resolves.toBeUndefined();
    expect(local.save).toHaveBeenCalledWith(mine);
    expect(onUploadError).toHaveBeenCalledWith(failure);
  });

  it('sends one upload at a time, and only the newest of those waiting (#3374)', async () => {
    const { server, local, onUploadError } = fakes(null, null);
    let release: () => void = () => undefined;
    server.putTimerSettings.mockImplementationOnce(
      () => new Promise<unknown>((resolve) => (release = () => resolve(null))),
    );
    const second = { ...mine, preset: 'second' };
    const third = { ...mine, preset: 'third' };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const saves = [saveTimerSettings(mine, server, local, onUploadError)];
    await tick();
    expect(server.putTimerSettings).toHaveBeenCalledTimes(1);
    saves.push(saveTimerSettings(second, server, local, onUploadError));
    saves.push(saveTimerSettings(third, server, local, onUploadError));
    await tick();
    expect(server.putTimerSettings).toHaveBeenCalledTimes(1);
    release();
    await Promise.all(saves);
    expect(server.putTimerSettings).toHaveBeenCalledTimes(2);
    expect(server.putTimerSettings).toHaveBeenLastCalledWith({ settings: { ...third } });
  });

  it('keeps that order when the app builds a new API client mid-save (#3374)', async () => {
    const { server, local, onUploadError } = fakes(null, null);
    const { server: rebuilt } = fakes(null, null);
    let release: () => void = () => undefined;
    server.putTimerSettings.mockImplementationOnce(
      () => new Promise<unknown>((resolve) => (release = () => resolve(null))),
    );
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const first = saveTimerSettings(mine, server, local, onUploadError);
    await tick();
    const second = saveTimerSettings({ ...mine, preset: 'second' }, rebuilt, local, onUploadError);
    await tick();
    expect(rebuilt.putTimerSettings).not.toHaveBeenCalled();
    release();
    await Promise.all([first, second]);
    expect(rebuilt.putTimerSettings).toHaveBeenCalledTimes(1);
  });
});
