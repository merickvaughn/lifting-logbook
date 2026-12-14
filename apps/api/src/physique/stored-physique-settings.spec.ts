import { Logger } from '@nestjs/common';
import { trace, type Span } from '@opentelemetry/api';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import { readStoredPhysiqueSettings } from './stored-physique-settings';

// Stored Physique settings that no longer parse fall back to every default (#2275): the fallback is
// recorded as a count-only signal, never the stored value.
describe('readStoredPhysiqueSettings (#2275)', () => {
  const STORED_SECRET = 'stored-secret-value';
  let logger: Logger;
  let warn: jest.SpyInstance;
  let setAttribute: jest.Mock;

  beforeEach(() => {
    logger = new Logger('test');
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    setAttribute = jest.fn();
    jest.spyOn(trace, 'getActiveSpan').mockReturnValue({ setAttribute } as unknown as Span);
  });

  afterEach(() => jest.restoreAllMocks());

  it('uses every default for a stored value that no longer parses, and records that without the value', () => {
    const stored = { leftRight: { thresholdPercent: 4 }, renamedSetting: STORED_SECRET };
    expect(readStoredPhysiqueSettings(stored, logger)).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    expect(setAttribute).toHaveBeenCalledWith('physique.settings.invalid_stored', true);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    for (const leaked of [STORED_SECRET, 'renamedSetting', 'thresholdPercent']) expect(logged).not.toContain(leaked);
  });

  it('records nothing for stored settings that parse, or none stored', () => {
    expect(readStoredPhysiqueSettings({ leftRight: { thresholdPercent: 4 } }, logger).leftRight.thresholdPercent).toBe(4);
    expect(readStoredPhysiqueSettings(null, logger)).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    expect(setAttribute).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});
