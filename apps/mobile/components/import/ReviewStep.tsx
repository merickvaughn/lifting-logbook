import { formatWeight } from '@lifting-logbook/core';
import type { ImportDelta, ImportPreview, ImportPreviewResponse } from '@lifting-logbook/types';
import {
  IMPORT_KIND_LABEL,
  LIFT_CLASSIFICATIONS,
  liftBoxChoices,
  remainingCollisionRows,
  unchangedMaxesNote,
  writtenGoalRows,
  type EditableMax,
  type LiftBoxChoice,
  type ReviewFilter,
} from '@lifting-logbook/view-models/import';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { Chip } from '../Chip';
import { TextField } from '../TextField';
import { ErrorList, Hint, LiftNameField, Note, NoteText, StepTitle, liftMatches } from './parts';
import { SpellingCollisionNotice } from './SpellingCollisionNotice';

type Dispatch = MobileImportWizard['dispatch'];
type CreateLift = MobileImportWizard['review']['handleCreateLift'];

/** Rows drawn at first, and added by each Show more: a file can hold thousands (#916). */
export const REVIEW_PAGE = 50;

const FILTERS: { value: ReviewFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'new', label: 'New' },
  { value: 'updates', label: 'Updates' },
  { value: 'skips', label: 'Skips' },
];

/** The file's rows before the commit: exclusions, lift choices and edits. */
export function ReviewStep({ w, preview, previewing }: { w: MobileImportWizard; preview: ImportPreviewResponse; previewing: boolean }) {
  const { state, model } = w;
  const { previewBody, destination } = model;
  const { reviewMaxes, assignErrors } = state;
  // The lifts a lift box offers, built once per list of custom lifts (#916): each lift once, by
  // its catalog or custom name, as the web's list (#3304).
  const names = useMemo(() => liftBoxChoices(state.customLifts), [state.customLifts]);
  return (
    // Held during the dry run: Commit sends the request it previewed, so an edit made while it's
    // in flight would be left out of the commit (#1123). Touch is blocked here, TalkBack's taps by
    // hiding the rows from it, and typing by Next closing the keyboard.
    <View
      style={{ gap: 16 }}
      pointerEvents={state.busy ? 'none' : 'auto'}
      // Hidden from TalkBack for the dry run only: a Keep's own button and error stay announced.
      importantForAccessibility={previewing ? 'no-hide-descendants' : 'auto'}
    >
      <StepTitle>Review</StepTitle>
      {state.reviewEditsDiscarded ? (
        <Note>Changing a column reloaded this file’s rows, so your earlier exclusions, lift choices and weight edits were cleared.</Note>
      ) : null}
      {preview.errors.length > 0 ? (
        <ErrorList title={`This file has ${preview.errorTotal} ${preview.errorTotal === 1 ? 'problem' : 'problems'}:`} errors={preview.errors} total={preview.errorTotal} testID="import-file-errors" />
      ) : previewBody ? (
        destination === 'training-maxes' && reviewMaxes !== null ? (
          <MaxReview w={w} reviewMaxes={reviewMaxes} names={names} />
        ) : (
          <RowReview w={w} previewBody={previewBody} names={names} />
        )
      ) : (
        <Note>{`${destination ? `Destination: ${IMPORT_KIND_LABEL[destination]}. ` : ''}No problems found. Continue to preview the changes.`}</Note>
      )}
      {assignErrors ? (
        <ErrorList
          title="These rows can’t be grouped into macrocycles. Exclude them above, or fix the file and choose it again:"
          errors={assignErrors.errors}
          total={assignErrors.errorTotal}
        />
      ) : null}
      {state.error ? (
        <Note tone="error" alert>
          {state.error}
        </Note>
      ) : null}
    </View>
  );
}

/** "Remember for future imports" for a file spelling mapped to a lift (#1574), on by default. */
function RememberToggle({ w, spelling }: { w: MobileImportWizard; spelling: string | undefined }) {
  if (spelling === undefined || !w.model.rememberableLifts.has(spelling)) return null;
  return <RememberChip spelling={spelling} on={!w.state.forgottenLifts.has(spelling)} dispatch={w.dispatch} />;
}

function RememberChip({ spelling, on, dispatch }: { spelling: string; on: boolean; dispatch: Dispatch }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      <Chip label={`Remember “${spelling}” for future imports`} on={on} onPress={() => dispatch({ type: 'rememberToggled', spelling, remember: !on })} />
    </View>
  );
}

/** Every file but a training-max one: names to map, rows to fix, the filter chips and the rows. */
function RowReview({ w, previewBody, names }: { w: MobileImportWizard; previewBody: ImportPreview; names: readonly LiftBoxChoice[] }) {
  const { theme } = useTheme();
  const { state, dispatch, model, review } = w;
  const { pendingUnknownLifts, needsLiftCount, reviewCounts, visibleDeltas } = model;
  const [shown, setShown] = useState(REVIEW_PAGE);
  const setFilter = (filter: ReviewFilter) => {
    setShown(REVIEW_PAGE);
    dispatch({ type: 'set', patch: { reviewFilter: filter } });
  };
  const excludedCount = reviewCounts.excluded;
  const filters = [
    ...FILTERS,
    ...(model.hasIncomplete ? [{ value: 'incomplete' as const, label: 'Incomplete' }] : []),
    ...(model.hasAmbiguous ? [{ value: 'ambiguous' as const, label: 'Ambiguous' }] : []),
  ];
  const page = visibleDeltas.slice(0, shown);
  // The latest handler behind a callback that never changes, so a card's props change only with
  // its own row (#3293).
  const reviewRef = useRef(review);
  reviewRef.current = review;
  const onCreateLift = useCallback<CreateLift>((...args) => reviewRef.current.handleCreateLift(...args), []);
  return (
    <>
      {pendingUnknownLifts.length > 0 ? (
        <Note testID="import-unknown-lifts">
          <NoteText>
            {`${pendingUnknownLifts.length === 1 ? 'This file names a lift the app doesn’t know.' : `This file names ${pendingUnknownLifts.length} lifts the app doesn’t know.`} Where a catalog lift is close, it’s filled in for you to check. Pick the lift each one is, or exclude the rows that use it.`}
          </NoteText>
          {pendingUnknownLifts.map(({ spelling }) => {
            const text = state.unknownLiftText.get(spelling) ?? '';
            return (
              <View key={spelling} style={{ gap: 8 }}>
                <LiftNameField
                  label={`Lift for ${spelling}`}
                  value={text}
                  names={names}
                  hint={model.mappedUnknownLifts.has(spelling) ? null : text.trim() === '' ? 'Pick a lift' : 'No lift matches'}
                  suggestedFor={text !== '' && model.suggestedNames.get(spelling) === text ? spelling : undefined}
                  onChange={(t) => dispatch({ type: 'unknownLiftTextChanged', spelling, text: t })}
                />
                <RememberToggle w={w} spelling={spelling} />
              </View>
            );
          })}
        </Note>
      ) : null}
      {previewBody.goalSpellingCollisions?.map((collision) => (
        <SpellingCollisionNotice
          key={collision.key}
          kind="goal"
          label={collision.label}
          rows={writtenGoalRows(collision, previewBody.deltas, state.excludedKeys)}
          onKeep={(row, name, classification) =>
            review.handleKeepAsCustom('goal', name, classification, (lift) => review.keepGoalRow(row, lift))
          }
        />
      ))}
      {needsLiftCount > 0 ? (
        <Note tone="warn" testID="import-needs-lift">
          <NoteText tone="warn">
            {`${needsLiftCount === 1 ? '1 row needs a lift' : `${needsLiftCount} rows need a lift`} before this file can be imported. Pick or create a lift for each one, or exclude it.`}
          </NoteText>
          <Button label="Show rows that need a lift" variant="secondary" onPress={() => dispatch({ type: 'needsLiftShown', keys: reviewCounts.needsLiftKeys })} />
        </Note>
      ) : null}
      {reviewCounts.incomplete > 0 ? (
        <Note tone="warn" testID="import-incomplete">
          <NoteText tone="warn">
            {`${reviewCounts.incomplete === 1 ? '1 row can’t be imported as it stands' : `${reviewCounts.incomplete} rows can’t be imported as they stand`}. Exclude ${reviewCounts.incomplete === 1 ? 'it' : 'them'}, or correct the file and choose it again.`}
          </NoteText>
          <Button label="Show incomplete rows" variant="secondary" onPress={() => setFilter('incomplete')} />
        </Note>
      ) : null}
      <View accessibilityRole="radiogroup" accessibilityLabel="Filter rows" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {filters.map((f) => (
          <Chip key={f.value} role="radio" label={f.label} on={state.reviewFilter === f.value} onPress={() => setFilter(f.value)} />
        ))}
      </View>
      {/* Always mounted, so the change is announced (#1948). */}
      <Text accessibilityLiveRegion="polite" testID="review-excluded-note" style={{ fontSize: 15, color: theme.colorText }}>
        {excludedCount > 0 ? `${excludedCount === 1 ? '1 row is' : `${excludedCount} rows are`} left out of this import. Include puts a row back.` : ''}
      </Text>
      {page.map((d, i) => (
        <View key={d.key} style={{ gap: 8 }}>
          {d.week !== undefined && d.week !== page[i - 1]?.week ? (
            <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', color: theme.colorTextHeading }}>{`Week ${d.week}`}</Text>
          ) : null}
          <DeltaCard {...deltaCardProps(w, d)} names={names} dispatch={dispatch} onCreateLift={onCreateLift} />
        </View>
      ))}
      {visibleDeltas.length > shown ? (
        <Button
          label={`Show ${Math.min(REVIEW_PAGE, visibleDeltas.length - shown)} more of ${visibleDeltas.length - shown}`}
          variant="secondary"
          onPress={() => setShown((n) => n + REVIEW_PAGE)}
        />
      ) : null}
      {visibleDeltas.length === 0 ? <Note>No rows match this filter.</Note> : null}
    </>
  );
}

/** The values one row's card shows, each read from the wizard for that row alone (#3293). */
function deltaCardProps(w: MobileImportWizard, d: ImportDelta) {
  const { state, model } = w;
  const rowIndex = d.rowIndex;
  const excluded = state.excludedKeys.has(d.key);
  const stored = model.rowLiftText(d);
  const liftText = model.lifts.customNames.get(stored) ?? stored;
  const typed = liftText.trim();
  const spelling = d.originalLift;
  const rememberable = model.rememberRowKeys.has(d.key) && spelling !== undefined && model.rememberableLifts.has(spelling);
  return {
    d,
    excluded,
    label: (rowIndex !== undefined && model.goalRowSpellings.get(rowIndex)) || d.label,
    liftText,
    known: model.lifts.canonical.has(typed.toLowerCase()),
    draft: rowIndex !== undefined ? state.createDrafts.get(rowIndex) : undefined,
    suggested: spelling !== undefined && typed !== '' && model.suggestedNames.get(spelling) === typed,
    rememberOn: rememberable ? !state.forgottenLifts.has(spelling) : undefined,
    nameBusy: model.busyLiftNames.has(typed),
  };
}

type DeltaCardProps = ReturnType<typeof deltaCardProps> & { names: readonly LiftBoxChoice[]; dispatch: Dispatch; onCreateLift: CreateLift };

/**
 * One row of the file: what it does, and for an ambiguous row the lift it is (#911). Memoised on
 * its own row's values, so typing in one row's lift box redraws that card alone (#3293).
 */
const DeltaCard = memo(function DeltaCard({
  d,
  excluded,
  label,
  liftText,
  known,
  draft,
  suggested,
  rememberOn,
  nameBusy,
  names,
  dispatch,
  onCreateLift,
}: DeltaCardProps) {
  const { theme } = useTheme();
  const rowIndex = d.rowIndex;
  const ambiguous = d.status === 'ambiguous' && !excluded && rowIndex !== undefined;
  const typed = liftText.trim();
  const spelling = d.originalLift;
  const value =
    d.kind === 'update' ? `${d.before} → ${d.after}` : d.kind === 'create' ? (d.after ?? d.message) : (d.message ?? 'unchanged');
  return (
    <Card testID={`import-row-${d.key}`} style={excluded ? { opacity: 0.6 } : undefined}>
      <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>{label}</Text>
      <Text style={{ fontSize: 15, color: theme.colorText }}>{`${excluded ? 'Excluded' : (d.status ?? d.kind)}: ${value ?? ''}`}</Text>
      {d.message && d.after && d.kind !== 'skip' && !d.status ? <Hint>{d.message}</Hint> : null}
      {ambiguous ? (
        <>
          <LiftNameField
            label={`Lift name for row ${rowIndex}`}
            value={liftText}
            names={names}
            hint={null}
            disabled={draft?.busy ?? false}
            suggestedFor={suggested ? spelling : undefined}
            onChange={(text) => dispatch({ type: 'liftTextChanged', rowIndex, text })}
          />
          {spelling !== undefined && rememberOn !== undefined ? <RememberChip spelling={spelling} on={rememberOn} dispatch={dispatch} /> : null}
          {spelling !== undefined && typed !== '' && !known ? (
            <View style={{ gap: 8 }}>
              <Hint>
                {liftMatches(typed, names).length > 0
                  ? `No lift is named “${typed}”. Pick a suggestion above, or create it as a new lift:`
                  : `No lift is named “${typed}”. Create it as a new lift:`}
              </Hint>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={`Kind of lift for row ${rowIndex}`}
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
              >
                {LIFT_CLASSIFICATIONS.map((c) => (
                  <Chip
                    key={c.value}
                    role="radio"
                    label={c.label}
                    on={draft?.classification === c.value}
                    onPress={() => {
                      if (!draft?.busy) dispatch({ type: 'createDraftClassified', rowIndex, classification: c.value });
                    }}
                  />
                ))}
              </View>
              <Button
                label={draft?.busy ? 'Creating…' : 'Create'}
                accessibilityLabel={`Create “${typed}” as a new lift`}
                disabled={!draft?.classification || draft.busy || nameBusy}
                onPress={() => {
                  if (draft?.classification) void onCreateLift(typed, spelling, rowIndex, draft.classification);
                }}
              />
              {draft?.error ? (
                <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ fontSize: 14, color: theme.colorErrorText }}>
                  {draft.error}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
      <Button
        variant="secondary"
        label={excluded ? 'Include' : 'Exclude'}
        accessibilityLabel={`${excluded ? 'Include' : 'Exclude'} ${label}`}
        onPress={() => dispatch(excluded ? { type: 'rowIncluded', key: d.key } : { type: 'rowExcluded', key: d.key })}
      />
    </Card>
  );
});

/** A training-max file's rows as an editable list: weights, lift mappings and removals. */
function MaxReview({ w, reviewMaxes, names }: { w: MobileImportWizard; reviewMaxes: EditableMax[]; names: readonly LiftBoxChoice[] }) {
  const { theme } = useTheme();
  const { state, dispatch, model, props, review } = w;
  const kept = reviewMaxes.filter((row) => !state.excludedKeys.has(row.lift));
  const known = model.lifts.exact;
  // Rows stored unchanged aren't listed, so the list says why it's shorter than the file (#3518).
  const unchanged = unchangedMaxesNote(reviewMaxes, model.previewBody?.deltas ?? [], state.excludedKeys);
  return (
    <>
      <Hint>Edit weights or remove rows before you import.</Hint>
      {unchanged ? <Note testID="import-unchanged-maxes">{unchanged}</Note> : null}
      {model.previewBody?.spellingCollisions?.map((collision) => (
        <SpellingCollisionNotice
          key={collision.key}
          kind="max"
          label={collision.label}
          rows={remainingCollisionRows(collision, state.keptSpellings).map((row) => ({ ...row, value: `${row.weight} lbs`, date: row.dateUpdated }))}
          onKeep={(row, name, classification) => review.handleKeepAsCustom('max', name, classification, review.keepMaxRow(collision, row))}
        />
      ))}
      {kept.some((row) => !known.has(row.lift)) ? (
        <Hint>
          A lift with a box under it isn’t one the app knows. Where a catalog lift is close, it’s filled in for you to check. Pick the lift it is, or leave the box empty to keep the name from the file.
        </Hint>
      ) : null}
      {kept.map((row) => {
        const text = state.maxLiftText.get(row.lift) ?? '';
        const unmatched = text.trim() !== '' && !model.mappedMaxLifts.has(row.lift);
        const clash = model.maxLiftClashes.get(row.lift);
        const hint = unmatched
          ? 'No lift matches'
          : clash !== undefined
            ? `${clash} is also in this file, and only one max per lift is kept. Map this row to another lift, or remove one of them.`
            : null;
        const weight = Number(row.weight);
        return (
          <Card key={row.lift} testID={`import-max-${row.lift}`}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>{row.label}</Text>
            {!known.has(row.lift) ? (
              <>
                <LiftNameField
                  label={`Lift for ${row.label}`}
                  value={text}
                  names={names}
                  hint={hint}
                  suggestedFor={text !== '' && model.suggestedNames.get(row.lift) === text ? row.label : undefined}
                  onChange={(t) => dispatch({ type: 'maxLiftTextChanged', lift: row.lift, text: t })}
                />
                <RememberToggle w={w} spelling={row.lift} />
              </>
            ) : null}
            <TextField
              label={`Weight for ${row.label} (lbs)`}
              value={row.weight}
              keyboardType="decimal-pad"
              onChangeText={(value) => dispatch({ type: 'maxWeightChanged', lift: row.lift, weight: value })}
            />
            {props.unit !== 'lbs' && row.weight !== '' && !isNaN(weight) ? <Hint>{`≈ ${formatWeight(weight, 'lbs', props.unit)}`}</Hint> : null}
            <Button variant="secondary" label="Remove" accessibilityLabel={`Remove ${row.label}`} onPress={() => dispatch({ type: 'rowExcluded', key: row.lift })} />
          </Card>
        );
      })}
      {kept.length === 0 ? (
        <Note>{model.trainingMaxRowsToSend === 0 ? 'All rows removed. Nothing will be imported.' : 'Every row left matches your stored maxes, so nothing will change.'}</Note>
      ) : null}
    </>
  );
}
