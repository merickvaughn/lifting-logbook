import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';

import { ErrorRetry, LoadState } from '../../../components/LoadState';
import { RepMaxCard } from '../../../components/RepMaxCard';
import { Screen } from '../../../components/Screen';
import { MaxesCard } from '../../../components/trainingMaxes/MaxesCard';
import { MaxHistoryCard } from '../../../components/trainingMaxes/MaxHistoryCard';
import { MaxImportsCard } from '../../../components/trainingMaxes/MaxImportsCard';
import { MissingMaxesCard } from '../../../components/trainingMaxes/MissingMaxesCard';
import { useTrainingMaxes } from '../../../lib/useTrainingMaxes';
import { useTheme } from '../../../theme';

/**
 * Settings → Training Maxes (#3163), as the web page `/settings/training-maxes`: the lifts without
 * a max, the active program's maxes, its training-max imports with Undo, the max history and the
 * rep-max calculator, in that order, each a card.
 */
export default function TrainingMaxesScreen() {
  const { scheme } = useTheme();
  const state = useTrainingMaxes();

  return (
    <Screen testID="training-maxes-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Training Maxes' }} />
      {state.status === 'loaded' ? (
        <TrainingMaxesContent {...state} />
      ) : (
        <LoadState
          status={state.status}
          loadingLabel="Loading your training maxes"
          errorMessage="Couldn’t load your training maxes. Check your connection and try again."
          onRetry={state.reload}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function TrainingMaxesContent({
  data,
  stale,
  reload,
  reloadMaxes,
}: Extract<ReturnType<typeof useTrainingMaxes>, { status: 'loaded' }>) {
  const { program, unit, maxes, history, imports, missing, customLifts } = data;
  // The cards copy what they show into their own state. An undo removes its import from the list,
  // so keying them on the list starts them over with the restored maxes; otherwise the table's next
  // Save would write the undone values back (#1405). A read that only adds a max keeps the table's
  // unsaved edits, as on the web.
  const importsKey = (imports ?? []).map((b) => b.id).join(',');
  return (
    <View style={{ gap: 16 }}>
      {stale ? (
        <ErrorRetry
          message="Couldn’t refresh your training maxes, so what’s shown may be out of date. Saving is off until they refresh."
          onRetry={reload}
        />
      ) : null}
      {missing ? (
        <MissingMaxesCard key={`missing:${importsKey}`} program={program} missing={missing} preferredUnit={unit} onSetUp={reloadMaxes} />
      ) : null}
      <MaxesCard key={`maxes:${importsKey}`} program={program} maxes={maxes} customLifts={customLifts} unit={unit} stale={stale} />
      <MaxImportsCard imports={imports} onUndone={reload} />
      <MaxHistoryCard key={`history:${importsKey}`} program={program} entries={history} unit={unit} />
      <RepMaxCard unit={unit} />
    </View>
  );
}
