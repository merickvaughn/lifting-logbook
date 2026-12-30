import {
  DEFAULT_PHYSIQUE_SETTINGS,
  FRAME_MEASUREMENT_NOTES,
  getMeasurementKind,
  localToday,
  maintenanceRangeLimits,
  PHYSIQUE_RATIOS,
  POPULAR_RATIO_CONVENTIONS,
} from '@lifting-logbook/core';
import type { PhysiqueSettingsResponse, UpdatePhysiqueSettingsRequest, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT, PHYSIQUE_FRAME_AREAS, PHYSIQUE_RATIO_IDS, WEIGHT_UNIT_OPTIONS } from '@lifting-logbook/types/values';
import {
  ageYearOld,
  changeRangeUnit,
  physiqueFields,
  physiqueUpdate,
  type PhysiqueFields,
  type PhysiqueInput,
  type PhysiqueTextField,
  type RangeEdges,
} from '@lifting-logbook/view-models/physiqueSettings';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { FieldLabel, saveErrorMessage } from '../../../components/SettingsForm';
import { CheckRow } from '../../../components/supplements/CheckRow';
import { TextField } from '../../../components/TextField';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useTheme } from '../../../theme';

const UNIT_OPTIONS = WEIGHT_UNIT_OPTIONS.map((u) => ({ value: u, label: u }));
const DEFAULTS = DEFAULT_PHYSIQUE_SETTINGS;

type Loaded = { status: 'loading' | 'error' } | { status: 'loaded'; stored: PhysiqueSettingsResponse; unit: WeightUnit };

/**
 * Settings → Physique on a phone (#3378), the web's `/settings/physique`: the lifter's age, the
 * maintenance range, and the four checks' switches and thresholds, with the web's rules
 * (`@lifting-logbook/view-models/physiqueSettings`). One Save sends the settings whole. The values
 * are health data: a failure logs the operation's name only.
 */
export default function PhysiqueSettingsScreen() {
  const { scheme } = useTheme();
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<Loaded>({ status: 'loading' });

  const load = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    // A range not yet set starts in the lifter's weight unit (#2874); without it, the app default.
    const unit = client.fetchUserSettings().then(
      (s) => s.unit ?? DEFAULT_WEIGHT_UNIT,
      () => {
        console.warn('[settings] user settings read failed; the range unit starts at the default');
        return DEFAULT_WEIGHT_UNIT;
      },
    );
    Promise.all([client.fetchPhysiqueSettings(), unit]).then(
      ([stored, u]) => requests.isLatest(id) && setState({ status: 'loaded', stored, unit: u }),
      () => {
        console.warn('[settings] physique settings read failed');
        if (requests.isLatest(id)) setState({ status: 'error' });
      },
    );
  }, [client, requests]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Screen testID="settings-physique" align="start">
      <Stack.Screen options={{ title: 'Physique' }} />
      {state.status === 'loaded' ? (
        <PhysiqueSettingsForm initial={state.stored} unit={state.unit} />
      ) : (
        <LoadState
          status={state.status}
          loadingLabel="Loading your Physique settings"
          errorMessage="Couldn’t load your Physique settings. Check your connection and try again."
          onRetry={load}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function PhysiqueSettingsForm({ initial, unit }: { initial: PhysiqueSettingsResponse; unit: WeightUnit }) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [saved, setSaved] = useState(initial);
  const [fields, setFields] = useState(() => physiqueFields(initial, unit));
  const [busy, setBusy] = useState(false);
  /** Set at once, unlike `busy`, so a second tap before the next render sends nothing. */
  const sending = useRef(false);
  /** The last problem, and the input it is in (none for a failed save). */
  const [error, setError] = useState<{ message: string; field: PhysiqueInput | null } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  /** The range's edges as last typed, and their unit; cleared on any typing in an edge. */
  const rangeEntered = useRef<RangeEdges | null>(null);
  const today = localToday();

  /** A change from the form as React has it, so quick taps each count. */
  const update = (change: (f: PhysiqueFields) => PhysiqueFields) => {
    setFields(change);
    setStatus(null);
    setError(null);
  };
  const set = <K extends keyof PhysiqueFields>(key: K, value: PhysiqueFields[K]) => {
    if (key === 'rangeBottom' || key === 'rangeTop') rangeEntered.current = null;
    update((f) => ({ ...f, [key]: value }));
  };
  /** A decimal comma, as some keyboards type it, read as the point the rules expect. */
  const decimal = (t: string) => t.replace(',', '.');

  async function send(body: UpdatePhysiqueSettingsRequest, done: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const stored = await client.updatePhysiqueSettings(body, localToday());
      setSaved(stored);
      setFields(physiqueFields(stored, unit));
      rangeEntered.current = null;
      setStatus(done);
    } catch (e) {
      // Health data: the operation only, never the body or the values.
      console.warn('[settings] physique settings save failed');
      setError({ message: saveErrorMessage(e), field: null });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function save() {
    const result = physiqueUpdate(fields, saved);
    if ('problem' in result) {
      setStatus(null);
      setError(result.problem);
      return;
    }
    void send(result.body, 'Saved your Physique settings.');
  }

  function setRangeUnit(next: WeightUnit) {
    const changed = changeRangeUnit(fields, rangeEntered.current, next);
    rangeEntered.current = changed.entered;
    setFields(changed.fields);
    setStatus(null);
    setError(null);
  }

  const problem = (key: PhysiqueInput) => (error?.field === key ? error.message : null);
  const numberField = (key: PhysiqueTextField, label: string, unitWord: string, whole = false) => (
    <TextField
      label={`${label} (${unitWord})`}
      value={fields[key]}
      onChangeText={(t) => set(key, whole ? t : decimal(t))}
      keyboardType={whole ? 'number-pad' : 'decimal-pad'}
      editable={!busy}
      error={problem(key)}
    />
  );
  const toggle = (key: 'leftRightOn' | 'frameOn' | 'ratioOn' | 'changeOn', label: string) => (
    <CheckRow label={label} checked={fields[key]} disabled={busy} onPress={() => update((f) => ({ ...f, [key]: !f[key] }))}>
      <Text style={{ fontSize: 16, color: theme.colorText }}>{label}</Text>
    </CheckRow>
  );
  const hint = (children: ReactNode) => <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{children}</Text>;
  const heading = (title: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      {title}
    </Text>
  );
  const unitWord = fields.rangeUnit === 'kg' ? 'kg' : 'lb';
  const { min, max } = maintenanceRangeLimits(fields.rangeUnit);

  return (
    <>
      <Card>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
          Physique
        </Text>
        <Text style={{ fontSize: 16, color: theme.colorText }}>
          The checks the Physique tab runs on your measurements. They compare your measurements with proportion
          conventions; they aren’t a health assessment.
        </Text>
      </Card>

      <Card>
        {heading('Age')}
        {numberField('age', 'Age', 'whole years', true)}
        {hint(
          `The Jackson-Pollock seven-site body-fat method needs it. Leave it empty to clear it.${
            saved.ageSetOn !== null ? ` Entered ${saved.ageSetOn}.` : ''
          }${saved.ageSetOn !== null && ageYearOld(saved.ageSetOn, today) ? ' That was a year or more ago: check it is still right.' : ''}`,
        )}
      </Card>

      <Card>
        {heading('Maintenance range')}
        {hint('The body weight you aim to stay within when you aren’t cutting or bulking. Leave both empty to clear it.')}
        <FieldLabel>Unit</FieldLabel>
        <SegmentedControl label="Maintenance range unit" options={UNIT_OPTIONS} value={fields.rangeUnit} onChange={setRangeUnit} disabled={busy} />
        {numberField('rangeBottom', 'Bottom', unitWord)}
        {numberField('rangeTop', 'Top', unitWord)}
        {hint(`From ${min} to ${max} ${unitWord}.`)}
      </Card>

      <Card>
        {heading('Left and right')}
        {toggle('leftRightOn', 'Compare left and right')}
        {numberField('leftRightPercent', 'Flag a difference above', '%')}
        {hint(`Default ${DEFAULTS.leftRight.thresholdPercent}%: a tape measurement repeats to within about 1 to 2%.`)}
      </Card>

      <Card>
        {heading('Size against frame')}
        {toggle('frameOn', 'Compare each area with the size your frame predicts')}
        {numberField('framePercent', 'Flag an area under this share of the size your frame predicts', '%')}
        <FieldLabel>Areas to compare</FieldLabel>
        {PHYSIQUE_FRAME_AREAS.map((area) => {
          const label = getMeasurementKind(area)?.label ?? area;
          return (
            <CheckRow
              key={area}
              label={label}
              checked={fields.frameAreas[area]}
              disabled={busy}
              onPress={() => update((f) => ({ ...f, frameAreas: { ...f.frameAreas, [area]: !f.frameAreas[area] } }))}
            >
              <Text style={{ fontSize: 16, color: theme.colorText }}>{label}</Text>
              {FRAME_MEASUREMENT_NOTES[area] !== null ? (
                <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{FRAME_MEASUREMENT_NOTES[area]}</Text>
              ) : null}
            </CheckRow>
          );
        })}
        {hint(
          'Your frame is your height and your wrist and ankle sizes. The size it predicts for each area comes from a formula by Casey Butt, a writer on natural bodybuilding, published on his own website. It predicts the most a lean, drug-free bodybuilder builds after years of training, not an average size. He says most people never reach it in every area, so every area is off by default. It was written for men, so the check is unavailable with the female body-fat formula.',
        )}
      </Card>

      <Card>
        {heading('Ratio between areas')}
        {toggle('ratioOn', 'Compare ratios between areas')}
        {hint(
          'No ratio has a scientific reference, so none has a default band. Set the lowest, the highest or both; leave both empty for no finding.',
        )}
        {PHYSIQUE_RATIO_IDS.map((id) => {
          const { label } = PHYSIQUE_RATIOS[id];
          const convention = POPULAR_RATIO_CONVENTIONS[id];
          const band = (end: 'min' | 'max') => (
            <View style={{ flex: 1 }}>
              <TextField
                label={end === 'min' ? 'Lowest' : 'Highest'}
                accessibilityLabel={`${label}, ${end === 'min' ? 'lowest' : 'highest'}`}
                value={fields.bands[id][end]}
                onChangeText={(t) =>
                  update((f) => ({ ...f, bands: { ...f.bands, [id]: { ...f.bands[id], [end]: decimal(t) } } }))
                }
                keyboardType="decimal-pad"
                editable={!busy}
                error={problem(`${id}.${end}`)}
              />
            </View>
          );
          return (
            <View key={id} style={{ gap: 8 }}>
              <FieldLabel>{label}</FieldLabel>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {band('min')}
                {band('max')}
              </View>
              {convention ? hint(`Often given as ${convention.value}: ${convention.label.toLowerCase()}.`) : null}
            </View>
          );
        })}
      </Card>

      <Card>
        {heading('Change over time')}
        {toggle('changeOn', 'Flag an area that hasn’t grown')}
        {numberField('changePercent', 'Least growth', '%')}
        {numberField('changeMonths', 'Window', 'months', true)}
        {hint(
          `Default ${DEFAULTS.change.thresholdPercent}% over ${DEFAULTS.change.windowMonths} months, only while your body weight held or rose.`,
        )}
      </Card>

      <Card>
        {/*
          Repeated by Save, since the field it names can be a long way up a phone screen. A field's
          own message is already announced there, so only a failed save is an alert here.
        */}
        {error !== null ? (
          <Text
            accessibilityRole={error.field === null ? 'alert' : undefined}
            style={{ fontSize: 14, color: theme.colorErrorText }}
          >
            {error.message}
          </Text>
        ) : null}
        <View accessibilityLiveRegion="polite">
          {status !== null ? <Text style={{ fontSize: 14, color: theme.colorText }}>{status}</Text> : null}
        </View>
        <Button label={busy ? 'Saving…' : 'Save Physique settings'} disabled={busy} onPress={save} />
        <Button
          label="Restore defaults"
          variant="secondary"
          disabled={busy}
          onPress={() => void send({ settings: null }, 'Restored the default Physique settings.')}
        />
      </Card>
    </>
  );
}
