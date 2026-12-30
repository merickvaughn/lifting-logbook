import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Text } from 'react-native';

import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SupplementForm, type FormMode } from '../../../components/supplements/SupplementForm';
import { supplementsChanged } from '../../../lib/supplementsChanged';
import { useSupplements } from '../../../lib/useSupplements';
import { useTheme } from '../../../theme';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The link's day type, if the stack just read still has it; else the first. A stale list or an old
 * link can name one deleted on the web, which the form would tick out of sight and the API refuse.
 */
const knownDayType = (dayTypes: readonly { id: string }[], asked: string | undefined): string =>
  (dayTypes.find((d) => d.id === asked) ?? dayTypes[0])?.id ?? '';

const PRESETS = ['workout', 'daily', 'pending'] as const;

/**
 * The Add/Edit supplement form as a screen (#3306), opened from the list's Add buttons
 * (`?kind=add&preset=…`) or an item's details (`?kind=edit|replace&itemId=…&from=details`). A save
 * goes back to the list, which says what it did; Cancel goes back to what opened the form.
 */
export default function SupplementFormScreen() {
  const { theme, scheme } = useTheme();
  const params = useLocalSearchParams<{ kind?: string; preset?: string; itemId?: string; dayType?: string; from?: string }>();
  const kind = one(params.kind);
  const itemId = one(params.itemId) ?? '';
  const state = useSupplements({ listen: false });
  const item = state.status === 'loaded' ? state.stack.items.find((i) => i.id === itemId) : undefined;
  const preset = PRESETS.find((p) => p === one(params.preset)) ?? 'daily';
  const mode: FormMode | undefined =
    kind === 'edit' || kind === 'replace' ? (item ? { kind, item } : undefined) : { kind: 'add', preset };
  const title = mode?.kind === 'edit' ? `Edit ${mode.item.name}` : 'Add supplement';

  return (
    <Screen testID="supplement-form-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title }} />
      {state.status !== 'loaded' ?
        <LoadState
          status={state.status}
          loadingLabel="Loading your supplements"
          errorMessage="Couldn’t load your supplements. Try again in a moment."
          onRetry={state.reload}
        />
      : mode === undefined ?
        <Text style={{ fontSize: 16, color: theme.colorText }}>This item isn’t in your supplements any more.</Text>
      : <SupplementForm
          stack={state.stack}
          mode={mode}
          dayTypeId={knownDayType(state.stack.dayTypes, one(params.dayType))}
          fromDetails={one(params.from) === 'details'}
          onCancel={() => router.back()}
          onDone={(done) => {
            // A save closes everything, as on the web: the list says what it did.
            supplementsChanged(done);
            router.dismissTo('/supplements');
          }}
        />
      }
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
