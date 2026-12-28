import type { BodyWeightResponse, StrengthGoalResponse } from '@lifting-logbook/types';
import { goalNames, uncardedGoals } from '@lifting-logbook/view-models/strengthGoals';
import { Stack, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';

import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { BodyWeightCard } from '../../../components/strengthGoals/BodyWeightCard';
import { LiftGoalCards } from '../../../components/strengthGoals/LiftGoalCards';
import { OtherGoalsCard } from '../../../components/strengthGoals/OtherGoalsCard';
import { useStrengthGoals, type StrengthGoalsData } from '../../../lib/useStrengthGoals';
import { useTheme } from '../../../theme';

/**
 * Settings → Strength Goals (#3165), as the web page `/settings/strength-goals`: the latest body
 * weight with Record new weight, a goal card per lift with a training max, and the goals no card
 * reaches, in that order.
 */
export default function StrengthGoalsScreen() {
  const { scheme } = useTheme();
  const state = useStrengthGoals();
  // Read again when the screen is shown again, as after Go to Training Maxes: a max added there
  // brings its card (#3191 review). The first focus is the initial load.
  const shown = useRef(false);
  const { reload } = state;
  useFocusEffect(
    useCallback(() => {
      if (shown.current) reload();
      shown.current = true;
    }, [reload]),
  );

  return (
    <Screen testID="strength-goals-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Strength Goals' }} />
      {state.status === 'loaded' ? (
        <StrengthGoalsContent {...state.data} />
      ) : (
        <LoadState
          status={state.status}
          loadingLabel="Loading your strength goals"
          errorMessage="Couldn’t load your strength goals. Check your connection and try again."
          onRetry={state.reload}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function StrengthGoalsContent({ program, unit, maxes, goals, bodyWeight, customLifts }: StrengthGoalsData) {
  const [shownBw, setShownBw] = useState<BodyWeightResponse | null>(bodyWeight);
  // The goals stored now, kept as saves and removals land. The ref holds the latest list before
  // React re-renders, so a handler resuming after its `await` builds on any change another made.
  const [storedGoals, setStoredGoals] = useState(goals);
  const goalsRef = useRef(goals);
  function updateGoals(update: (prev: StrengthGoalResponse[]) => StrengthGoalResponse[]) {
    goalsRef.current = update(goalsRef.current);
    setStoredGoals(goalsRef.current);
    return goalsRef.current;
  }

  // While a removal in one part runs, the other part's buttons wait (#3191 review): a removal and a
  // save or another removal landing in either order could leave a card showing a goal that's gone.
  const [cardsBusy, setCardsBusy] = useState(false);
  const [otherBusy, setOtherBusy] = useState(false);

  const maxLifts = maxes.map((m) => m.lift);
  const nameOf = goalNames(maxLifts, storedGoals.map((g) => g.lift), customLifts);
  const uncarded = uncardedGoals(maxLifts, storedGoals);

  return (
    <View style={{ gap: 16 }}>
      <BodyWeightCard unit={unit} bodyWeight={shownBw} onRecorded={setShownBw} />
      <LiftGoalCards
        program={program}
        maxes={maxes}
        unit={unit}
        bodyWeight={shownBw}
        goals={storedGoals}
        updateGoals={updateGoals}
        nameOf={nameOf}
        locked={otherBusy}
        onBusyChange={setCardsBusy}
      />
      {uncarded.length > 0 ? (
        <OtherGoalsCard
          program={program}
          goals={uncarded}
          unit={unit}
          nameOf={nameOf}
          onRemoved={(goalLift) => updateGoals((prev) => prev.filter((g) => g.lift !== goalLift))}
          locked={cardsBusy}
          onBusyChange={setOtherBusy}
        />
      ) : null}
    </View>
  );
}
