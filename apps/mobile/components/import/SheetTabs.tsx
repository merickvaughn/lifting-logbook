import type { GoogleSheetTab, ImportKind } from '@lifting-logbook/types';
import { ALL_IMPORT_KINDS, IMPORT_KIND_LABEL, previewKey, type TabPreview } from '@lifting-logbook/view-models/import';
import { tabFileName } from '@lifting-logbook/view-models/importWizard';
import { useEffect, useRef, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { useTheme } from '../../theme';
import { ChoiceSheet } from '../ChoiceSheet';
import { CheckRow, Hint, Note, NoteText, StepTitle } from './parts';

/** The kind a tab is offered as. Every tab with a CSV has a `suggestedKind`, so the fallback is never reached for one that can be checked. */
function suggestedKind(tab: GoogleSheetTab): ImportKind {
  return tab.suggestedKind ?? 'lift-records';
}

/**
 * A Google Sheet's tabs, as the web's overview has them (#1111, #3291): each importable tab with
 * what it was detected as, checked or not, and for each checked tab a preview from the regular
 * import endpoint, so the lifter sees what each will write before stepping through it.
 */
export function SheetTabs({ w }: { w: MobileImportWizard }) {
  const { state, dispatch, model, ports } = w;
  const { workbookId, programId, tabPreviews: previews, tabChoices: choices } = state;
  const tabs = state.sheetTabs ?? [];
  const kinds = model.availableKinds;
  const importable = tabs.filter((t) => t.csv !== null);
  const skipped = tabs.filter((t) => t.csv === null);
  // A second request for the same key before its 'loading' entry has rendered.
  const inFlight = useRef<string | null>(null);
  const keyFor = (name: string, kind: ImportKind) => previewKey(workbookId, programId, name, kind);
  const initialKind = (tab: GoogleSheetTab): ImportKind =>
    kinds.includes(suggestedKind(tab)) ? suggestedKind(tab) : (kinds[0] ?? suggestedKind(tab));

  // Preview the checked tabs under their chosen kinds, one request at a time, as the web does.
  useEffect(() => {
    if (inFlight.current || Object.values(previews).some((p) => p.status === 'loading')) return;
    const pending = Object.entries(choices).find(([name, kind]) => !previews[previewKey(workbookId, programId, name, kind)]);
    if (!pending) return;
    const [name, kind] = pending;
    const tab = tabs.find((t) => t.name === name);
    if (!tab) return;
    const key = previewKey(workbookId, programId, name, kind);
    const set = (preview: TabPreview) => dispatch({ type: 'tabPreviewSet', key, preview });
    inFlight.current = key;
    set({ status: 'loading' });
    void (async () => {
      try {
        const res = await ports.client.previewImport(programId, ports.csvFile(tab.csv ?? '', tabFileName(tab)), kind, { today: ports.today() });
        set({ status: 'ready', res });
      } catch (e) {
        ports.logError('previewImport', e, { programId, source: 'google-sheet' });
        set({ status: 'error', message: e instanceof Error ? e.message : 'Preview failed' });
      } finally {
        inFlight.current = null;
      }
    })();
  }, [choices, previews, workbookId, programId, tabs, dispatch, ports]);

  // A failed preview isn't retried on its own (it would loop); toggling the tab or its kind clears it.
  function clearFailed(name: string) {
    dispatch({ type: 'failedTabPreviewsCleared', keys: ALL_IMPORT_KINDS.map((kind) => keyFor(name, kind)) });
  }

  function toggle(tab: GoogleSheetTab, checked: boolean) {
    clearFailed(tab.name);
    const next = { ...choices };
    if (checked) next[tab.name] = initialKind(tab);
    else delete next[tab.name];
    dispatch({ type: 'tabChoicesChanged', choices: next });
  }

  return (
    <View style={{ gap: 12 }} testID="sheet-tabs">
      <StepTitle>Choose tabs to import</StepTitle>
      {importable.length === 0 ? (
        <Note>No tab in this workbook looks like lift history, training maxes, strength goals or a program.</Note>
      ) : (
        <>
          <Hint>Each checked tab is reviewed and imported on its own, in the order listed.</Hint>
          {importable.map((tab, i) => {
            const kind = choices[tab.name];
            const detected = tab.classification.type;
            const unavailable = kind === undefined && detected && !kinds.includes(detected) ? detected : null;
            const rows = Math.max(tab.rowCount - 1, 0);
            return (
              <TabCard key={tab.name}>
                {unavailable ? (
                  <>
                    <TabName>{`${i + 1}. ${tab.name}`}</TabName>
                    <Hint>{`${IMPORT_KIND_LABEL[unavailable]}: needs a custom program`}</Hint>
                  </>
                ) : (
                  <>
                    <CheckRow label={`${i + 1}. ${tab.name}`} checked={kind !== undefined} onChange={(on) => toggle(tab, on)} />
                    <ChoiceSheet
                      label={`Import ${tab.name} as`}
                      disabled={kind === undefined || state.busy}
                      options={kinds.map((k) => ({
                        value: k,
                        label: `${IMPORT_KIND_LABEL[k]}${
                          k === tab.suggestedKind
                            ? ` (${tab.classification.type ? 'detected' : 'best guess'}, ${Math.round(tab.classification.confidence * 100)}%)`
                            : ''
                        }`,
                      }))}
                      value={kind ?? initialKind(tab)}
                      onChange={(value) => {
                        const picked = kinds.find((k) => k === value);
                        if (!picked) return;
                        clearFailed(tab.name);
                        dispatch({ type: 'tabChoicesChanged', choices: { ...choices, [tab.name]: picked } });
                      }}
                    />
                  </>
                )}
                <Hint>{`${rows} ${rows === 1 ? 'row' : 'rows'}`}</Hint>
                {kind !== undefined ? <PreviewLine preview={previews[keyFor(tab.name, kind)]} /> : null}
              </TabCard>
            );
          })}
        </>
      )}
      {skipped.length > 0 ? (
        <View style={{ gap: 4 }} testID="sheet-tabs-skipped">
          <Hint>{`${skipped.length} ${skipped.length === 1 ? 'tab' : 'tabs'} not importable:`}</Hint>
          {skipped.map((t) => (
            <Hint key={t.name}>{`• ${t.name}${t.skipReason ? ` — ${t.skipReason}` : ''}`}</Hint>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function TabCard({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colorBorder, backgroundColor: theme.colorSurface }}>
      {children}
    </View>
  );
}

/** A tab that can't be checked, named as a checked one's row is. */
function TabName({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: '600', color: theme.colorText }}>{children}</Text>;
}

/** A checked tab's preview: its counts, or the row errors Review will show, or why it failed. */
function PreviewLine({ preview }: { preview: TabPreview | undefined }) {
  if (!preview || preview.status === 'loading') return <Hint>Previewing…</Hint>;
  if (preview.status === 'error') {
    return (
      <Note tone="error">
        <NoteText tone="error">{preview.message}</NoteText>
      </Note>
    );
  }
  const { res } = preview;
  const mappings = res.columnMappings ?? [];
  const mapped = mappings.filter((m) => m.sourceHeader && m.destinationField).length;
  const missing = mappings.filter((m) => m.required && !m.sourceHeader).length;
  const columns = `${mapped} ${mapped === 1 ? 'column' : 'columns'} matched${missing > 0 ? `, ${missing} required missing` : ''}`;
  return (
    <View style={{ gap: 4 }}>
      {res.preview ? (
        <Hint>
          {`${res.preview.creates} new · ${res.preview.updates} updated · ${res.preview.skips} skipped${res.preview.unresolved > 0 ? ` · ${res.preview.unresolved} to review` : ''}`}
        </Hint>
      ) : (
        <Note tone="warn">
          <NoteText tone="warn">{`${res.errorTotal} row ${res.errorTotal === 1 ? 'error' : 'errors'} to fix in review`}</NoteText>
        </Note>
      )}
      <Hint>{columns}</Hint>
    </View>
  );
}
