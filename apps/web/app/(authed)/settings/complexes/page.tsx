import { permanentRedirect } from 'next/navigation';

// page title: redirects only

/**
 * Settings → Complexes became Settings → Groups (#1742) for good, so an old link or bookmark lands
 * with a permanent redirect.
 */
export default function ComplexesPage() {
  permanentRedirect('/settings/groups');
}
