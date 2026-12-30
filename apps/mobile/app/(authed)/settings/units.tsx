import type { LengthUnit, UserSettingsResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT, LENGTH_UNIT_OPTIONS, WEIGHT_UNIT_OPTIONS, resolveMidThighDistanceCm } from '@lifting-logbook/types/values';
import {
  lengthUnitAfterWeightChange,
  midThighBounds,
  midThighShown,
  parseMidThighDistance,
  unitsUpdate,
} from '@lifting-logbook/view-models/unitSettings';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { View } from 'react-native';

import { useApiClient } from '../../../api';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { FieldLabel, SettingsForm, saveErrorMessage } from '../../../components/SettingsForm';
import { TextField } from '../../../components/TextField';
import { useUserSettings } from '../../../lib/useUserSettings';
import { useTheme } from '../../../theme';

const WEIGHT_OPTIONS = WEIGHT_UNIT_OPTIONS.map((u) => ({ value: u, label: u }));
const LENGTH_OPTIONS = LENGTH_UNIT_OPTIONS.map((u) => ({ value: u, label: u }));

/**
 * Settings → Units on a phone (#3179), the web's `/settings/units`: the weight and length units
 * in one save, and where the mid-thigh measurement is taken, with the same rules as the web
 * (`@lifting-logbook/view-models/unitSettings`).
 */
export default function UnitsScreen() {
  const { scheme } = useTheme();
  const settings = useUserSettings();
  return (
    <Screen testID="settings-units" align="start">
      <Stack.Screen options={{ title: 'Units' }} />
      {settings.status === 'loaded' ? (
        <UnitsForms initial={settings.settings} />
      ) : (
        <LoadState
          status={settings.status}
          loadingLabel="Loading your units"
          errorMessage="Couldn’t load your units. Check your connection and try again."
          onRetry={settings.reload}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function UnitsForms({ initial }: { initial: UserSettingsResponse }) {
  const client = useApiClient();
  const [saved, setSaved] = useState({ unit: initial.unit ?? DEFAULT_WEIGHT_UNIT, lengthUnit: initial.lengthUnit });
  const [unit, setUnit] = useState<WeightUnit>(saved.unit);
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>(saved.lengthUnit);
  // Until the lifter picks a length unit here, it follows a weight-unit change (#1866).
  const [lengthPicked, setLengthPicked] = useState(false);
  const [units, setUnits] = useState({ saving: false, saved: false, error: null as string | null });

  // The API sends the lifter's distance, or the default for the length unit when they haven't set
  // one, so the distance is always drawn from what it last sent: after a unit change that is the
  // new unit's default, not the old default converted. An API from before #2272 sends none; fall
  // back to the default, as the web does.
  const shownIn = (cm: number | undefined, lengthUnit: LengthUnit) =>
    String(midThighShown(resolveMidThighDistanceCm(cm, lengthUnit), lengthUnit));
  const [distance, setDistance] = useState(shownIn(initial.midThighDistanceCm, saved.lengthUnit));
  const [mid, setMid] = useState({ saving: false, saved: false, error: null as string | null });
  const { min, max } = midThighBounds(saved.lengthUnit);
  // A units save can finish while a distance save is still out; the distance is then shown in the
  // length unit saved last, not the one it was typed in.
  const savedLengthUnit = useRef(saved.lengthUnit);
  savedLengthUnit.current = saved.lengthUnit;

  async function saveUnits() {
    setUnits({ saving: true, saved: false, error: null });
    try {
      const result = await client.updateUserSettings(unitsUpdate(unit, lengthUnit, saved));
      const next = { unit: result.unit ?? DEFAULT_WEIGHT_UNIT, lengthUnit: result.lengthUnit };
      setSaved(next);
      setUnit(next.unit);
      setLengthUnit(next.lengthUnit);
      setLengthPicked(false);
      // The distance below is shown in the length unit, so it's shown again in the new one.
      setDistance(shownIn(result.midThighDistanceCm, next.lengthUnit));
      setUnits({ saving: false, saved: true, error: null });
    } catch (e) {
      console.warn('[settings] units save failed', e);
      setUnits({ saving: false, saved: false, error: saveErrorMessage(e) });
    }
  }

  async function saveDistance() {
    const parsed = parseMidThighDistance(distance, saved.lengthUnit);
    if ('error' in parsed) {
      setMid({ saving: false, saved: false, error: parsed.error });
      return;
    }
    setMid({ saving: true, saved: false, error: null });
    try {
      const result = await client.updateUserSettings({ midThighDistanceCm: parsed.cm });
      setDistance(shownIn(result.midThighDistanceCm, savedLengthUnit.current));
      setMid({ saving: false, saved: true, error: null });
    } catch (e) {
      // A body-measurement setting: the log names the operation only.
      console.warn('[settings] mid-thigh distance save failed');
      setMid({ saving: false, saved: false, error: saveErrorMessage(e) });
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <SettingsForm
        title="Units"
        description="How weights and body measurements are shown across the app. Until you choose a length unit, it follows the weight unit: inches with lbs, centimetres with kg. Values are always stored at full precision."
        saving={units.saving}
        saved={units.saved}
        error={units.error}
        onSave={saveUnits}
      >
        <FieldLabel>Weight unit</FieldLabel>
        <SegmentedControl
          label="Weight unit"
          options={WEIGHT_OPTIONS}
          value={unit}
          onChange={(next) => {
            setUnit(next);
            setLengthUnit(lengthUnitAfterWeightChange(next, lengthUnit, saved, lengthPicked));
            setUnits((s) => ({ ...s, saved: false }));
          }}
        />
        <FieldLabel>Length unit</FieldLabel>
        <SegmentedControl
          label="Length unit"
          options={LENGTH_OPTIONS}
          value={lengthUnit}
          onChange={(next) => {
            setLengthUnit(next);
            setLengthPicked(true);
            setUnits((s) => ({ ...s, saved: false }));
          }}
        />
      </SettingsForm>
      <SettingsForm
        title="Mid-thigh distance"
        description="The Mid-thigh measurement is taken this far above the top of the kneecap, so every reading uses the same point. Keep it the same once you start measuring there."
        saveLabel="Save distance"
        saving={mid.saving}
        saved={mid.saved}
        error={mid.error}
        onSave={saveDistance}
      >
        <TextField
          label={`Distance above the kneecap (${saved.lengthUnit}), ${min} to ${max}`}
          value={distance}
          keyboardType="decimal-pad"
          onChangeText={(text) => {
            setDistance(text);
            setMid((s) => ({ ...s, saved: false }));
          }}
        />
      </SettingsForm>
    </View>
  );
}
