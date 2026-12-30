import type { ImportAssignResponse, ImportSuggestion } from '@lifting-logbook/types';
import {
  acceptSuggestion,
  describeSuggestion,
  SUGGESTION_DROP_TEXT,
  suggestionApplies,
  type AssignDraft,
  type SuggestState,
  type SuggestionAnswer,
} from '@lifting-logbook/view-models/import';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Button } from '../Button';
import { Body, Panel } from './AssignPanels';
import { CheckRow, Hint } from './parts';

function SuggestPanel({ children }: { children: ReactNode }) {
  return (
    <Panel title="SUGGESTIONS FROM AN AI MODEL" testID="assign-suggestions">
      {children}
    </Panel>
  );
}

/** A line that is read out as it appears. */
function Status({ children }: { children: ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite">
      <Body>{children}</Body>
    </View>
  );
}

/**
 * The Assign step's AI suggestions (#1174), as on the web: asked once per import, and nothing is
 * sent until the lifter answers. Continue never waits on it. A suggestion the lifter's edits have
 * made out of date is dropped and counted rather than shown.
 */
export function AssignSuggestions({
  res,
  draft,
  onChange,
  programName,
  state,
  notes,
  onNotesChange,
  onAnswer,
  answers,
  onAnswerSuggestion,
}: {
  res: ImportAssignResponse;
  draft: AssignDraft;
  onChange: (next: AssignDraft) => void;
  programName: (id: string) => string;
  state: SuggestState;
  notes: boolean;
  onNotesChange: (notes: boolean) => void;
  onAnswer: (yes: boolean) => void;
  answers: Readonly<Record<number, SuggestionAnswer>>;
  onAnswerSuggestion: (index: number, answer: SuggestionAnswer) => void;
}) {
  // No provider: suggestions are off, and the step looks as it does without them.
  if (!res.suggestions) return null;
  const provider = res.suggestions.provider;

  if (state.phase === 'unasked') {
    return (
      <SuggestPanel>
        <Body>
          {`Use suggestions from ${provider}? It receives your sets (date, lift name, set number, weight and reps) and the groupings below. A very long file sends every set around breaks and a summary of the rest. Custom lift and program names are replaced with placeholders. Nothing is sent until you answer, and you can continue without answering.`}
        </Body>
        <CheckRow label="Include my workout notes. Off by default." checked={notes} onChange={onNotesChange} />
        <Button label="Yes, use suggestions" onPress={() => onAnswer(true)} />
        <Button label="Not this time" variant="secondary" onPress={() => onAnswer(false)} />
      </SuggestPanel>
    );
  }
  if (state.phase === 'declined') {
    return (
      <SuggestPanel>
        <Body>No suggestions for this import. Nothing was sent.</Body>
      </SuggestPanel>
    );
  }
  if (state.phase === 'pending') {
    return (
      <SuggestPanel>
        <Status>Looking for suggestions. You can carry on: everything below is already complete without them.</Status>
      </SuggestPanel>
    );
  }

  const result = state.result;
  if (result === null || result.status === 'unavailable' || result.status === 'off') {
    return (
      <SuggestPanel>
        <Status>Suggestions aren’t available right now. Everything below comes from your dates and is complete without them.</Status>
      </SuggestPanel>
    );
  }
  if (result.status === 'limited') {
    return (
      <SuggestPanel>
        <Status>
          {`You’ve asked for suggestions as many times as you can this hour. Try again in ${result.retryAfterMinutes} minute${result.retryAfterMinutes === 1 ? '' : 's'}. Everything below is complete without them.`}
        </Status>
      </SuggestPanel>
    );
  }
  if (result.status === 'too-large') {
    return (
      <SuggestPanel>
        <Status>
          {`This file is too long to send for suggestions, even with summaries: ${result.sets} sets, over the ${result.limit} a request can carry. Nothing was sent. Import a shorter range, such as the latest year, to get suggestions, or assign the macrocycles yourself below.`}
        </Status>
      </SuggestPanel>
    );
  }

  const shown: Array<{ s: ImportSuggestion; index: number }> = [];
  let outOfDate = 0;
  result.suggestions.forEach((s, index) => {
    if (answers[index] !== undefined || suggestionApplies(s, draft, res)) shown.push({ s, index });
    else outOfDate++;
  });
  const drops = (Object.keys(SUGGESTION_DROP_TEXT) as Array<keyof typeof SUGGESTION_DROP_TEXT>).filter((k) => result.dropped[k] > 0);

  return (
    <SuggestPanel>
      <Status>
        {result.suggestions.length === 0
          ? `${result.provider} had no suggestions. Everything below comes from your dates.`
          : 'Suggestions only. Nothing changes unless you accept it.'}
      </Status>
      <Hint>{state.notes ? 'Your notes were included.' : 'Your notes weren’t sent.'}</Hint>
      {shown.map(({ s, index }) => {
        const what = describeSuggestion(s, programName, draft);
        const answer = answers[index];
        return (
          <View key={index} testID="assign-suggestion" style={{ gap: 8 }}>
            <Body>{what}</Body>
            <Hint>{s.kind === 'note' ? s.text : s.reason}</Hint>
            {answer ? (
              <Hint>{answer === 'accepted' ? 'Accepted.' : 'Dismissed.'}</Hint>
            ) : (
              <>
                {/* A note changes nothing, so it can only be dismissed (decision 12). */}
                {s.kind !== 'note' ? (
                  <Button
                    label="Accept"
                    variant="secondary"
                    accessibilityLabel={`Accept: ${what}`}
                    onPress={() => {
                      onChange(acceptSuggestion(s, draft, res));
                      onAnswerSuggestion(index, 'accepted');
                    }}
                  />
                ) : null}
                <Button label="Dismiss" variant="secondary" accessibilityLabel={`Dismiss: ${what}`} onPress={() => onAnswerSuggestion(index, 'dismissed')} />
              </>
            )}
          </View>
        );
      })}
      {outOfDate > 0 ? (
        <Hint>{`${outOfDate} suggestion${outOfDate === 1 ? ' was' : 's were'} dropped because your changes left ${outOfDate === 1 ? 'it' : 'them'} out of date.`}</Hint>
      ) : null}
      {drops.map((k) => (
        <Hint key={k}>{`${result.dropped[k]} other suggestion${result.dropped[k] === 1 ? ' was' : 's were'} dropped because ${SUGGESTION_DROP_TEXT[k](result.dropped[k] === 1)}.`}</Hint>
      ))}
    </SuggestPanel>
  );
}
