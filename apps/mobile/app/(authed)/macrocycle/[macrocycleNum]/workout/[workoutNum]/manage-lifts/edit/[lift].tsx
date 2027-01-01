import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Text } from 'react-native';

import { LiftEditorForm } from '../../../../../../../../components/liftEditor/LiftEditorForm';
import { LoadState } from '../../../../../../../../components/LoadState';
import { Screen } from '../../../../../../../../components/Screen';
import { liftEditorLoader } from '../../../../../../../../lib/liftEditor';
import { useMacrocycleView } from '../../../../../../../../lib/macrocycleViews';
import { useTheme } from '../../../../../../../../theme';

type Params = { macrocycleNum: string; workoutNum: string; lift: string };

/**
 * The web's Edit Lift page on the phone (#3523), opened from Manage Lifts' Edit: the lift's
 * settings and modifications. A save goes back to Manage Lifts, which says whose settings were
 * saved. A lift the workout doesn't plan, or a complex, has no editor, as on the web.
 */
export default function EditLiftScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { macrocycleNum, workoutNum: workoutParam, lift: liftParam } = useLocalSearchParams<Params>();
  const lift = liftParam ?? '';
  const workoutNum = Number(workoutParam);
  const loader = useMemo(() => liftEditorLoader(workoutNum, lift), [workoutNum, lift]);
  // The form takes its values from the first read, so coming back to the app needn't read again.
  const { load, retry } = useMacrocycleView('lift editor', loader, { tag: 'lift editor', onAppReturn: false });
  const view = load.status === 'loaded' ? load.view : null;

  return (
    <Screen testID="lift-editor-screen" align="start">
      <Stack.Screen options={{ title: view ? `Edit Lift: ${view.name}` : 'Edit Lift' }} />
      {load.status !== 'loaded' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the lift’s settings"
          errorMessage="Couldn’t load this lift’s settings. Check your connection and try again."
          onRetry={retry}
        />
      ) : view === null ? (
        <Text style={{ fontSize: 16, color: theme.colorText }}>Workout {workoutParam} doesn’t plan a lift called “{lift}”.</Text>
      ) : (
        <LiftEditorForm
          view={view}
          onSaved={(name) =>
            router.dismissTo({
              pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts',
              params: { macrocycleNum: macrocycleNum ?? '', workoutNum: workoutParam ?? '', saved: name },
            })
          }
        />
      )}
    </Screen>
  );
}
