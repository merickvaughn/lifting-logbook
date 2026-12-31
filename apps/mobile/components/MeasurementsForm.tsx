import { addDaysUTC, BODY_FAT_KIND, isCalculatedBodyFatMethod, localToday, parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { BodyFatFormula, BodyFatMethod, BodyMeasurementSide, UserSettingsResponse } from '@lifting-logbook/types';
import { BODY_FAT_FORMULAS } from '@lifting-logbook/types/values';
import {
  BODY_FAT_FORMULA_LABELS,
  BODY_FAT_FORMULA_NOTE,
  bodyFatCalculatedFrom,
  bodyFatMethodChoiceLabel,
  CALCULATED_BODY_FAT_METHODS,
  collectMeasurements,
  displayUnitFor,
  flatToAround,
  FORM_BODY_FAT_METHODS,
  measurementFieldKey,
  measurementFieldName,
  measurementFormSections,
  measurementHint,
  measurementsSavedText,
  SKINFOLD_BODY_FAT_METHOD,
  withoutValueIndex,
  type MeasurementFormSection,
} from '@lifting-logbook/view-models/measurements';
import { PHYSIQUE_SETTINGS_PATH } from '@lifting-logbook/view-models/physique';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../api';
import { useOpenWeb } from '../open-web';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { ChoiceSheet } from './ChoiceSheet';
import { useShowView } from './Screen';
import { SegmentedControl } from './SegmentedControl';
import { TextField } from './TextField';

type Props = {
  /** The lifter's settings: the length unit values are saved in, the body-fat formula, mid-thigh's distance. */
  settings: UserSettingsResponse;
  /** Called after a save, so the screen reads its findings again. */
  onSaved: () => void;
  /** Whether its tab is shown; leaving it clears a save's message (#3367). */
  active?: boolean;
};

const daysBefore = (iso: string, days: number) => toIsoDate(addDaysUTC(parseIsoDate(iso), -days));
const METHOD_OPTIONS = [
  { value: '', label: 'Choose…' },
  ...[...FORM_BODY_FAT_METHODS, ...CALCULATED_BODY_FAT_METHODS].map((m) => ({ value: m, label: bodyFatMethodChoiceLabel(m) })),
];

/**
 * Records body measurements for a day through the app's own client (#3210), the web's History >
 * Measurements form on a phone, with the same shared rules (`collectMeasurements`): every field
 * optional, the kinds the lifter has recorded first, a limb as one value or left and right, a
 * flat-span kind around or flat, and body fat with how it was measured. A calculated method saves
 * no value and asks for the body-fat formula when none is set.
 *
 * About 40 kinds would be several screens of fields, so each group past the lifter's own is closed
 * until chosen. The day is stepped back from today, as the weigh-in form's is (#3001).
 */
export function MeasurementsForm({ settings, onSaved, active = true }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const openWeb = useOpenWeb();
  const showView = useShowView();
  const { lengthUnit, midThighDistanceCm } = settings;
  const today = localToday();
  const [back, setBack] = useState(0);
  const date = back === 0 ? today : daysBefore(today, back);
  /** The form's groups, once the kinds the lifter has recorded are read: null until then. */
  const [sections, setSections] = useState<MeasurementFormSection[] | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set(['yours']));
  const [fields, setFields] = useState<Record<string, string>>({});
  const [split, setSplit] = useState<ReadonlySet<string>>(new Set());
  const [flat, setFlat] = useState<ReadonlySet<string>>(new Set());
  const [fatMethod, setFatMethod] = useState<BodyFatMethod | ''>('');
  const [formula, setFormula] = useState<BodyFatFormula | null>(settings.bodyFatFormula);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const lastSaved = useRef<string | null>(null);
  const result = useRef<View>(null);

  useEffect(() => {
    let live = true;
    // Structure-only on failure: without the read every kind is in its own group, none first, and
    // the form still saves.
    client.fetchMeasurements({ excludeKind: 'weight' }).then(
      (entries) => live && setSections(measurementFormSections(new Set(entries.map((e) => e.kind)))),
      () => live && setSections(measurementFormSections(new Set())),
    );
    return () => {
      live = false;
    };
  }, [client]);

  // A save's message is about that moment. Once the lifter leaves the tab, a value it names may be
  // deleted on History (#3367), so it doesn't wait there to be read as still true.
  useEffect(() => {
    if (active) return;
    setSaved(null);
    lastSaved.current = null;
  }, [active]);

  // A save's message, or what stopped it, is under Save, below the fields typed in: show it.
  useEffect(() => {
    if ((saved !== null || error !== null) && result.current !== null) showView(result.current);
  }, [saved, error, showView]);

  const fatCalculated = fatMethod !== '' && isCalculatedBodyFatMethod(fatMethod);
  const toggle = (setter: typeof setSplit, id: string) =>
    setter((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const set = (key: string, value: string) => {
    setFields((f) => ({ ...f, [key]: value }));
    setSaved(null);
    setError(null);
  };

  async function save() {
    setError(null);
    setSaved(null);
    const values = collectMeasurements({ fields, split, flat, fatMethod, lengthUnit });
    if (typeof values === 'string') {
      setError(values);
      return;
    }
    setBusy(true);
    try {
      await client.recordMeasurements(date, values);
      setFields({});
      const message = measurementsSavedText(date, values, flat);
      // A repeat of the last save says so, or it would read as the old message left on screen (#2938).
      setSaved(lastSaved.current === message ? `Saved again: ${message}` : `Saved ${message}`);
      lastSaved.current = message;
      Keyboard.dismiss();
      onSaved();
    } catch (e) {
      // The API's own words for a value it refuses, naming the field; otherwise the connection.
      const refused = e instanceof ApiClientError && (e.status === 400 || e.status === 422) && e.body?.message !== undefined;
      setError(refused ? withoutValueIndex(e.message) : 'Couldn’t save the measurements. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const when = back === 0 ? 'today' : back === 1 ? 'yesterday' : `${back} days ago`;
  return (
    <View style={styles.form}>
      <Text style={styles.muted}>Every field is optional. A measurement already recorded for the day gets the new value.</Text>
      <Text style={styles.label}>
        For {when}, {date}
      </Text>
      <View style={styles.row}>
        <View style={styles.cell}>
          <Button
            label="Earlier day"
            variant="secondary"
            disabled={busy}
            accessibilityLabel={`Earlier day, ${daysBefore(date, 1)}`}
            onPress={() => setBack((b) => b + 1)}
          />
        </View>
        <View style={styles.cell}>
          {/* No measurement for a day that hasn't come yet. */}
          <Button
            label="Later day"
            variant="secondary"
            disabled={busy || back === 0}
            accessibilityLabel={back === 0 ? 'Later day' : `Later day, ${daysBefore(date, -1)}`}
            onPress={() => setBack((b) => Math.max(0, b - 1))}
          />
        </View>
      </View>
      {sections === null ? <Text style={styles.muted}>Loading the list of measurements…</Text> : null}
      {sections?.map((section) => {
        const isOpen = opened.has(section.key);
        return (
          <View key={section.key} style={styles.group}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${section.legend}, ${section.kinds.length} kind${section.kinds.length === 1 ? '' : 's'}`}
              accessibilityState={{ expanded: isOpen }}
              onPress={() => toggle(setOpened, section.key)}
              style={styles.groupButton}
            >
              <Text style={[styles.groupTitle, styles.grow]}>{section.legend}</Text>
              <Text style={styles.groupTitle}>{isOpen ? '−' : '+'}</Text>
            </Pressable>
            {isOpen && section.key === 'yours' ? (
              <Text style={styles.muted}>The kinds you’ve recorded before. Every other kind is below, in its group.</Text>
            ) : null}
            {isOpen &&
              section.kinds.map((kind) => {
                const unit = displayUnitFor(kind, lengthUnit);
                const isSplit = split.has(kind.id);
                const isFlat = flat.has(kind.id);
                const isFat = kind.id === BODY_FAT_KIND;
                const sides: BodyMeasurementSide[] = isSplit ? ['left', 'right'] : ['none'];
                return (
                  <View key={kind.id} style={styles.kind}>
                    <Text style={styles.label}>{kind.label}</Text>
                    <Text style={styles.muted}>{measurementHint(kind, lengthUnit, midThighDistanceCm)}</Text>
                    {isFat ? (
                      <ChoiceSheet
                        label="Method"
                        options={METHOD_OPTIONS}
                        value={fatMethod}
                        onChange={(m) => {
                          setFatMethod(m as BodyFatMethod | '');
                          setSaved(null);
                          setError(null);
                        }}
                      />
                    ) : null}
                    {isFat && fatCalculated ? (
                      <CalculatedNote
                        method={fatMethod}
                        formula={formula}
                        onFormulaSaved={(chosen) => {
                          setFormula(chosen);
                          setSaved(`Saved the body-fat formula: ${BODY_FAT_FORMULA_LABELS[chosen].toLowerCase()}.`);
                        }}
                        onOpenSettings={() => openWeb(PHYSIQUE_SETTINGS_PATH)}
                        styles={styles}
                      />
                    ) : (
                      sides.map((side) => {
                        const key = measurementFieldKey(kind.id, side);
                        const raw = fields[key] ?? '';
                        const n = Number(raw.trim().replace(',', '.'));
                        // A side's field names its body part too, or a screen reader hears only "Left".
                        const name = measurementFieldName(kind, side);
                        return (
                          <View key={side} style={styles.field}>
                            <TextField
                              label={`${name} (${unit}${isFlat ? ', flat' : ''})`}
                              inputMode="decimal"
                              keyboardType="decimal-pad"
                              value={raw}
                              onChangeText={(text) => set(key, text)}
                            />
                            {isFlat && raw.trim() !== '' && n > 0 ? (
                              <Text accessibilityLiveRegion="polite" style={styles.muted}>
                                Flat {n} {unit} → saves {flatToAround(kind.id, n)} {unit} around
                              </Text>
                            ) : null}
                          </View>
                        );
                      })
                    )}
                    {kind.flatSpan ? (
                      <SegmentedControl
                        label={`${kind.label}: around or flat`}
                        options={[
                          { value: 'around', label: 'Around' },
                          { value: 'flat', label: 'Flat' },
                        ]}
                        value={isFlat ? 'flat' : 'around'}
                        onChange={(v) => {
                          if ((v === 'flat') !== isFlat) toggle(setFlat, kind.id);
                        }}
                      />
                    ) : null}
                    {kind.limb ? (
                      <Button
                        label={isSplit ? 'Use one value' : 'Add other side'}
                        variant="secondary"
                        accessibilityLabel={isSplit ? `${kind.label}: use one value` : `${kind.label}: add other side`}
                        onPress={() => toggle(setSplit, kind.id)}
                      />
                    ) : null}
                  </View>
                );
              })}
          </View>
        );
      })}
      <Button label={busy ? 'Saving…' : 'Save measurements'} disabled={busy || sections === null} onPress={save} />
      <View ref={result}>
        {error === null ? null : (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {saved === null ? null : (
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            {saved}
          </Text>
        )}
      </View>
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

/**
 * What a calculated method is worked out from, and the body-fat formula: asked for when none is
 * set, with a way to change it once one is (#2072). Jackson-Pollock also needs the lifter's age,
 * which Physique settings on the web hold (#2276).
 */
function CalculatedNote({
  method,
  formula,
  onFormulaSaved,
  onOpenSettings,
  styles,
}: {
  method: BodyFatMethod;
  formula: BodyFatFormula | null;
  onFormulaSaved: (formula: BodyFatFormula) => void;
  onOpenSettings: () => void;
  styles: Styles;
}) {
  const client = useApiClient();
  const [changing, setChanging] = useState(false);
  const [choice, setChoice] = useState<BodyFatFormula | null>(formula);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [age, setAge] = useState<number | null | 'unread' | 'failed'>('unread');
  const needsAge = method === SKINFOLD_BODY_FAT_METHOD;

  useEffect(() => {
    if (!needsAge) return;
    let live = true;
    client.fetchPhysiqueSettings().then(
      (stored) => live && setAge(stored.age),
      () => live && setAge('failed'),
    );
    return () => {
      live = false;
    };
  }, [client, needsAge]);

  async function saveFormula() {
    if (choice === null) {
      setError('Choose male or female to save.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.updateUserSettings({ bodyFatFormula: choice });
      setChanging(false);
      onFormulaSaved(choice);
    } catch {
      // The formula is health data: nothing about it is logged.
      setError('Couldn’t save the formula. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const asking = formula === null || changing;
  return (
    <View style={styles.field}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        The app calculates this from {bodyFatCalculatedFrom(method, formula)}. Record those here; no percentage is saved.
        {formula !== null && !changing ? ` It uses the ${formula} formula.` : ''}
      </Text>
      {formula !== null && !changing ? <Button label="Change formula" variant="secondary" onPress={() => setChanging(true)} /> : null}
      {needsAge && age !== 'unread' && typeof age !== 'number' ? (
        <>
          <Text style={styles.text}>
            {age === 'failed' ? 'Couldn’t read your age just now.' : 'This method needs your age, which isn’t set.'}
          </Text>
          <Button label="Set your age in Physique settings on the web" variant="secondary" opensBrowser onPress={onOpenSettings} />
        </>
      ) : null}
      {asking ? (
        <View style={styles.field}>
          <Text accessibilityRole="header" style={styles.label}>
            Body-fat formula: male / female
          </Text>
          <Text style={styles.muted}>{BODY_FAT_FORMULA_NOTE}</Text>
          <SegmentedControl<BodyFatFormula | ''>
            label="Body-fat formula"
            options={BODY_FAT_FORMULAS.map((f) => ({ value: f, label: BODY_FAT_FORMULA_LABELS[f] }))}
            value={choice ?? ''}
            onChange={(f) => {
              if (f !== '') setChoice(f);
              setError(null);
            }}
          />
          <Button label={busy ? 'Saving…' : 'Save formula'} variant="secondary" disabled={busy} onPress={() => void saveFormula()} />
          {error === null ? null : (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    form: { gap: 12 },
    row: { flexDirection: 'row', gap: 8 },
    cell: { flex: 1 },
    grow: { flex: 1 },
    group: { gap: 12 },
    groupButton: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 8,
    },
    groupTitle: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    kind: { gap: 8, paddingLeft: 4 },
    field: { gap: 8 },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    text: { fontSize: 14, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
