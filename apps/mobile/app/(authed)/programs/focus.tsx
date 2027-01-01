import type { FocusArea, FocusTarget } from '@lifting-logbook/types';
import { FOCUS_AREAS, FOCUS_LIMITS } from '@lifting-logbook/types/values';
import {
  activeBlocks,
  currentWeek,
  detectedOverlap,
  nextMacrocycleStart,
  phaseFocusSuggestions,
  renewalPrompts,
  shortDate,
  suggestedArea,
  upNext,
  weekGuideLine,
} from '@lifting-logbook/view-models/focus';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { FocusBlockCard } from '../../../components/focus/FocusBlockCard';
import { NewFocusBlockForm, PhaseSuggestion, RenewPrompt } from '../../../components/focus/FocusPrompts';
import { ErrorText, Field, TargetChoice } from '../../../components/focus/parts';
import { ErrorRetry, LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { Stepper } from '../../../components/Stepper';
import { useFocusBlocks, useFocusContext, type FocusScreenContext, type WeekPlans } from '../../../lib/useFocusSetup';
import { useTheme } from '../../../theme';

type Params = { block?: string; area?: string };

/**
 * Focus work (#1057), the web's `/programs/focus` on the phone (#3377): extra work added to every
 * workout for a month, a quarter or a whole macrocycle. Opened from Programs, from a Physique
 * finding (`?area=` fills in a new block for that area, saved only on Save; `?block=` opens that
 * block) and from Settings → Phases' linked block.
 */
export default function FocusScreen() {
  const context = useFocusContext();
  if (context.status !== 'loaded') {
    return (
      <Screen testID="focus-screen">
        <Stack.Screen options={{ title: 'Focus work' }} />
        <LoadState
          status={context.status}
          loadingLabel="Loading focus work"
          errorMessage="Couldn’t load your program for focus work. Check your connection and try again."
          onRetry={context.reload}
        />
      </Screen>
    );
  }
  return <FocusWork context={context.context} />;
}

function FocusWork({ context }: { context: FocusScreenContext }) {
  const { theme } = useTheme();
  const params = useLocalSearchParams<Params>();
  const focus = useFocusBlocks(context);
  const { today, blocks } = focus;
  const scroll = useRef<ScrollView>(null);

  const [openId, setOpenId] = useState<string | null>(null);
  const [newArea, setNewArea] = useState<FocusTarget | null>(null);
  // The new block a Physique finding asked for, until it is saved or cancelled (#2276).
  const [draftArea, setDraftArea] = useState<FocusTarget | null>(() => FOCUS_AREAS.find((a): a is FocusArea => a === params.area) ?? null);
  const [draftFailed, setDraftFailed] = useState(false);
  const [draftChecking, setDraftChecking] = useState(false);
  // `?block=` opens that block once the blocks load; an unknown or ended id leaves the screen as it is.
  const arrival = useRef(params.block);
  useEffect(() => {
    const id = arrival.current;
    if (!id || !blocks) return;
    arrival.current = undefined;
    if (activeBlocks(blocks, today).some((block) => block.id === id) || upNext(blocks, today).some(({ block }) => block.id === id)) setOpenId(id);
  }, [blocks, today]);

  const header = (
    <>
      <Stack.Screen options={{ title: 'Focus work' }} />
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        Extra work added to every workout for a month, a quarter or a whole macrocycle, on a calendar separate from the program.
      </Text>
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>Program: {context.program}</Text>
    </>
  );

  if (!blocks) {
    return (
      <Screen testID="focus-screen" align="start" scrollRef={scroll}>
        {header}
        {focus.loadFailed ?
          <ErrorRetry message="Couldn’t load your focus blocks." onRetry={focus.retryLoad} />
        : <LoadState status="loading" loadingLabel="Loading focus blocks" errorMessage="" onRetry={focus.retryLoad} />}
      </Screen>
    );
  }

  const active = activeBlocks(blocks, today);
  const queued = upNext(blocks, today);
  const prompts = renewalPrompts(blocks, today, focus.letItEnd).filter((block) => !focus.answered.has(block.id));
  const suggestions = phaseFocusSuggestions(focus.stretches, blocks, today, context.phaseSuggestionDays);
  const addArea = newArea ?? suggestedArea(blocks, today);
  const nextStart = nextMacrocycleStart(context.workouts, today);
  const plans = focus.week.status === 'ready' ? focus.week.plans : null;
  const toggle = (id: string) => setOpenId(openId === id ? null : id);

  function saveDraft(area: FocusTarget, start: string) {
    setDraftFailed(false);
    focus.saveDraft(area, start, {
      saved: (created) => {
        // Said like any stored change, so the next one replaces it (#3383 review).
        focus.announce(`Saved the ${area} focus block, starting ${shortDate(start)}.`);
        setDraftArea(null);
        if (start <= today) setOpenId(created.id);
      },
      failed: () => {
        setDraftChecking(true);
        void focus.rereadDone().then(() => {
          setDraftChecking(false);
          setDraftFailed(true);
        });
      },
    });
  }

  const shown = focus.announcement;

  return (
    <Screen testID="focus-screen" align="start" scrollRef={scroll}>
      {header}

      {focus.loadFailed ?
        <ErrorRetry message="Couldn’t reload your focus blocks, so changes shown here may not have saved." onRetry={focus.retryReload} />
      : focus.saveFailed ?
        <View style={{ gap: 8 }}>
          <ErrorText>
            {focus.saveFailed === 'stale' ?
              'A focus block changed after this screen loaded it, so your change to it didn’t save. The screen now shows the block as saved, so you can make the change again.'
            : 'A change didn’t save, so the screen now shows what was saved.'}
          </ErrorText>
          <Button label="Dismiss" variant="secondary" onPress={focus.dismissSaveFailed} />
        </View>
      : null}

      {draftArea ?
        <NewFocusBlockForm
          area={draftArea}
          today={today}
          owned={context.owned}
          starts={[{ label: 'Today', date: today }, ...(nextStart ? [{ label: 'Next macrocycle', date: nextStart }] : [])]}
          startsNote={nextStart ? undefined : 'There’s no next-macrocycle start to offer: no workouts are scheduled after today.'}
          disabled={focus.createHeld}
          checking={draftChecking}
          failure={
            draftFailed ?
              (tried) =>
                focus.loadFailed ?
                  `Couldn’t confirm the ${draftArea} focus block was saved, and your focus blocks couldn’t be reloaded. Press Try again first, to see whether it was.`
                : `Couldn’t confirm the ${draftArea} focus block was saved. If it isn’t listed under ${tried <= today ? 'Active focus blocks' : 'Up next'} below, press Save focus block again.`
            : null
          }
          onArea={(next) => {
            setDraftArea(next);
            setDraftFailed(false);
          }}
          onSave={saveDraft}
          onCancel={() => setDraftArea(null)}
        />
      : null}

      {/* Always there, so a screen reader reads each change as it appears; shown too (#2776). */}
      <View accessibilityLiveRegion="polite" testID="focus-status">
        {shown ? <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>{shown}</Text> : null}
      </View>

      {prompts.map((block) => (
        <RenewPrompt
          key={block.id}
          block={block}
          today={today}
          held={focus.createHeld}
          onQueue={(area) => focus.queueAfter(block, area)}
          onLetItEnd={() => focus.letBlockEnd(block.id)}
        />
      ))}

      {suggestions.some(({ stretch }) => stretch.id === focus.dismissFailed) ? <ErrorText>Couldn’t save that, so the suggestion is still here. Try again.</ErrorText> : null}
      {suggestions.map((suggestion) => (
        <PhaseSuggestion
          key={suggestion.stretch.id}
          suggestion={suggestion}
          today={today}
          held={focus.createHeld}
          onAdd={() => focus.addSuggested(suggestion)}
          onDismiss={() => void focus.dismissSuggestion(suggestion)}
        />
      ))}

      <SectionTitle>Active focus blocks · by priority</SectionTitle>
      {active.length === 0 ? <Text style={{ fontSize: 16, color: theme.colorTextMuted }}>No focus blocks are running. Add one below.</Text> : null}
      {active.map((block, index) => (
        <FocusBlockCard
          key={block.id}
          block={block}
          today={today}
          open={openId === block.id}
          priority={{
            rank: index + 1,
            first: index === 0,
            last: index === active.length - 1,
            onMove: (delta) => focus.moveBlock(block.id, delta),
          }}
          sameArea={active.filter((other) => other.area === block.area).length}
          detected={plans && detectedOverlap(plans, block.id)}
          context={context}
          onToggle={() => toggle(block.id)}
          onPatch={(patch) => focus.patchBlock(block.id, patch)}
          onRemove={() => focus.removeBlock(block)}
          poolSaved={focus.poolSaved?.blockId === block.id ? focus.poolSaved.text : null}
        />
      ))}
      <Card>
        <TargetChoice label="Area or quality for a new focus block" value={addArea} onChange={setNewArea} />
        <Button
          label="+ Add focus block"
          disabled={focus.createHeld}
          onPress={() =>
            focus.addBlock(addArea, (created) => {
              setOpenId(created.id);
              // The picker goes back to the first area without a block, so the next add isn't a repeat.
              setNewArea(null);
            })
          }
        />
      </Card>

      {queued.length > 0 ?
        <>
          <SectionTitle>Up next</SectionTitle>
          {queued.map(({ block, rolledFrom }) => (
            <FocusBlockCard
              key={block.id}
              block={block}
              today={today}
              open={openId === block.id}
              queued={rolledFrom ? `auto-roll from ${rolledFrom.area}` : 'queued'}
              // This week's plans hold only running blocks, so they can't say what this one overlaps.
              detected={null}
              context={context}
              onToggle={() => toggle(block.id)}
              onPatch={(patch) => focus.patchBlock(block.id, patch)}
              onRemove={() => focus.removeBlock(block)}
              poolSaved={focus.poolSaved?.blockId === block.id ? focus.poolSaved.text : null}
            />
          ))}
        </>
      : null}

      <SectionTitle>Daily focus guide</SectionTitle>
      {focus.budget && focus.guideFailed ?
        <ErrorRetry message="Couldn’t reload your daily focus guide, so it may not show what was saved." onRetry={focus.retryGuide} />
      : null}
      {focus.budget ?
        <Card>
          <Field label="Extra sets per day" hint="Advisory. Going over suggests a trim; nothing is blocked.">
            <Stepper
              name="Extra sets per day"
              value={focus.budget.sets}
              min={1}
              max={FOCUS_LIMITS.MAX_GUIDE_SETS}
              onChange={(sets) => focus.budget && focus.setGuide({ ...focus.budget, sets })}
            />
          </Field>
          <Field label="Focus time per day">
            <Stepper
              name="Focus time per day"
              value={focus.budget.minutes}
              step={5}
              min={5}
              max={FOCUS_LIMITS.MAX_GUIDE_MINUTES}
              format={(minutes) => `${minutes} min`}
              onChange={(minutes) => focus.budget && focus.setGuide({ ...focus.budget, minutes })}
            />
          </Field>
        </Card>
      : focus.guideFailed ?
        <ErrorRetry message="Couldn’t load your daily focus guide." onRetry={focus.retryGuide} />
      : <Text style={{ fontSize: 16, color: theme.colorTextMuted }}>Loading…</Text>}

      <SectionTitle>This week</SectionTitle>
      <ThisWeek context={context} today={today} week={focus.week} />
    </Screen>
  );
}

function SectionTitle({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ marginTop: 8, fontSize: 20, fontWeight: '700', color: theme.colorTextHeading }}>
      {children}
    </Text>
  );
}

function ThisWeek({ context, today, week }: { context: FocusScreenContext; today: string; week: WeekPlans }) {
  const { theme } = useTheme();
  const text = { fontSize: 16, color: theme.colorText } as const;
  if (currentWeek(context.workouts, today).length === 0) return <Text style={text}>Start a program to see focus work by workout.</Text>;
  if (week.status === 'loading') return <Text style={text}>Loading this week…</Text>;
  if (week.status === 'error') return <ErrorText>Couldn’t load this week’s focus work.</ErrorText>;
  return (
    <Card testID="focus-this-week">
      <Text style={{ ...text, fontWeight: '700' }}>{weekGuideLine(week.plans)}</Text>
      {week.plans.map((plan) => {
        const workout = context.workouts.find((w) => w.workoutNum === plan.workoutNum);
        const lifts = plan.groups.flatMap((group) => group.items.map((item) => item.lift));
        return (
          <View key={plan.workoutNum} style={{ gap: 2, paddingTop: 8, borderTopWidth: 1, borderColor: theme.colorBorder }}>
            <Text style={{ ...text, fontWeight: '600' }}>{workout ? shortDate(workout.date) : `Workout ${plan.workoutNum}`}</Text>
            <Text style={text}>{lifts.length > 0 ? lifts.join(', ') : '—'}</Text>
            <Text style={{ fontSize: 14, color: plan.over ? theme.colorWarnText : theme.colorTextMuted }}>
              {plan.sets} sets · {Math.round(plan.seconds / 60)} min{plan.over ? ' · over the guide' : ''}
            </Text>
          </View>
        );
      })}
    </Card>
  );
}
