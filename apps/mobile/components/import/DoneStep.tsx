import type { ImportCommitResponse, ImportKind } from '@lifting-logbook/types';
import { IMPORT_KIND_LABEL } from '@lifting-logbook/view-models/import';
import { flaggedReasons, undoSummary } from '@lifting-logbook/view-models/importUndo';
import { router, type Href } from 'expo-router';
import { useRef } from 'react';
import { Alert, View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { useOpenWeb } from '../../open-web';
import { Button } from '../Button';
import { Hint, Note, NoteText, SHOWN_ERRORS } from './parts';

type Where = { text: string; href?: Href; web?: string; note?: string };

/**
 * Where each kind's records show once imported (#1964), on the phone where it has the page and on
 * the web where it doesn't yet. The maxes and goals pages show the active program only.
 */
export function recordsAt(kind: ImportKind): Where {
  const activeOnly = 'That page shows your active program, so make this program active in Programs if it isn’t.';
  switch (kind) {
    case 'lift-records':
      return { href: '/history', text: 'See them in History', note: 'History shows your active program.' };
    case 'training-maxes':
      return { href: '/settings/training-maxes', text: 'See them in Training Maxes', note: activeOnly };
    case 'strength-goals':
      return { href: '/settings/strength-goals', text: 'See them in Strength Goals', note: activeOnly };
    case 'program-spec':
      return { href: '/programs', text: 'See the program in Programs' };
    case 'complexes':
    case 'groups':
      return { web: '/settings/groups', text: 'See them in Complexes & Groups on the web' };
    case 'custom-lifts':
      return { text: 'Custom lifts have no page of their own: they appear in the lift choices when you add a lift to a workout' };
    case 'equipment':
      return { web: '/settings/equipment', text: 'See it in Equipment on the web' };
    case 'day-groups':
      return { href: '/workout', text: 'See them in a workout on that day', note: activeOnly };
  }
}

/**
 * The commit's result, where to see it, and its undo, which asks first as History's does (#3267),
 * then the Google Sheets tabs imported earlier in this run, each with its own Undo (#3291).
 */
export function DoneStep({ w, commitResult }: { w: MobileImportWizard; commitResult: ImportCommitResponse }) {
  const { state, props, commit, model, source } = w;
  const { undoResult, busy } = state;
  const asking = useRef(false);
  const openWeb = useOpenWeb();
  const excludedCount = model.reviewCounts.excluded;
  const programName = props.programs.find((p) => p.id === state.programId)?.name;
  const where = recordsAt(commitResult.destination);
  const flaggedProgram = commitResult.destination === 'program-spec' ? programName : undefined;
  const skipped = commitResult.skippedDetail ?? [];

  // An undo asks first, as History's does (#3267); a tab imported earlier in the run asks too.
  function confirmUndo(title: string, undo: () => Promise<void>) {
    if (asking.current) return;
    asking.current = true;
    const answered = () => {
      asking.current = false;
    };
    Alert.alert(
      title,
      'Everything it added goes, and what it changed goes back as it was.',
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Undo import',
          style: 'destructive',
          onPress: () => {
            answered();
            void undo();
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  return (
    <View style={{ gap: 16 }}>
      <Note tone="success" alert testID="import-done">
        <NoteText tone="success" bold>
          {undoResult === null ? 'Import complete' : 'Import undone'}
        </NoteText>
        <NoteText tone="success">
          {`${IMPORT_KIND_LABEL[commitResult.destination]}${programName ? ` into ${programName}` : ''}: ${commitResult.created} created, ${commitResult.updated} updated, ${commitResult.skipped} skipped.${
            excludedCount > 0 ? ` ${excludedCount === 1 ? 'The row you excluded was' : `The ${excludedCount} rows you excluded were`} left out.` : ''
          }`}
        </NoteText>
        {commitResult.skipped > 0 ? <NoteText tone="success">The skipped rows are already in your logbook, so they were left as they are.</NoteText> : null}
      </Note>

      {undoResult === null ? (
        <View style={{ gap: 8 }}>
          {where.href || where.web ? (
            <Button
              label={where.text}
              variant="secondary"
              opensBrowser={where.web !== undefined}
              onPress={() => {
                if (where.web !== undefined) openWeb(where.web);
                else if (where.href !== undefined) router.push(where.href);
              }}
            />
          ) : (
            <Hint>{`${where.text}.`}</Hint>
          )}
          {where.note ? <Hint>{where.note}</Hint> : null}
        </View>
      ) : null}

      {skipped.length > 0 ? (
        <View style={{ gap: 4 }} testID="import-skipped-rows">
          <Hint>Skipped rows</Hint>
          {skipped.slice(0, SHOWN_ERRORS).map((s) => (
            <Hint key={`${s.row}-${s.naturalKey}`}>{`Row ${s.row}: ${s.label}`}</Hint>
          ))}
          {(commitResult.skippedDetailTotal ?? skipped.length) > Math.min(skipped.length, SHOWN_ERRORS) ? (
            <Hint>{`And ${(commitResult.skippedDetailTotal ?? skipped.length) - Math.min(skipped.length, SHOWN_ERRORS)} more.`}</Hint>
          ) : null}
        </View>
      ) : null}

      {state.batchId !== null && undoResult === null ? (
        <View style={{ gap: 8 }}>
          <Button label={busy ? 'Undoing…' : 'Undo this import'} variant="secondary" disabled={busy} onPress={() => confirmUndo('Undo this import?', commit.handleUndo)} />
          {commitResult.destination === 'lift-records' ? <Hint>You can also undo it later from History → Macrocycles.</Hint> : null}
        </View>
      ) : null}

      {undoResult !== null ? (
        <Note testID="import-undo-result" alert>
          <NoteText>{undoSummary(undoResult)}</NoteText>
          {undoResult.flagged.length > 0 ? (
            <>
              <NoteText bold>{flaggedProgram ? `Left for you to check in ${flaggedProgram}:` : 'Left for you to check:'}</NoteText>
              {flaggedReasons(undoResult).map(({ reason, count }) => (
                <NoteText key={reason}>{`• ${count > 1 ? `${reason} (${count} rows)` : reason}`}</NoteText>
              ))}
            </>
          ) : null}
        </Note>
      ) : null}

      {state.sourceMode === 'sheet' && state.completedTabs.length > 0 ? (
        // Every tab imported this run, including from an earlier fetch, so each keeps its Undo.
        <View style={{ gap: 8 }} testID="import-completed-tabs">
          <Hint>Tabs imported earlier</Hint>
          {state.completedTabs.map((t, i) => (
            // A tab can be imported again after an undo, so the name alone isn't unique.
            <View key={`${t.name}:${t.kind}:${i}`} style={{ gap: 8 }}>
              <Hint>
                {`${t.name} — ${IMPORT_KIND_LABEL[t.result.destination]}: ${t.result.created} created, ${t.result.updated} updated, ${t.result.skipped} skipped.${
                  t.undo
                    ? ` Undone (${t.undo.restored} restored${t.undo.flagged.length > 0 ? `, ${t.undo.flagged.length} flagged: ${flaggedReasons(t.undo).map((f) => f.reason).join('; ')}` : ''}).`
                    : ''
                }`}
              </Hint>
              {!t.undo && t.batchId ? (
                <Button
                  label={`Undo ${t.name}`}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => confirmUndo(`Undo ${t.name}?`, () => source.handleUndoCompletedTab(t))}
                />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {state.error ? (
        <Note tone="error" alert>
          {state.error}
        </Note>
      ) : null}
    </View>
  );
}
