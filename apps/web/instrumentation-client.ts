import { recordNavigation } from '@/lib/last-navigation';

// Next calls this as each client-side navigation starts, Back and Forward included.
// https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation-client
export const onRouterTransitionStart = (_url: string, type: 'push' | 'replace' | 'traverse') =>
  recordNavigation(type);
