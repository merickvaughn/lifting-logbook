import { isLiftDoable } from '@lifting-logbook/core';
import type { EquipmentItem } from '@lifting-logbook/types';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { EquipmentChoice } from '../../../components/EquipmentChoice';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SettingsForm, saveErrorMessage } from '../../../components/SettingsForm';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useOpenWeb } from '../../../open-web';
import { useTheme } from '../../../theme';
import { DEFAULT_PROGRAM } from '../../../workout';

/** The current program's web page and the lifts it plans, for the count after a save (#2534). */
type ProgramLifts = { path: string; lifts: string[] };

type Loaded = { status: 'loading' | 'error' } | { status: 'loaded'; equipment: EquipmentItem[] | null };

/**
 * Settings → Equipment on a phone (#3375), the web's `/settings/equipment`: "I have everything" or
 * only what's ticked, and after a save how many lifts in the current program the list can't do.
 */
export default function EquipmentScreen() {
  const { scheme } = useTheme();
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [program, setProgram] = useState<ProgramLifts | null>(null);

  const load = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    setProgram(null);
    // The form shows as soon as the list arrives; the program read is only for the count after a
    // save, so it arrives when it can, and when it fails the form saves without it.
    (async (): Promise<ProgramLifts | null> => {
      try {
        const [settings, customLifts] = await Promise.all([client.fetchUserSettings(), client.fetchCustomLifts()]);
        const name = settings.activeProgram ?? DEFAULT_PROGRAM;
        const [dashboard, specs] = await Promise.all([client.fetchMacrocycleDashboard(name), client.fetchProgramSpec(name)]);
        if (!dashboard) return null;
        // The program page never marks a custom lift, even one named like a built-in, so neither does the count.
        const custom = new Set(customLifts.flatMap(({ id: liftId, name: liftName }) => [liftId, liftName]));
        const lifts = [...new Set(specs.map(({ lift }) => lift))].filter((lift) => !custom.has(lift));
        return { path: `/macrocycle/${dashboard.macrocycleNum}/program`, lifts };
      } catch (e) {
        console.warn('[settings] equipment program read failed, no count after a save', e);
        return null;
      }
    })().then((lifts) => requests.isLatest(id) && setProgram(lifts));
    client.fetchEquipment().then(
      (stored) => requests.isLatest(id) && setState({ status: 'loaded', equipment: stored.equipment }),
      // No form: showing "I have everything" would invite saving over a list that exists.
      () => requests.isLatest(id) && setState({ status: 'error' }),
    );
  }, [client, requests]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Screen testID="settings-equipment" align="start">
      <Stack.Screen options={{ title: 'Equipment' }} />
      {state.status === 'loaded' ? (
        <EquipmentForm initial={state.equipment} program={program} />
      ) : (
        <LoadState
          status={state.status}
          loadingLabel="Loading your equipment"
          errorMessage="Couldn’t load your equipment. Check your connection and try again."
          onRetry={load}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function EquipmentForm({ initial, program }: { initial: EquipmentItem[] | null; program: ProgramLifts | null }) {
  const client = useApiClient();
  const openWeb = useOpenWeb();
  const [value, setValue] = useState(initial);
  const [state, setState] = useState({ saving: false, saved: false, error: null as string | null });
  const [said, setSaid] = useState({ text: '', undoable: 0 });

  async function save() {
    setState({ saving: true, saved: false, error: null });
    try {
      const { equipment } = await client.putEquipment({ equipment: value });
      setValue(equipment);
      const undoable = equipment === null ? 0 : (program?.lifts.filter((lift) => !isLiftDoable(lift, equipment)).length ?? 0);
      const text =
        equipment === null
          ? 'Saved: you have everything.'
          : `Saved: ${equipment.length} ${equipment.length === 1 ? 'item' : 'items'}.`;
      setSaid({
        text:
          program && undoable > 0
            ? `${text} ${undoable === 1 ? '1 lift in your program needs' : `${undoable} lifts in your program need`} equipment you don’t have.`
            : text,
        undoable,
      });
      setState({ saving: false, saved: true, error: null });
    } catch (e) {
      console.warn('[settings] equipment save failed', e);
      setState({ saving: false, saved: false, error: saveErrorMessage(e) });
    }
  }

  return (
    <SettingsForm
      title="Equipment"
      description="Tell the app what you can train with. Your program and workouts then mark the lifts you can’t do and suggest ones you can. A lift you have saved substitutions for is swapped for the first one you can do."
      saveLabel="Save equipment"
      savedText={said.text}
      afterSaved={
        program && said.undoable > 0 ? (
          <Button label="See them marked, with swaps" variant="secondary" opensBrowser onPress={() => openWeb(program.path)} />
        ) : null
      }
      saving={state.saving}
      saved={state.saved}
      error={state.error}
      onSave={save}
    >
      <EquipmentChoice
        value={value}
        disabled={state.saving}
        onChange={(next) => {
          setValue(next);
          setState((s) => ({ ...s, saved: false, error: null }));
        }}
      />
    </SettingsForm>
  );
}
