import 'server-only';

import { fetchAllLiftMetadata } from '@/lib/api';
import type { LifterDemoLink } from '@/lib/lifterDemoUrl';
import { withTimeout } from '@/lib/with-timeout';

/**
 * How long a page waits for the links. A latency budget for an optional link, sized like
 * `VOLUME_INPUTS_TIMEOUT_MS` for the same read: the api-client's own 30 s abort would hold the
 * whole page that long.
 */
export const DEMO_LINKS_TIMEOUT_MS = 1500;

/**
 * The lifter's own how-to links (#2293), in one read for every lift a page shows; `caller` names
 * the page in the console line. `read` is a page's own metadata read, when it already makes one.
 * A failed or slow read gives none, so each lift keeps the catalog's video or the search link.
 */
export function loadLifterDemoLinks(
  caller: string,
  read: ReturnType<typeof fetchAllLiftMetadata> = fetchAllLiftMetadata(),
): Promise<LifterDemoLink[]> {
  const links = read.then(
    (rows): LifterDemoLink[] => rows.map(({ lift, demoUrl }) => ({ lift, demoUrl })),
    // fallback-covered-by: apps/web/lib/__tests__/lifterDemoUrl.test.ts
    (err: unknown) => {
      console.error(`[${caller}] lift metadata fetch failed, showing no how-to link of the lifter's own`, err);
      return [];
    },
  );
  // fallback-covered-by: apps/web/lib/__tests__/lifterDemoUrl.test.ts
  return withTimeout(links, DEMO_LINKS_TIMEOUT_MS, [], () =>
    console.warn(`[${caller}] lift metadata fetch slow, showing no how-to link of the lifter's own`),
  );
}
