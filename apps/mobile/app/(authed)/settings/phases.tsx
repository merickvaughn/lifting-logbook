import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Text, View } from 'react-native';

import { ErrorRetry, LoadState } from '../../../components/LoadState';
import { PhaseStretchesCard } from '../../../components/phases/PhaseStretchesCard';
import { SuggestionDaysCard } from '../../../components/phases/SuggestionDaysCard';
import { Screen } from '../../../components/Screen';
import { usePhases } from '../../../lib/usePhases';
import { useTheme } from '../../../theme';

/**
 * Settings → Phases (#3166), as the web page `/settings/phases`: the diet phases and the training
 * phases, each its own timeline and card, then the focus-block suggestion lead time.
 */
export default function PhasesScreen() {
  const { theme, scheme } = useTheme();
  const state = usePhases();

  return (
    <Screen testID="phases-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Phases' }} />
      {state.status === 'loaded' ?
        <View style={{ gap: 16 }}>
          <Text style={{ fontSize: 16, color: theme.colorText }}>
            Record what your eating and your training were aimed at, and when. Each day can have one diet phase and one
            training phase, or none.
          </Text>
          <PhaseStretchesCard setting="diet" initialStretches={state.stretches.filter((s) => s.setting === 'diet')} />
          <PhaseStretchesCard setting="training" initialStretches={state.stretches.filter((s) => s.setting === 'training')} />
          {state.settings === null ?
            <ErrorRetry
              message="Couldn’t load when Focus work suggests a phase’s focus block. Check your connection and try again."
              onRetry={state.reloadSettings}
            />
          : <SuggestionDaysCard initialDays={state.settings.phaseSuggestionDays} />}
        </View>
      : <LoadState
          status={state.status}
          loadingLabel="Loading your phases"
          errorMessage="Couldn’t load your diet and training phases. Check your connection and try again."
          onRetry={state.reload}
        />
      }
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
