import type { GoogleSheetTab, ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { ALL_IMPORT_KINDS, IMPORT_KIND_LABEL } from './importSteps';
import { defaultTabChoices, previewKey, type SheetTabChoices, type TabPreviews } from './importWizardState';

/**
 * The Google Sheets tab overview's rules (#1111, #3417), shared by the web's `SheetTabsStep` and the
 * phone's `SheetTabs` so a fix lands in both.
 */

/**
 * The kind a tab is offered as when checked: what it was detected as if the program takes that,
 * else the first kind the program takes. Every tab with a CSV has a `suggestedKind` (the API sets
 * `csv` only then), so the `lift-records` fallback is never reached for a tab that can be checked.
 */
export function initialTabKind(tab: Pick<GoogleSheetTab, 'suggestedKind'>, kinds: readonly ImportKind[]): ImportKind {
  const suggested = tab.suggestedKind ?? 'lift-records';
  return kinds.includes(suggested) ? suggested : (kinds[0] ?? suggested);
}

/**
 * Why an importable tab starts unchecked in the overview, or null for a tab that starts checked
 * (#3462). Only the most confident lift-history and training-max tabs start checked.
 */
export function uncheckedTabReason(tab: GoogleSheetTab, tabs: GoogleSheetTab[]): string | null {
  const defaults = defaultTabChoices(tabs);
  if (tab.csv === null || defaults[tab.name]) return null;
  const kind = tab.classification.type;
  if (!kind) return 'Starts unchecked: we couldn’t tell for sure what this tab holds.';
  const picked = Object.keys(defaults).find((name) => defaults[name] === kind);
  if (picked) return `Starts unchecked: ${picked} was picked for ${IMPORT_KIND_LABEL[kind]}. Check this one to import it too.`;
  if (kind === 'program-spec') return 'Starts unchecked: importing a program tab rewrites the program.';
  return 'Starts unchecked: only lift history and training maxes start checked.';
}

/** Whether any tab preview is still loading. */
export function anyTabPreviewLoading(previews: TabPreviews): boolean {
  return Object.values(previews).some((p) => p.status === 'loading');
}

/**
 * Whether a checked tab still has no settled preview (none yet, or loading). "Import N tabs"
 * waits for them all: a preview landing after the first tab's commit would be taken as a later
 * tab's analysis (#3415 review). Checking only for a loading preview left the button on for a
 * render between one preview settling and the next starting (#3417 usability test).
 */
export function tabPreviewsPending(choices: SheetTabChoices, previews: TabPreviews, workbookId: number, programId: string): boolean {
  return (
    anyTabPreviewLoading(previews) ||
    Object.entries(choices).some(([name, kind]) => !previews[previewKey(workbookId, programId, name, kind)])
  );
}

/**
 * The next checked tab to preview, one request at a time: the first checked tab with no preview
 * under its chosen kind, or null while one is loading or when all have one. Keyed by workbook,
 * program, name and kind, so changing any of them fetches afresh and changing back reuses it.
 */
export function nextTabToPreview<T extends Pick<GoogleSheetTab, 'name'>>(
  tabs: readonly T[],
  choices: SheetTabChoices,
  previews: TabPreviews,
  workbookId: number,
  programId: string,
): { key: string; tab: T; kind: ImportKind } | null {
  if (anyTabPreviewLoading(previews)) return null;
  for (const [name, kind] of Object.entries(choices)) {
    const key = previewKey(workbookId, programId, name, kind);
    if (previews[key]) continue;
    const tab = tabs.find((t) => t.name === name);
    return tab ? { key, tab, kind } : null;
  }
  return null;
}

/** Every preview key a tab can have, so toggling it or changing its kind clears its failed previews and they are fetched again. */
export function tabPreviewKeys(workbookId: number, programId: string, tabName: string): string[] {
  return ALL_IMPORT_KINDS.map((kind) => previewKey(workbookId, programId, tabName, kind));
}

/** The choices after checking a tab (under its initial kind) or unchecking it. */
export function toggleTabChoice(
  choices: SheetTabChoices,
  tab: Pick<GoogleSheetTab, 'name' | 'suggestedKind'>,
  checked: boolean,
  kinds: readonly ImportKind[],
): SheetTabChoices {
  const next = { ...choices };
  if (checked) next[tab.name] = initialTabKind(tab, kinds);
  else delete next[tab.name];
  return next;
}

type ColumnMapping = NonNullable<ImportPreviewResponse['columnMappings']>[number];

/** A tab preview's columns: those matched to a field, and the required fields no column matched. */
export function tabPreviewColumns(res: Pick<ImportPreviewResponse, 'columnMappings'>): {
  matched: ColumnMapping[];
  missing: ColumnMapping[];
  /** "3 columns matched, 1 required missing". */
  summary: string;
} {
  const mappings = res.columnMappings ?? [];
  const matched = mappings.filter((m) => m.sourceHeader && m.destinationField);
  const missing = mappings.filter((m) => m.required && !m.sourceHeader);
  const summary = `${matched.length} ${matched.length === 1 ? 'column' : 'columns'} matched${missing.length > 0 ? `, ${missing.length} required missing` : ''}`;
  return { matched, missing, summary };
}
