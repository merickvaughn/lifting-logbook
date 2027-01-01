import type { SupplementExportColumn } from '@lifting-logbook/core';
import { EXPORT_COLUMNS_KEY, storedExportColumns } from '@lifting-logbook/view-models/supplements';
import { File, Paths } from 'expo-file-system';

import { logSupplementError } from './logSupplementError';

/*
 * The supplement export's columns last chosen on this phone (#3307), as the web keeps them in
 * localStorage under the same key: a small JSON file in the app's document folder, as the timer's
 * storage is (`timerStorage.ts`). A file that can't be read reads as none stored, and one that
 * can't be written keeps the choice for this visit only, as on the web.
 */

const file = () => new File(Paths.document, `${EXPORT_COLUMNS_KEY}.json`);

/** The stored columns, or the owner's minimum set. */
export async function readExportColumns(): Promise<SupplementExportColumn[]> {
  try {
    const f = file();
    return storedExportColumns(f.exists ? await f.text() : null);
  } catch (err) {
    logSupplementError('exportColumnsRead', err);
    return storedExportColumns(null);
  }
}

export function writeExportColumns(columns: readonly SupplementExportColumn[]): void {
  try {
    const f = file();
    if (!f.exists) f.create();
    f.write(JSON.stringify(columns));
  } catch (err) {
    logSupplementError('exportColumnsWrite', err);
  }
}
