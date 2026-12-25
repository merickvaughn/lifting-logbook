// Which History tab the address names (#2987). The page opens on it, and choosing a tab writes it
// back, so a reload, Back or a link shows the same tab. Lift History, the default, has no parameter.

export const HISTORY_TABS = ['history', 'timeline', 'macrocycles', 'measurements'] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number];

/** The tab `?tab=` names; Lift History for none, an unknown name, or a repeated parameter. */
export function historyTab(value: string | string[] | null | undefined): HistoryTab {
  return HISTORY_TABS.find((tab) => tab !== 'history' && tab === value) ?? 'history';
}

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
