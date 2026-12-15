import { Logger } from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { parsePhysiqueSettings, storedPhysiqueSettings, type PhysiqueSettings } from '@lifting-logbook/core';

/**
 * Stored Physique settings as the checks use them (#2275), as core's `storedPhysiqueSettings` reads
 * them: every default when the stored value no longer parses. That fallback is recorded, without
 * the stored value or the parse problem, which names settings, so a renamed setting that resets
 * lifters' settings shows in Loki and Tempo: a warn log line and the span attribute
 * `physique.settings.invalid_stored`.
 */
export function readStoredPhysiqueSettings(stored: unknown, logger: Logger): PhysiqueSettings {
  if (stored !== null && stored !== undefined && parsePhysiqueSettings(stored).problem !== null) {
    trace.getActiveSpan()?.setAttribute('physique.settings.invalid_stored', true);
    logger.warn('Stored Physique settings no longer parse; every default applies');
  }
  return storedPhysiqueSettings(stored);
}
