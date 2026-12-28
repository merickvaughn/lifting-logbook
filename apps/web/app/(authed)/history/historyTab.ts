// Which History tab the address names (#2987). The page opens on it, and choosing a tab writes it
// back, so a reload, Back or a link shows the same tab. Lift History, the default, has no parameter.
// The tabs and the parameter's reading are shared with the mobile app (#3148).

import type { HistoryTab } from '@lifting-logbook/view-models/history';

export { HISTORY_TABS, historyTab, type HistoryTab } from '@lifting-logbook/view-models/history';

/**
 * The address for `tab`: `href` with its `tab` parameter set, or removed for Lift History. Every
 * other parameter and the hash are kept.
 */
export function historyTabHref(href: string, tab: HistoryTab): string {
  const url = new URL(href);
  if (tab === 'history') url.searchParams.delete('tab');
  else url.searchParams.set('tab', tab);
  return `${url.pathname}${url.search}${url.hash}`;
}
