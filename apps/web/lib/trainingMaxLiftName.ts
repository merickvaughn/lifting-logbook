import { builtInLiftFor } from '@lifting-logbook/core';
import type { CustomLiftResponse } from '@lifting-logbook/types';

/**
 * The name a training max's `lift` reads as. A max is usually stored by lift id, so a custom
 * lift or a built-in stored that way shows its name (#1291); one stored by name keeps it.
 */
export function trainingMaxLiftName(lift: string, customLifts: readonly Pick<CustomLiftResponse, 'id' | 'name'>[]): string {
  const custom = customLifts.find((l) => l.id === lift);
  if (custom) return custom.name;
  const builtIn = builtInLiftFor(lift);
  return builtIn?.id === lift ? builtIn.name : lift;
}
