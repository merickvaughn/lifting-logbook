import {
  LIFT_CATALOG,
  complexIdOf,
  complexLift,
  localToday,
  lookupLift,
  programWorkoutKeys,
  withLengthWeeks,
} from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  CustomLiftResponse,
  CustomProgramResponse,
  CustomProgramSpecResponseRow,
  ProposedAdditionResponse,
  WarmUpBasis,
} from '@lifting-logbook/types';
import {
  CUSTOM_PROGRAM_LENGTH_MAX,
  CUSTOM_PROGRAM_LENGTH_MIN,
  DEFAULT_WEIGHT_INCREMENT,
  LOAD_PCT_MAX,
  LOAD_PCT_MIN,
  PROPOSED_ADDITION_LIMITS,
} from '@lifting-logbook/types/values';
import {
  CUSTOM_PROGRAM_WEEKS,
  MAX_DAYS,
  MAX_INSTANCES_PER_DAY,
  SETS_REPS_MAX,
  SETS_REPS_MIN,
  WEEKS,
  WEEK_LABELS,
  backOffProblem,
  catalogProgramFor,
  dayOffsets,
  daysFromSpecs,
  defaultWeeks,
  editorSave,
  loneGroupError,
  percentOf,
  planListChanges,
  runListPlan,
  templateSeedSpecs,
  templateWeeks,
  uid,
  type EditableWeek,
  type ListPlan,
  type StagedMove,
  type StagedPromote,
  type WeekParams,
  type WorkoutDayModel,
} from '@lifting-logbook/view-models/programEditor';
import { switchProgramError } from '@lifting-logbook/view-models/programBrowse';
import { orderProposedAdditions, proposedLiftChoices } from '@lifting-logbook/view-models/proposedAdditions';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { usePreventRemove } from '@react-navigation/native';
import { Stack, router, useLocalSearchParams, useNavigation } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LiftPicker } from '../../components/LiftPicker';
import { ErrorRetry } from '../../components/LoadState';
import { Screen } from '../../components/Screen';
import { SegmentedControl } from '../../components/SegmentedControl';
import { TextField } from '../../components/TextField';
import { useOpenWeb } from '../../open-web';
import { programsChanged } from '../../lib/programsChanged';
import { useUserSettings } from '../../lib/useUserSettings';
import { useTheme, type Theme } from '../../theme';

type Mode = 'new' | 'clone' | 'edit';
type Params = { mode?: string; id?: string; template?: string };

const CATALOG_NAMES: readonly string[] = LIFT_CATALOG.map((l) => l.name as string);
const SETS_REPS_RANGE = `From ${SETS_REPS_MIN} to ${SETS_REPS_MAX}.`;
/** A sets or reps entry the API takes: a whole number in range, or null. */
const wholeInRange = (n: number): number | null =>
  Number.isInteger(n) && n >= SETS_REPS_MIN && n <= SETS_REPS_MAX ? n : null;
const WEEK_OPTIONS = WEEKS.map((w) => ({ value: String(w) as `${EditableWeek}`, label: WEEK_LABELS[w] }));

/** How many workouts a macrocycle of the program has, as the API numbers them (as on web). */
const workoutCount = (p: CustomProgramResponse): number =>
  programWorkoutKeys(p.id, withLengthWeeks(p.specs, p.lengthWeeks)).length;

/** What the editor starts from, read once the screen opens. */
type Seed = {
  existing: CustomProgramResponse | null;
  name: string;
  description: string;
  lengthText: string;
  days: WorkoutDayModel[];
  warmUpBasis: WarmUpBasis;
};

function seedOf(mode: Mode, existing: CustomProgramResponse | null, template: string | undefined): Seed {
  const specs: readonly CustomProgramSpecResponseRow[] =
    existing?.specs && existing.specs.length > 0
      ? existing.specs
      : mode === 'clone' && template
        ? templateSeedSpecs(template)
        : [];
  const days = daysFromSpecs([...specs]);
  return {
    existing,
    name:
      mode === 'edit'
        ? (existing?.name ?? '')
        : mode === 'clone'
          ? `${catalogProgramFor(template ?? '')?.name ?? ''} (copy)`.trim()
          : '',
    description: mode === 'edit' ? (existing?.description ?? '') : '',
    lengthText: existing?.lengthWeeks != null ? String(existing.lengthWeeks) : '',
    // A new program starts with one empty day, so there is somewhere to add the first lift.
    days: days.length > 0 ? days : [{ id: uid(), instances: [] }],
    warmUpBasis: specs[0]?.warmUpBasis ?? 'top_set',
  };
}

/** The fields a save sends, as one string, to tell whether the form differs from what was loaded or saved. */
const formKey = (f: Pick<Seed, 'name' | 'description' | 'lengthText' | 'days'>): string =>
  JSON.stringify([f.name, f.description, f.lengthText, f.days]);

type Load = { status: 'loading' } | { status: 'error' } | { status: 'loaded' };

/** The proposed-additions update a save left unsent, and what the save does once it's settled. */
type ListFailure = {
  programId: string;
  plan: ListPlan;
  finish: () => void;
};

/**
 * The custom program editor on the phone (#3251), as the web's Programs → My Programs editor, with
 * the same day model, checks and words (`@lifting-logbook/view-models/programEditor`). One week is
 * shown at a time, chosen at the top, since a phone can't fit the web's table of three weeks.
 *
 * A row's warm-ups, group and its timing, activation movement, last-set plan and starting
 * modifications aren't edited here yet: they are carried through a save unchanged, and a note
 * says where to change them.
 *
 * Its Proposed additions section brings an entry into a day (Promote), and a lift's Move to
 * proposed additions takes it out of every week (#3327). Both change the program, so they are
 * staged and the list changes after the save, with the web's rules
 * (`planListChanges`/`runListPlan`). Adding, editing and removing entries is the Proposed
 * additions screen's.
 *
 * My Programs opens it as one screen (`dangerouslySingular`), so a second tap reuses this screen
 * with new params; the key starts the editor afresh for each program, as its state assumes.
 */
export default function ProgramEditorScreen() {
  const params = useLocalSearchParams<Params>();
  return <ProgramEditor key={`${params.mode ?? ''}:${params.id ?? ''}:${params.template ?? ''}`} />;
}

function ProgramEditor() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const settings = useUserSettings();
  const openWeb = useOpenWeb();
  const params = useLocalSearchParams<Params>();
  const mode: Mode = params.mode === 'edit' || params.mode === 'clone' ? params.mode : 'new';
  const template = mode === 'clone' ? params.template : undefined;

  // A new program or a copy starts from its seed on the first render; a saved one once it's read.
  const [seed] = useState(() => (mode === 'edit' ? null : seedOf(mode, null, template)));
  const [load, setLoad] = useState<Load>(mode === 'edit' ? { status: 'loading' } : { status: 'loaded' });
  const [attempt, setAttempt] = useState(0);
  const [existing, setExisting] = useState<CustomProgramResponse | null>(null);
  const [name, setName] = useState(seed?.name ?? '');
  const [description, setDescription] = useState(seed?.description ?? '');
  const [lengthText, setLengthText] = useState(seed?.lengthText ?? '');
  const [days, setDays] = useState<WorkoutDayModel[]>(seed?.days ?? []);
  const [warmUpBasis, setWarmUpBasis] = useState<WarmUpBasis>(seed?.warmUpBasis ?? 'top_set');
  const [week, setWeek] = useState<EditableWeek>(1);
  // The day a lift is being picked for, if any: the picker shows in place of the days.
  const [picking, setPicking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A save refused for a lone group: groups are changed on the web, so the message links there.
  const [groupError, setGroupError] = useState(false);
  const [listFailure, setListFailure] = useState<ListFailure | null>(null);
  // The boxes whose entry can't be saved yet, by lift, week and field: Save waits for them.
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [customLifts, setCustomLifts] = useState<readonly CustomLiftResponse[]>([]);
  // Undefined while they load, null when they couldn't be read.
  const [complexes, setComplexes] = useState<readonly BarbellComplexResponse[] | null | undefined>(undefined);
  // The lifter's proposed additions: undefined while they load, null when they couldn't be read.
  const [proposed, setProposed] = useState<ProposedAdditionResponse[] | null | undefined>(undefined);
  // The lifter's custom programs by id, for an entry's place: undefined while they load, null when
  // they couldn't be read.
  const [programNames, setProgramNames] = useState<ReadonlyMap<string, string> | null | undefined>(undefined);
  // A promoted entry's id, and the row it added; and the rows moved out. Both wait for a save.
  const [promotes, setPromotes] = useState<ReadonlyMap<string, StagedPromote>>(new Map());
  const [moves, setMoves] = useState<readonly StagedMove[]>([]);
  // The entry whose day is being picked, if any.
  const [promoting, setPromoting] = useState<ProposedAdditionResponse | null>(null);
  // The last promote, move or undo, read out by a screen reader.
  const [said, setSaid] = useState('');
  const [proposedAttempt, setProposedAttempt] = useState(0);
  // Counts the list updates saves have made: a read started before one would put back the list as
  // it was, so it's dropped and read again (#3347).
  const listUpdates = useRef(0);
  // The promotes as of the last tap, ahead of the next render: a second tap on the same entry before
  // then mustn't add a second row.
  const promotesNow = useRef<ReadonlyMap<string, StagedPromote>>(new Map());
  promotesNow.current = promotes;
  // A save in flight: a second tap before the next render mustn't send another create.
  const saving = useRef(false);
  // Leaving the screen mid-save lets the writes finish, but nothing then sets state or navigates.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Leaving with unsaved changes asks first, whether by Back, a swipe, the header's arrow or
  // Cancel; so does leaving a save whose day fixes weren't sent. The form is compared with what it
  // last loaded or saved; until a saved program is read there is nothing to lose.
  const savedForm = useRef<string | null>(seed ? formKey(seed) : null);
  const liveForm = useRef('');
  liveForm.current = formKey({ name, description, lengthText, days });
  const unsentFixes = useRef(false);
  unsentFixes.current = listFailure !== null;
  const navigation = useNavigation();
  const changed = () => savedForm.current !== null && savedForm.current !== liveForm.current;
  // Kept on while anything could be lost, so iOS holds its swipe and back button for the question.
  usePreventRemove(changed() || unsentFixes.current, ({ data }) => {
    // A save that just ended leaves before this screen renders again: nothing is lost then.
    if (!changed() && !unsentFixes.current) {
      navigation.dispatch(data.action);
      return;
    }
    const [title, message] = unsentFixes.current
      ? ['Leave without updating the list?', 'The program is saved, but your proposed additions weren’t updated with it. Leaving now leaves them as they are.']
      : ['Leave without saving?', 'Your changes to this program aren’t saved yet.'];
    Alert.alert(title, message, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });

  // The program to edit.
  useEffect(() => {
    if (mode !== 'edit') return;
    let current = true;
    setLoad({ status: 'loading' });
    client.fetchCustomProgram(params.id ?? '').then(
      (program) => {
        if (!current) return;
        const loaded = seedOf('edit', program, undefined);
        setExisting(loaded.existing);
        setName(loaded.name);
        setDescription(loaded.description);
        setLengthText(loaded.lengthText);
        setDays(loaded.days);
        setWarmUpBasis(loaded.warmUpBasis);
        savedForm.current = formKey(loaded);
        setLoad({ status: 'loaded' });
      },
      () => {
        if (current) setLoad({ status: 'error' });
      },
    );
    return () => {
      current = false;
    };
    // `client` is stable; a new id or attempt reads again.
  }, [mode, params.id, attempt]);

  // Names for the rows: a custom lift's id shows its name, a complex its name. A failed read only
  // leaves the stored names showing.
  useEffect(() => {
    let current = true;
    client.fetchCustomLifts({ includeArchived: true }).then(
      (lifts) => current && setCustomLifts(lifts),
      () => {},
    );
    client.fetchBarbellComplexes().then(
      (found) => current && setComplexes(found),
      () => current && setComplexes(null),
    );
    return () => {
      current = false;
    };
  }, [client]);

  // The proposed additions, and the programs they name. Read once the editor opens, and again on Try again.
  useEffect(() => {
    let current = true;
    const startedAt = listUpdates.current;
    // A save's list update landed while this read was out: read again rather than undo it.
    const outdated = () => listUpdates.current !== startedAt && (setProposedAttempt((n) => n + 1), true);
    setProposed(undefined);
    client.fetchProposedAdditions().then(
      (entries) => current && !outdated() && setProposed(entries),
      () => current && !outdated() && setProposed(null),
    );
    client.fetchCustomPrograms().then(
      (found) => current && setProgramNames(new Map(found.map((p) => [p.id, p.name]))),
      () => current && setProgramNames(null),
    );
    return () => {
      current = false;
    };
  }, [client, proposedAttempt]);

  const liftLabel = (lift: string): string => {
    const complexId = complexIdOf(lift);
    if (complexId !== undefined) {
      if (complexes === undefined) return 'Complex (loading…)';
      if (complexes === null) return 'Complex (couldn’t load)';
      return complexes.find((c) => c.id === complexId)?.name ?? 'Deleted complex';
    }
    const { builtIn, custom } = lookupLift(lift, customLifts);
    return custom?.name ?? builtIn?.name ?? lift;
  };

  // What Add lift offers, by name: the catalog, the lifter's own lifts (stored by id) and their
  // complexes, as the web offers the catalog and complexes. The first lift of a name wins.
  const pickable = useMemo(() => {
    const byLabel = new Map<string, string>();
    const choices = [
      ...proposedLiftChoices(CATALOG_NAMES, customLifts),
      ...(complexes ?? []).map((c) => ({ value: complexLift(c.id), label: c.name })),
    ];
    for (const { value, label } of choices) if (!byLabel.has(label)) byLabel.set(label, value);
    return byLabel;
  }, [customLifts, complexes]);
  const pickNames = useMemo(() => [...pickable.keys()], [pickable]);

  const increment = settings.settings?.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;
  const title = mode === 'edit' ? 'Edit program' : mode === 'clone' ? 'Copy program' : 'New program';

  function editDay(dayId: string, change: (day: WorkoutDayModel) => WorkoutDayModel) {
    setDays((prev) => prev.map((d) => (d.id === dayId ? change(d) : d)));
  }

  function setWeekField<K extends keyof WeekParams>(dayId: string, instId: string, field: K, value: WeekParams[K]) {
    editDay(dayId, (d) => ({
      ...d,
      instances: d.instances.map((inst) => {
        if (inst.id !== instId) return inst;
        const params: WeekParams = { ...inst.weeks[week], [field]: value };
        // Stored and loaded, holds max is set only when on and load % only when given; written the
        // same way here, a value turned off again leaves the form as it was.
        if (params.holdsMax === false) delete params.holdsMax;
        if (params.loadPct === null) delete params.loadPct;
        return { ...inst, weeks: { ...inst.weeks, [week]: params } };
      }),
    }));
  }

  const validity = (key: string) => (bad: boolean) =>
    setInvalid((prev) => {
      if (prev.has(key) === bad) return prev;
      const next = new Set(prev);
      if (bad) next.add(key);
      else next.delete(key);
      return next;
    });

  /** Sets state only while the screen is open. */
  const alive = () => mounted.current;

  /** Ends a save that got as far as storing the program: the lists reload, and the buttons free up. */
  function settled(message?: string) {
    saving.current = false;
    programsChanged();
    if (!alive()) return;
    setBusy(false);
    if (message !== undefined) setError(message);
  }

  /**
   * After a save: update the proposed additions as the web does (promoted entries leave, moved
   * lifts join, entries follow a day the save moved), then `finish`, or offer a retry.
   */
  async function afterSave(failure: ListFailure) {
    // The phone has no client error sink, so failed calls are only shown to the lifter.
    // Counted as the writes start and again as they land, so a read overlapping them either way is
    // read again.
    listUpdates.current += 1;
    const outcome = await runListPlan(client, failure.programId, failure.plan, () => {});
    listUpdates.current += 1;
    if (alive()) setProposed((prev) => outcome.update(prev));
    if (outcome.left === null) {
      if (alive()) setListFailure(null);
      failure.finish();
      return;
    }
    if (alive()) setListFailure({ ...failure, plan: outcome.left.plan });
    settled(`The program is saved. ${outcome.left.message}`);
  }

  // ---- Proposed additions (#3327): promote an entry into a day, move a lift out ------------------
  const openProgramId = existing?.id ?? null;
  const rowIds = new Set(days.flatMap((d) => d.instances.map((i) => i.id)));
  // A promote whose row was removed since leaves its entry as it was.
  const livePromotes = new Map([...promotes].filter(([, p]) => rowIds.has(p.instId)));
  // The list holds at most MAX_ENTRIES, counting the moves waiting for a save, as on web.
  const listFull = Array.isArray(proposed) && proposed.length + moves.length >= PROPOSED_ADDITION_LIMITS.MAX_ENTRIES;
  // An entry names a day by the offset it was saved at, plus one; each loaded day keeps that offset.
  const dayIndexOfEntry = (day: number) => days.findIndex((d) => d.offset === day - 1);
  // A day with no lifts isn't saved, so saving removes it; the list says so before the lifter saves.
  const dayLabelAt = (idx: number, warn = false): string => {
    if (idx < 0) return 'a removed day';
    const emptied = warn && days[idx]?.instances.length === 0;
    return `Day ${idx + 1}${emptied ? ' (no lifts left, so saving removes this day)' : ''}`;
  };
  const dayLabelById = (dayId: string, warn = false) => dayLabelAt(days.findIndex((d) => d.id === dayId), warn);
  const placeOf = (entry: ProposedAdditionResponse): string => {
    if (entry.programId === null) return 'No program';
    if (entry.programId === openProgramId) {
      return entry.day === null ? 'This program' : `This program, ${dayLabelAt(dayIndexOfEntry(entry.day), true)}`;
    }
    // Until the names are read, an unknown id isn't yet a deleted program.
    const name = !programNames ? 'Another program' : (programNames.get(entry.programId) ?? 'A deleted program');
    return entry.day === null ? name : `${name}, Day ${entry.day}`;
  };

  function promote(entry: ProposedAdditionResponse, dayId: string) {
    const day = days.find((d) => d.id === dayId);
    setPromoting(null);
    if (!day || day.instances.length >= MAX_INSTANCES_PER_DAY || promotesNow.current.has(entry.id)) return;
    const instId = uid();
    promotesNow.current = new Map(promotesNow.current).set(entry.id, { dayId, instId });
    editDay(dayId, (d) => ({
      ...d,
      instances: [...d.instances, { id: instId, lift: entry.lift, weeks: defaultWeeks(increment), modifications: [] }],
    }));
    setPromotes((prev) => new Map(prev).set(entry.id, { dayId, instId }));
    setSaid(`${entry.liftName} added to ${dayLabelById(dayId)}. It leaves the list when you save the program.`);
  }

  function undoPromote(entryId: string) {
    const staged = promotes.get(entryId);
    if (staged) editDay(staged.dayId, (d) => ({ ...d, instances: d.instances.filter((i) => i.id !== staged.instId) }));
    setPromotes((prev) => {
      const next = new Map(prev);
      next.delete(entryId);
      return next;
    });
    const entry = proposed?.find((e) => e.id === entryId);
    if (entry) setSaid(`Undone: ${entry.liftName} stays on the list and out of the program.`);
  }

  // Out of every week now, onto the list after the save. A row a promote added goes back to being
  // the entry it came from.
  function moveToProposed(dayId: string, instId: string) {
    const fromPromote = [...livePromotes].find(([, p]) => p.instId === instId);
    if (fromPromote) {
      undoPromote(fromPromote[0]);
      return;
    }
    const day = days.find((d) => d.id === dayId);
    const index = day?.instances.findIndex((i) => i.id === instId) ?? -1;
    const inst = day?.instances[index];
    if (!inst || listFull) return;
    // A second tap before the next render finds the row still in `days`: it stages nothing more.
    setMoves((prev) => (prev.some((m) => m.inst.id === inst.id) ? prev : [...prev, { dayId, index, inst }]));
    editDay(dayId, (d) => ({ ...d, instances: d.instances.filter((i) => i.id !== instId) }));
    setSaid(`${liftLabel(inst.lift)} is out of every week and moves to proposed additions when you save the program.`);
  }

  function undoMove(move: StagedMove) {
    // A move whose day was removed since has nowhere to go back to, so it stays.
    if (!days.some((d) => d.id === move.dayId)) return;
    editDay(move.dayId, (d) => {
      const instances = [...d.instances];
      instances.splice(Math.min(move.index, instances.length), 0, move.inst);
      return { ...d, instances };
    });
    setMoves((prev) => prev.filter((m) => m !== move));
    setSaid(`Undone: ${liftLabel(move.inst.lift)} is back in ${dayLabelById(move.dayId)}.`);
  }

  function retryListChanges() {
    if (listFailure === null || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    void afterSave(listFailure);
  }

  async function switchTo(saved: CustomProgramResponse) {
    try {
      await client.switchProgram(saved.id);
    } catch (e) {
      settled(`${saved.name} is saved. ${switchProgramError(e)}`);
      return;
    }
    settled();
    if (alive()) router.navigate('/workout');
  }

  function leave() {
    settled();
    if (alive()) router.back();
  }

  async function save(andSwitch: boolean) {
    if (saving.current) return;
    if (invalid.size > 0) {
      setError('A number is out of range. Fix the boxes marked in red, then save.');
      setGroupError(false);
      return;
    }
    const result = editorSave({ name, lengthText, days, warmUpBasis, liftLabel });
    if ('error' in result) {
      setError(result.error);
      setGroupError(result.error === loneGroupError(days));
      return;
    }
    saving.current = true;
    setError(null);
    setGroupError(false);
    setListFailure(null);
    setBusy(true);
    // Each day's offset as this save stores it. Once stored, the days take these offsets, so a
    // second save compares like with like, and the form as sent is the one leaving needn't ask about.
    const sentOffsets = new Map(dayOffsets(days).map((offset, i) => [days[i]?.id, offset ?? undefined]));
    const withSavedOffsets = (ds: readonly WorkoutDayModel[]): WorkoutDayModel[] =>
      ds.map((d) => {
        if (!sentOffsets.has(d.id)) return d;
        const { offset: _, ...rest } = d;
        const offset = sentOffsets.get(d.id);
        return offset === undefined ? rest : { ...rest, offset };
      });
    const sentForm = formKey({ name, description, lengthText, days: withSavedOffsets(days) });
    const description_ = description.trim();
    let saved: CustomProgramResponse;
    try {
      saved = existing
        ? await client.updateCustomProgram(existing.id, {
            name: name.trim(),
            ...(description_ !== '' && { description: description_ }),
            // Null clears a stored length.
            lengthWeeks: result.length,
            specs: result.specs,
          })
        : await client.createCustomProgram({
            name: name.trim(),
            ...(description_ !== '' && { description: description_ }),
            ...(template !== undefined && { baseTemplate: template }),
            ...(result.length !== null && { lengthWeeks: result.length }),
            specs: result.specs,
          });
    } catch (e) {
      saving.current = false;
      if (alive()) {
        setError(writeFailureMessage(e, 'Couldn’t save the program. Check your connection and try again.'));
        setBusy(false);
      }
      return;
    }
    // A change in the workout count moves the current macrocycle's end, so its days are re-dated,
    // as on web (#1552); Save and switch starts a new macrocycle instead, so it doesn't, as on web.
    // The save stands if the re-date fails.
    if (!andSwitch && existing && workoutCount(saved) !== workoutCount(existing)) {
      try {
        await client.redateCurrentMacrocycle(saved.id, localToday());
      } catch {
        // The save stands; the dates are put right by the next schedule save.
      }
    }
    // What the save does to the proposed additions, worked out before `existing` becomes the saved
    // program. The staged promotes and moves are now part of it, so they leave the staging.
    const plan = planListChanges({
      loadedSpecs: existing?.specs ?? [],
      days,
      promotes,
      moves,
      entries: Array.isArray(proposed) ? proposed : null,
    });
    // From here on the program exists, so a second save updates it rather than making another.
    savedForm.current = sentForm;
    if (alive()) {
      setExisting(saved);
      setDays(withSavedOffsets);
      setPromotes(new Map());
      setMoves([]);
    }
    const finish = andSwitch ? () => void switchTo(saved) : leave;
    await afterSave({ programId: saved.id, plan, finish });
  }

  if (load.status === 'loading') {
    return (
      <Screen testID="program-editor" align="start">
        <Stack.Screen options={{ title }} />
        <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading the program" />
      </Screen>
    );
  }
  if (load.status === 'error') {
    return (
      <Screen testID="program-editor" align="start">
        <Stack.Screen options={{ title }} />
        <ErrorRetry
          message="Couldn’t load the program. Check your connection and try again."
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </Screen>
    );
  }

  const pickingDay = days.findIndex((d) => d.id === picking);
  const copyWeeks = template !== undefined ? templateWeeks(template) : 0;

  return (
    <Screen testID="program-editor" align="start">
      <Stack.Screen options={{ title }} />
      {/* The picker opens over the days, at its own top, and closing it leaves the days where they were. */}
      <Modal
        testID="lift-picker-modal"
        visible={picking !== null && pickingDay >= 0}
        animationType="slide"
        onRequestClose={() => setPicking(null)}
      >
        <SafeAreaView style={styles.sheet}>
          <ScrollView
            testID="lift-picker-sheet"
            contentContainerStyle={[styles.page, styles.sheetContent]}
            keyboardShouldPersistTaps="handled"
          >
            <Text accessibilityRole="header" style={styles.heading}>
              Add a lift to Day {pickingDay + 1}
            </Text>
            <Button label="Cancel" variant="secondary" onPress={() => setPicking(null)} />
            <LiftPicker
              catalog={pickNames}
              onPick={(label) => {
                // Every name offered is a key of `pickable`; the fallback is only for the type.
                const lift = pickable.get(label) ?? label;
                if (picking !== null) {
                  editDay(picking, (d) =>
                    d.instances.length >= MAX_INSTANCES_PER_DAY
                      ? d
                      : { ...d, instances: [...d.instances, { id: uid(), lift, weeks: defaultWeeks(increment), modifications: [] }] },
                  );
                }
                setPicking(null);
                // The pick only changes the form, so it can't fail; the picker takes a promise.
                return Promise.resolve();
              }}
              failureMessage={() => ''}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
      {/* Promote asks which day, one button per day, as the web's day select beside the entry. */}
      <Modal testID="promote-day-modal" visible={promoting !== null} animationType="slide" onRequestClose={() => setPromoting(null)}>
        <SafeAreaView style={styles.sheet}>
          <ScrollView testID="promote-sheet" contentContainerStyle={[styles.page, styles.sheetContent]}>
            <Text accessibilityRole="header" style={styles.heading}>
              Add {promoting?.liftName} to which day?
            </Text>
            <Text style={styles.muted}>
              It’s added to every week with the usual sets and reps, and leaves your proposed additions when you save the
              program.
            </Text>
            {days.map((d, idx) => {
              const own = promoting !== null && promoting.programId === openProgramId && promoting.day !== null
                && dayIndexOfEntry(promoting.day) === idx;
              const full = d.instances.length >= MAX_INSTANCES_PER_DAY;
              return (
                <Button
                  key={d.id}
                  label={`Day ${idx + 1}${own ? ' (its day)' : ''}${full ? ' (full)' : ''}`}
                  variant={own ? 'primary' : 'secondary'}
                  disabled={full}
                  onPress={() => promoting !== null && promote(promoting, d.id)}
                />
              );
            })}
            <Button label="Cancel" variant="secondary" onPress={() => setPromoting(null)} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <View style={styles.page}>
        {mode === 'clone' && copyWeeks > CUSTOM_PROGRAM_WEEKS ? (
          <Text style={styles.text}>
            This program plans {copyWeeks} weeks, but a copy holds {CUSTOM_PROGRAM_WEEKS}. The copy starts with weeks 1 to{' '}
            {CUSTOM_PROGRAM_WEEKS}, and the later weeks, such as a deload, are left out.
          </Text>
        ) : null}
        <TextField label="Program name" value={name} onChangeText={setName} placeholder="e.g. My Custom 5/3/1" />
        <TextField
          label="Description (optional)"
          value={description}
          onChangeText={setDescription}
          multiline
          placeholder="Describe your program…"
        />
        <TextField
          label="Macrocycle length in weeks (optional)"
          value={lengthText}
          onChangeText={setLengthText}
          keyboardType="number-pad"
        />
        <Text style={styles.muted}>
          The {WEEKS.length} weeks below repeat until the macrocycle ends. Leave blank to run them once. From{' '}
          {CUSTOM_PROGRAM_LENGTH_MIN} to {CUSTOM_PROGRAM_LENGTH_MAX} weeks.
        </Text>
        <View style={styles.note}>
          <Text style={styles.text}>
            Here you set each lift’s sets, reps and load. Warm-ups, supersets and circuits, activation movements,
            last-set plans and starting modifications are kept as they are: change them in the web editor.
          </Text>
          <Button label="Open the web editor" variant="secondary" opensBrowser onPress={() => openWeb('/programs')} />
        </View>

        <Text accessibilityRole="header" style={styles.heading}>
          Workout days
        </Text>
        <Text style={styles.muted}>
          Group lifts into workout days. Add a lift to more than one day to train it more than once a week.
        </Text>
        <SegmentedControl
          label="Week shown"
          options={WEEK_OPTIONS}
          value={String(week) as `${EditableWeek}`}
          onChange={(v) => setWeek(Number(v) as EditableWeek)}
        />

        {days.map((day, dayIdx) => {
          const n = dayIdx + 1;
          return (
            <Card key={day.id} testID={`day-${n}`}>
              <View style={styles.cardHeader}>
                <Text accessibilityRole="header" style={styles.dayName}>
                  Day {n}
                </Text>
                <Button
                  label="Remove day"
                  accessibilityLabel={`Remove Day ${n}`}
                  variant="secondary"
                  onPress={() => setDays((prev) => prev.filter((d) => d.id !== day.id))}
                />
              </View>
              {day.instances.length === 0 ? <Text style={styles.muted}>No lifts yet.</Text> : null}
              {day.instances.map((inst, i) => {
                const p = inst.weeks[week];
                const label = liftLabel(inst.lift);
                const backOff = backOffProblem(p);
                // Every lift has the same boxes, so a screen reader hears which lift, day and week each is for.
                const of = (field: string) => `${field}, ${label}, Day ${n}, ${WEEK_LABELS[week]}`;
                const check = (field: string) => validity(`${inst.id} ${week} ${field}`);
                return (
                  <View key={inst.id} testID={`day-${n}-lift-${i + 1}`} style={styles.lift}>
                    <View style={styles.cardHeader}>
                      <Text accessibilityRole="header" style={styles.liftName}>
                        {i + 1}. {label}
                      </Text>
                      <Button
                        label="Remove"
                        accessibilityLabel={`Remove ${label} from Day ${n}`}
                        variant="secondary"
                        onPress={() =>
                          editDay(day.id, (d) => ({ ...d, instances: d.instances.filter((x) => x.id !== inst.id) }))
                        }
                      />
                    </View>
                    <Text style={styles.muted}>{WEEK_LABELS[week]}</Text>
                    {/* Keyed by the week, so each box shows the week now chosen. */}
                    <View key={week} style={styles.fields}>
                      <NumberBox
                        label="Sets"
                        name={of('Sets')}
                        value={p.sets}
                        parse={wholeInRange}
                        range={SETS_REPS_RANGE}
                        onValidity={check('sets')}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'sets', v)}
                      />
                      <NumberBox
                        label="Reps"
                        name={of('Reps')}
                        value={p.reps}
                        parse={wholeInRange}
                        range={SETS_REPS_RANGE}
                        onValidity={check('reps')}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'reps', v)}
                      />
                      <NumberBox
                        label="Increment"
                        name={of('Increment')}
                        value={p.increment}
                        decimal
                        parse={(n) => (n >= 0 ? n : null)}
                        range="Zero or more."
                        onValidity={check('increment')}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'increment', v)}
                      />
                      <PercentBox
                        label="Load %"
                        name={of('Load %')}
                        placeholder="100"
                        value={p.loadPct ?? null}
                        parse={(n) => (n / 100 >= LOAD_PCT_MIN && n / 100 <= LOAD_PCT_MAX ? n / 100 : null)}
                        range={`From ${LOAD_PCT_MIN * 100} to ${LOAD_PCT_MAX * 100}.`}
                        onValidity={check('loadPct')}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'loadPct', v)}
                      />
                      <PercentBox
                        label="Back-off %"
                        name={of('Back-off %')}
                        value={p.wtDecrementPct}
                        required
                        error={backOff}
                        parse={(n) => (n >= 0 && n <= 100 ? n / 100 : null)}
                        range="From 0 to 100."
                        onValidity={check('wtDecrementPct')}
                        onCommit={(v) => v !== null && setWeekField(day.id, inst.id, 'wtDecrementPct', v)}
                      />
                    </View>
                    <Toggle
                      label="AMRAP: as many reps as possible on the last set"
                      name={of('AMRAP: as many reps as possible on the last set')}
                      value={p.amrap}
                      onChange={(v) => setWeekField(day.id, inst.id, 'amrap', v)}
                    />
                    <Toggle
                      label="Holds max: this week’s sets don’t change the training max"
                      name={of('Holds max: this week’s sets don’t change the training max')}
                      value={p.holdsMax === true}
                      onChange={(v) => setWeekField(day.id, inst.id, 'holdsMax', v)}
                    />
                    <Button
                      label="Move to proposed additions"
                      accessibilityLabel={`Move ${label} from Day ${n} to proposed additions`}
                      variant="secondary"
                      // A promoted row goes back to its entry, which a full list still takes. Until
                      // the list is read, whether it's full isn't known.
                      disabled={
                        busy ||
                        listFailure !== null ||
                        proposed === undefined ||
                        (listFull && ![...livePromotes.values()].some((p) => p.instId === inst.id))
                      }
                      onPress={() => moveToProposed(day.id, inst.id)}
                    />
                  </View>
                );
              })}
              {/* Said where the lift was, as well as in the list below, which can be screens away (#3327). */}
              {moves
                .filter((m) => m.dayId === day.id)
                .map((m) => {
                  const name = liftLabel(m.inst.lift);
                  return (
                    <View key={m.inst.id} style={styles.entry} testID={`moved-out-${m.inst.id}`}>
                      <Text style={styles.text}>
                        <Text style={styles.entryName}>{name}</Text> is out of this day and moves to proposed additions
                        when you save the program.
                      </Text>
                      <Button
                        label="Undo"
                        accessibilityLabel={`Undo moving ${name} out of Day ${n}`}
                        variant="secondary"
                        disabled={busy || listFailure !== null}
                        onPress={() => undoMove(m)}
                      />
                    </View>
                  );
                })}
              <Button
                label="Add lift"
                accessibilityLabel={`Add a lift to Day ${n}`}
                disabled={day.instances.length >= MAX_INSTANCES_PER_DAY}
                onPress={() => setPicking(day.id)}
              />
            </Card>
          );
        })}
        <Button
          label="Add day"
          variant="secondary"
          disabled={days.length >= MAX_DAYS}
          onPress={() => setDays((prev) => (prev.length >= MAX_DAYS ? prev : [...prev, { id: uid(), instances: [] }]))}
        />

        <Text accessibilityRole="header" style={styles.heading}>
          Proposed additions
        </Text>
        <Text style={styles.muted}>
          Lifts you might add to a program later. Promote brings one into a day; Move to proposed additions on a lift
          takes it out of every week. Both take effect when you save the program. Add, change or remove entries in More
          → Proposed additions.
        </Text>
        <Text accessibilityLiveRegion="polite" style={styles.said}>
          {said}
        </Text>
        {moves.map((m) => {
          const name = liftLabel(m.inst.lift);
          return (
            <View key={m.inst.id} style={styles.entry} testID={`moving-${m.inst.id}`}>
              <Text style={styles.text}>
                <Text style={styles.entryName}>{name}</Text>, {dayLabelById(m.dayId, true)}: moves to proposed additions
                when you save the program.
              </Text>
              {/* A day removed since has nowhere to put the row back. */}
              {days.some((d) => d.id === m.dayId) ? (
                <Button
                  label="Undo"
                  accessibilityLabel={`Undo moving ${name} to proposed additions`}
                  variant="secondary"
                  disabled={busy || listFailure !== null}
                  onPress={() => undoMove(m)}
                />
              ) : null}
            </View>
          );
        })}
        {listFull ? (
          <Text style={styles.text}>
            Your list holds {PROPOSED_ADDITION_LIMITS.MAX_ENTRIES} proposed additions, the most it can, so Move to proposed
            additions is off until you remove one.
          </Text>
        ) : null}
        {proposed === undefined ? (
          <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your proposed additions" />
        ) : proposed === null ? (
          <View style={styles.note}>
            <Text accessibilityRole="alert" style={styles.error}>
              Couldn’t load your proposed additions. Check your connection and try again.
            </Text>
            {/* A read during a save would race the save's own list update, as on web. */}
            <Button label="Try again" variant="secondary" disabled={busy} onPress={() => setProposedAttempt((n) => n + 1)} />
          </View>
        ) : proposed.length === 0 ? (
          // A move waiting for the save is listed above, so "None yet." would read as if it failed.
          moves.length === 0 ? <Text style={styles.muted}>None yet.</Text> : null
        ) : (
          orderProposedAdditions(proposed, openProgramId).map((entry) => {
            const promoted = livePromotes.get(entry.id);
            return (
              <View key={entry.id} style={styles.entry} testID={`proposed-${entry.id}`}>
                <Text style={styles.entryName}>{entry.liftName}</Text>
                <Text style={styles.muted}>{placeOf(entry)}</Text>
                {entry.note ? <Text style={styles.muted}>{entry.note}</Text> : null}
                {promoted ? (
                  <>
                    <Text style={styles.text}>
                      Added to {dayLabelById(promoted.dayId)}; leaves this list when you save the program.
                    </Text>
                    <Button
                      label="Undo"
                      accessibilityLabel={`Undo promoting ${entry.liftName}`}
                      variant="secondary"
                      disabled={busy || listFailure !== null}
                      onPress={() => undoPromote(entry.id)}
                    />
                  </>
                ) : (
                  <Button
                    label="Promote"
                    accessibilityLabel={`Promote ${entry.liftName} into a day`}
                    variant="secondary"
                    disabled={
                      busy || listFailure !== null || days.every((d) => d.instances.length >= MAX_INSTANCES_PER_DAY)
                    }
                    onPress={() => setPromoting(entry)}
                  />
                )}
              </View>
            );
          })
        )}

        {error !== null ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
            {groupError ? ' Groups are changed in the web editor.' : ''}
          </Text>
        ) : null}
        {groupError ? (
          <Button label="Open the web editor" variant="secondary" opensBrowser onPress={() => openWeb('/programs')} />
        ) : null}
        {listFailure !== null ? (
          // The save stands; the lifter tries the list again or goes on without it, as on web (#2854).
          <View style={styles.note}>
            <Text style={styles.text}>
              Going on without trying again leaves your proposed additions as they are: a lift you moved out of the
              program isn’t kept there, a promoted one stays on the list, and one naming a day this save moved or
              removed keeps the old day. Changes made in the editor now aren’t saved.
            </Text>
            <Button label={busy ? 'Trying…' : 'Try again'} disabled={busy} onPress={retryListChanges} />
            <Button
              label="Go on without"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                if (saving.current) return;
                const { finish } = listFailure;
                // Held until the switch or the leave it finishes with settles, as Try again is.
                saving.current = true;
                setBusy(true);
                setListFailure(null);
                finish();
              }}
            />
          </View>
        ) : (
          <>
            <Button label={busy ? 'Saving…' : 'Save program'} disabled={busy} onPress={() => void save(false)} />
            <Button
              label="Save and switch to it"
              variant="secondary"
              disabled={busy}
              onPress={() => void save(true)}
            />
            <Button label="Cancel" variant="secondary" disabled={busy} onPress={() => router.back()} />
          </>
        )}
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/** Layout the field components share; colors come from the theme. */
const fieldStyles = StyleSheet.create({
  box: { minWidth: 96, flexGrow: 1 },
  toggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 },
  toggleLabel: { flex: 1, fontSize: 16 },
});

/**
 * Reports a box's entry that can't be saved, and withdraws it when the box goes, so a week switch
 * or a removed lift doesn't leave Save refused.
 */
function useValidity(onValidity: (bad: boolean) => void): (bad: boolean) => void {
  const report = useRef(onValidity);
  report.current = onValidity;
  useEffect(() => () => report.current(false), []);
  return (bad: boolean) => report.current(bad);
}

/**
 * A number box that keeps the text as typed and commits only a number `parse` accepts. An entry it
 * refuses, or a blank, shows `range` under the box and is reported through `onValidity`, so Save
 * waits for it rather than storing a number the box doesn't show; leaving the box shows the stored
 * value again. `name` is what a screen reader calls it: the label with its lift, day and week.
 */
function NumberBox({
  label,
  name,
  value,
  parse,
  range,
  onCommit,
  onValidity,
  decimal = false,
}: {
  label: string;
  name: string;
  value: number;
  parse: (n: number) => number | null;
  range: string;
  onCommit: (value: number) => void;
  onValidity: (bad: boolean) => void;
  decimal?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  const [bad, setBad] = useState(false);
  const report = useValidity(onValidity);
  const mark = (b: boolean) => {
    setBad(b);
    report(b);
  };
  return (
    <View style={fieldStyles.box}>
      <TextField
        label={label}
        accessibilityLabel={name}
        value={draft}
        keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
        error={bad ? range : null}
        onChangeText={(raw) => {
          setDraft(raw);
          // A decimal pad types a comma in some locales; the app reads it as a point, as elsewhere.
          const n = Number(raw.trim().replace(',', '.'));
          const parsed = raw.trim() === '' || !Number.isFinite(n) ? null : parse(n);
          mark(parsed === null);
          if (parsed !== null) onCommit(parsed);
        }}
        onBlur={() => {
          setDraft(String(value));
          mark(false);
        }}
      />
    </View>
  );
}

/**
 * A share edited as a percent and stored as a fraction (load %, back-off %), as on web. Blank
 * commits null unless the share is `required`; an entry `parse` refuses, or a required blank,
 * shows `range` and is reported through `onValidity`, as in {@link NumberBox}.
 */
function PercentBox({
  label,
  name,
  value,
  parse,
  range,
  onCommit,
  onValidity,
  placeholder,
  required = false,
  error,
}: {
  label: string;
  name: string;
  value: number | null;
  parse: (n: number) => number | null;
  range: string;
  onCommit: (value: number | null) => void;
  onValidity: (bad: boolean) => void;
  placeholder?: string;
  required?: boolean;
  error?: string | null;
}) {
  const [draft, setDraft] = useState(percentOf(value));
  const [bad, setBad] = useState(false);
  const report = useValidity(onValidity);
  const mark = (b: boolean) => {
    setBad(b);
    report(b);
  };
  return (
    <View style={fieldStyles.box}>
      <TextField
        label={label}
        accessibilityLabel={name}
        value={draft}
        keyboardType="decimal-pad"
        {...(placeholder !== undefined && { placeholder })}
        error={bad ? range : (error ?? null)}
        onChangeText={(raw) => {
          setDraft(raw);
          if (raw.trim() === '') {
            mark(required);
            if (!required) onCommit(null);
            return;
          }
          const n = Number(raw.trim().replace(',', '.'));
          const parsed = Number.isFinite(n) ? parse(n) : null;
          mark(parsed === null);
          if (parsed !== null) onCommit(parsed);
        }}
        onBlur={() => {
          setDraft(percentOf(value));
          mark(false);
        }}
      />
    </View>
  );
}

/**
 * A labelled on/off switch. The whole row, at least 48 dp tall, is the control, since the switch
 * alone is smaller than that; its off track uses the field edge color, which keeps 3:1 in both themes.
 */
function Toggle({
  label,
  name,
  value,
  onChange,
}: {
  label: string;
  name: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={name}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={fieldStyles.toggle}
    >
      <Text style={[fieldStyles.toggleLabel, { color: theme.colorText }]}>{label}</Text>
      <Switch
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        trackColor={{ false: theme.colorBorderField, true: theme.colorAccent }}
        value={value}
        onValueChange={onChange}
      />
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    note: { gap: 8, padding: 12, borderRadius: 8, backgroundColor: theme.colorSurfaceAlt },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    dayName: { flex: 1, fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    lift: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderColor: theme.colorBorder },
    liftName: { flex: 1, fontSize: 16, fontWeight: '600', color: theme.colorTextHeading },
    fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    entry: { gap: 6, paddingTop: 12, borderTopWidth: 1, borderColor: theme.colorBorder },
    entryName: { fontSize: 16, fontWeight: '600', color: theme.colorTextHeading },
    // Shown as well as read out, so a sighted lifter sees what the last tap did.
    said: { fontSize: 14, color: theme.colorTextMuted },
    sheet: { flex: 1, backgroundColor: theme.colorBg },
    sheetContent: { padding: 16 },
  });
}
