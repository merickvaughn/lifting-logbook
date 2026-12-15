import 'server-only';

import { fetchAllLiftMetadata } from '@/lib/api';
import type { LifterDemoLink } from '@/lib/lifterDemoUrl';

/**
 * The lifter's own how-to links (#2293), in one read for every lift a page shows; `caller` names
 * the page in the console line. `read` is a page's own metadata read, when it already makes one.
 * A failed read gives none, so each lift keeps the catalog's video or the search link.
 */
export function loadLifterDemoLinks(
  caller: string,
  read: ReturnType<typeof fetchAllLiftMetadata> = fetchAllLiftMetadata(),
): Promise<LifterDemoLink[]> {
  return read.then(
    (rows) => rows.map(({ lift, demoUrl }) => ({ lift, demoUrl })),
    // fallback-covered-by: apps/web/lib/__tests__/lifterDemoUrl.test.ts
    (err: unknown) => {
      console.error(`[${caller}] lift metadata fetch failed, showing no how-to link of the lifter's own`, err);
      return [];
    },
  );
}
