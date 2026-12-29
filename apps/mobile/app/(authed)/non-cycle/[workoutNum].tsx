import {
  formatNonCycleReference,
  formatWeight,
  localToday,
} from "@lifting-logbook/core";
import type {
  CreateLiftRecordRequest,
  EquipmentItem,
  LiftRecordResponse,
  NonCycleWorkoutResponse,
  WeightUnit,
} from "@lifting-logbook/types";
import {
  DEFAULT_WEIGHT_UNIT,
  NON_CYCLE_PROGRAM,
} from "@lifting-logbook/types/values";
import {
  liftListing,
  parseSetEntry,
  readWeight,
  SET_ENTRY_RULES,
  toCustomLiftName,
  type CustomLiftName,
} from "@lifting-logbook/view-models/logger";
import {
  nextNonCycleSetNum,
  nonCycleDateError,
  nonCycleSetLine,
} from "@lifting-logbook/view-models/nonCycle";
import { writeFailureMessage } from "@lifting-logbook/view-models/writeFailure";
import {
  Stack,
  router,
  useLocalSearchParams,
  useNavigation,
} from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Modal,
  StyleSheet,
  Text,
  View,
  type ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useApiClient } from "../../../api";
import { Button } from "../../../components/Button";
import { LiftPicker } from "../../../components/LiftPicker";
import { LoadState } from "../../../components/LoadState";
import {
  NonCycleSetItem,
  type ItemSend,
  type SetDraft,
} from "../../../components/NonCycleSetItem";
import { Screen } from "../../../components/Screen";
import { TextField } from "../../../components/TextField";
import {
  forgetIdempotencyKey,
  idempotencyKeyFor,
} from "../../../lib/idempotencyKeys";
import { openWeb } from "../../../lib/openWeb";
import { useLatestRequest } from "../../../lib/useLatestRequest";
import { useTheme, type Theme } from "../../../theme";
import { DEFAULT_PROGRAM } from "../../../workout";

/** What the screen reads before it can show the form. */
type Loaded = {
  /** The active program, whose training max the reference line shows. */
  program: string;
  unit: WeightUnit;
  /** The lifts to choose from: the program's catalog and the lifter's custom lifts. */
  catalog: string[];
  owned: EquipmentItem[] | undefined;
  /** Names for custom lift ids an imported set is stored under (#1290), deleted ones too (#1293). */
  customLifts: CustomLiftName[];
  /** The workout, or null on a new one, which its first set starts. */
  workout: NonCycleWorkoutResponse | null;
};

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | ({ status: "loaded" } & Loaded);

const UNPARSED = "Enter a weight of 0 or more and whole reps above 0.";

const isStatus = (err: unknown, status: number) =>
  typeof err === "object" &&
  err !== null &&
  (err as { status?: unknown }).status === status;

/** A 4xx answer: the server read the request and refused it, so nothing was stored. */
const isRefusal = (err: unknown) => {
  const status =
    typeof err === "object" && err !== null
      ? (err as { status?: unknown }).status
      : undefined;
  return typeof status === "number" && status >= 400 && status < 500;
};

/** The workout's sets with `record` in place of the one with its id, or added after them. */
function withRecord(
  workout: NonCycleWorkoutResponse,
  record: LiftRecordResponse,
): NonCycleWorkoutResponse {
  const known = workout.records.some((r) => r.id === record.id);
  return {
    ...workout,
    records: known
      ? workout.records.map((r) => (r.id === record.id ? record : r))
      : [...workout.records, record],
  };
}

/**
 * A non-cycle workout on the phone (#3240): sets done outside any program, at the web's paths,
 * `/non-cycle/new` and `/non-cycle/N`. The first set saved starts the workout on the date chosen,
 * and the screen then shows it by its number, as the web moves its address. Each set is saved as
 * it's entered, numbered per lift, and can be edited or deleted; Delete workout removes them all.
 * Saving changes no training max. Finish workout's max question, Add to your macrocycle, + Group
 * and drop sets are on the web for now (#3239).
 *
 * One write runs at a time: Save set, a set's Save or Delete, and Delete workout all wait while
 * another is sending, so each write starts from the list the last one left and set numbers stay
 * unique.
 */
export default function NonCycleWorkoutScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  // This screen's own navigation: its setParams changes this route, not whichever is in front.
  const navigation = useNavigation<{
    setParams: (params: { workoutNum: string }) => void;
  }>();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ workoutNum: string }>();
  const opened = params.workoutNum === "new" ? null : Number(params.workoutNum);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const requests = useLatestRequest();
  const [date, setDate] = useState(() => localToday());
  const [lift, setLift] = useState("");
  const [weight, setWeight] = useState("");
  const [reps, setReps] = useState("");
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [reference, setReference] = useState("");
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const [sends, setSends] = useState<Record<string, ItemSend>>({});
  const [deleting, setDeleting] = useState(false);
  // True from a write's first tap to its answer, read synchronously so a second tap can't start
  // another before the screen re-renders; `busy` is the same, for drawing the buttons.
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  // True while a delete confirmation is open, so a second tap doesn't stack another.
  const confirming = useRef(false);
  // The workout this screen shows, as its address says it (`new` or a number). A first set or
  // deleting the last one changes it here; any other change of address (a link to another
  // workout) makes the screen read the workout it names.
  const shown = useRef(params.workoutNum);
  // The latest load, for a write's answer to decide from rather than the render that started it.
  const latest = useRef(load);
  latest.current = load;
  // Where the set list and each set sit in the page, to bring a set's edit form into view.
  const scroll = useRef<ScrollView>(null);
  const setsY = useRef(0);
  const rowY = useRef<Record<string, number>>({});

  const read = useCallback(() => {
    const id = requests.begin();
    const readFor = shown.current === "new" ? null : Number(shown.current);
    setLoad({ status: "loading" });
    (async (): Promise<Load> => {
      const settings = await client.fetchUserSettings();
      const program = settings.activeProgram ?? DEFAULT_PROGRAM;
      const [workout, catalog, owned, customLifts] = await Promise.all([
        readFor === null || !Number.isInteger(readFor) || readFor < 1
          ? null
          : client.fetchNonCycleWorkout(readFor),
        client.fetchLiftCatalog(program),
        client.fetchEquipment().then(
          (r) => r.equipment ?? undefined,
          () => undefined,
        ),
        // Only names sets stored under an id: without them those sets show the id, as on the web.
        client.fetchCustomLifts({ includeArchived: true }).then(
          (all) => all.map(toCustomLiftName),
          () => [],
        ),
      ]);
      if (readFor !== null && workout === null) return { status: "missing" };
      return {
        status: "loaded",
        program,
        unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
        catalog,
        owned,
        customLifts,
        workout,
      };
    })().then(
      (next) => {
        if (!requests.isLatest(id)) return;
        setLoad(next);
        if (next.status !== "loaded" || next.workout === null) return;
        setDate(next.workout.date);
        // The last set's lift, by name, to log the next set of it.
        const last = next.workout.records.at(-1);
        if (last)
          setLift(
            liftListing(
              next.workout.records.map((r) => r.lift),
              next.customLifts,
            )(last.lift),
          );
      },
      () => requests.isLatest(id) && setLoad({ status: "error" }),
    );
  }, [client, requests]);

  useEffect(() => {
    read();
    return requests.invalidate;
  }, [read, requests]);

  useEffect(() => {
    if (params.workoutNum === shown.current) return;
    shown.current = params.workoutNum;
    setDate(localToday());
    setLift("");
    setStatus("");
    setSaveError(null);
    setDeleteError(null);
    setDrafts({});
    setSends({});
    read();
  }, [params.workoutNum, read]);

  const program = load.status === "loaded" ? load.program : null;
  const unit = load.status === "loaded" ? load.unit : DEFAULT_WEIGHT_UNIT;
  // A failed read just leaves the reference line blank, as on the web.
  useEffect(() => {
    setReference("");
    if (program === null || lift === "") return;
    let cancelled = false;
    client.fetchNonCycleReference(program, lift).then(
      ({ reference: ref }) => {
        if (!cancelled && ref) setReference(formatNonCycleReference(ref, unit));
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [client, program, lift, unit]);

  const workout = load.status === "loaded" ? load.workout : null;
  const customLifts = load.status === "loaded" ? load.customLifts : null;
  const records = useMemo(() => workout?.records ?? [], [workout]);
  const listing = useMemo(
    () =>
      liftListing(
        records.map((r) => r.lift),
        customLifts ?? [],
      ),
    [records, customLifts],
  );

  if (load.status !== "loaded") {
    return (
      <Screen testID="non-cycle-screen">
        <Stack.Screen
          options={{
            title:
              opened === null
                ? "New non-cycle workout"
                : `Non-cycle workout ${params.workoutNum}`,
          }}
        />
        {load.status === "missing" ? (
          <View style={styles.section}>
            <Text style={styles.body}>
              There’s no non-cycle workout {params.workoutNum}. It may have been
              deleted.
            </Text>
            <Button
              label="Start a new one"
              onPress={() => router.replace("/non-cycle/new")}
            />
          </View>
        ) : (
          <LoadState
            status={load.status}
            loadingLabel="Loading the workout"
            errorMessage="Couldn’t load this workout. Check your connection and try again."
            onRetry={read}
          />
        )}
      </Screen>
    );
  }

  const title = workout
    ? `Non-cycle workout ${workout.workoutNum}`
    : "New non-cycle workout";
  const dateError = workout ? null : nonCycleDateError(date, localToday());
  const entry = parseSetEntry(weight, reps);
  const wholeReps = entry !== null && Number.isInteger(entry.reps);
  const canSave =
    !busy && lift !== "" && dateError === null && entry !== null && wholeReps;
  const typedWeight = readWeight(weight, SET_ENTRY_RULES);
  // Why Save set is greyed, once there's something typed to say it about.
  const entryHint =
    typedWeight === null || (reps.trim() !== "" && !wholeReps)
      ? UNPARSED
      : lift === "" && (weight.trim() !== "" || reps.trim() !== "")
        ? "Choose a lift to save the set."
        : null;
  const webPath = workout
    ? `/non-cycle/${workout.workoutNum}`
    : "/non-cycle/new";

  /** Changes the workout from the latest load, never from the render a write started in. */
  const updateWorkout = (
    f: (
      current: NonCycleWorkoutResponse | null,
    ) => NonCycleWorkoutResponse | null,
  ) =>
    setLoad((l) =>
      l.status === "loaded" ? { ...l, workout: f(l.workout) } : l,
    );

  /** Takes the write slot, or says no while another write is sending. */
  function beginWrite() {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    return true;
  }
  function endWrite() {
    writing.current = false;
    setBusy(false);
  }

  /** Moves this screen's own address to `workoutNum`, as the web's does, whatever screen is in front. */
  function showWorkout(workoutNum: number | null) {
    shown.current = workoutNum === null ? "new" : String(workoutNum);
    navigation.setParams({ workoutNum: shown.current });
  }

  async function saveSet() {
    if (!canSave || entry === null || !beginWrite()) return;
    setSaving(true);
    setSaveError(null);
    setStatus("");
    const set = {
      lift,
      setNum: nextNonCycleSetNum(records, lift, listing),
      weight: entry.weight,
      reps: entry.reps,
    };
    try {
      let record: LiftRecordResponse;
      if (workout === null) {
        const started = await client.createNonCycleWorkout({
          date: date.trim(),
          ...set,
        });
        const [first] = started.records;
        // The API's contract: a workout is created with its first set, so this can't be empty.
        if (!first) throw new Error("The new workout came back with no sets.");
        record = first;
        updateWorkout(() => started);
        showWorkout(started.workoutNum);
      } else {
        const body: CreateLiftRecordRequest = {
          program: NON_CYCLE_PROGRAM,
          macrocycleNum: 1,
          workoutNum: workout.workoutNum,
          date: workout.date,
          ...set,
        };
        // The same set sent again goes under the same key, so one whose answer was lost is stored once (#1662).
        const request = [NON_CYCLE_PROGRAM, workout.macrocycleId, body];
        const key = idempotencyKeyFor(request);
        try {
          record = await client.createLiftRecord(
            NON_CYCLE_PROGRAM,
            body,
            workout.macrocycleId,
            key,
          );
        } catch (err) {
          if (isStatus(err, 422)) forgetIdempotencyKey(request);
          // With no answer the set may have been stored: read the list again, so a set that was is
          // shown and the next set's number counts it.
          else if (!isRefusal(err)) void refresh(workout.workoutNum);
          throw err;
        }
        forgetIdempotencyKey(request);
        updateWorkout((current) =>
          current ? withRecord(current, record) : current,
        );
      }
      setReps("");
      setStatus(
        `Logged ${nonCycleSetLine(record, listing(record.lift), unit)}.`,
      );
    } catch (err) {
      setSaveError(
        writeFailureMessage(
          err,
          "Couldn’t save the set. Check your connection and try again.",
        ),
      );
    } finally {
      setSaving(false);
      endWrite();
    }
  }

  /** Reads the workout's sets again after a write whose answer was lost; a failed read changes nothing. */
  async function refresh(workoutNum: number) {
    try {
      const fresh = await client.fetchNonCycleWorkout(workoutNum);
      if (fresh)
        updateWorkout((current) =>
          current?.workoutNum === workoutNum ? fresh : current,
        );
    } catch {
      // The save's own error is already shown; the list stays as it was.
    }
  }

  const sendOf = (id: string): ItemSend => sends[id] ?? { status: "idle" };
  const setSend = (id: string, state: ItemSend) =>
    setSends((s) => ({ ...s, [id]: state }));
  const closeDraft = (id: string) =>
    setDrafts(({ [id]: _closed, ...rest }) => rest);

  async function saveEdit(record: LiftRecordResponse) {
    const draft = drafts[record.id];
    if (!workout || !draft) return;
    const parsed = parseSetEntry(draft.weight, draft.reps);
    if (parsed === null || !Number.isInteger(parsed.reps)) {
      setSend(record.id, { status: "failed", message: UNPARSED });
      return;
    }
    if (!beginWrite()) return;
    setSend(record.id, { status: "sending", op: "save" });
    try {
      const updated = await client.updateLiftRecord(
        NON_CYCLE_PROGRAM,
        record.id,
        parsed,
        workout.macrocycleId,
      );
      updateWorkout((current) =>
        current ? withRecord(current, updated) : current,
      );
      closeDraft(record.id);
      setSend(record.id, { status: "idle" });
      setStatus(
        `Updated ${nonCycleSetLine(updated, listing(updated.lift), unit)}.`,
      );
    } catch (err) {
      setSend(record.id, {
        status: "failed",
        message: writeFailureMessage(
          err,
          "Couldn’t save the change. Check your connection and try again.",
        ),
      });
    } finally {
      endWrite();
    }
  }

  /** Opens one confirmation at a time; `onConfirm` runs only on its destructive button. */
  function confirm(title: string, message: string, onConfirm: () => void) {
    if (confirming.current || writing.current) return;
    confirming.current = true;
    const answered = () => {
      confirming.current = false;
    };
    Alert.alert(
      title,
      message,
      [
        { text: "Cancel", style: "cancel", onPress: answered },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            answered();
            onConfirm();
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  function confirmDeleteSet(record: LiftRecordResponse) {
    if (!workout) return;
    const label = `${listing(record.lift)} set ${record.setNum}`;
    const last = workout.records.length === 1;
    confirm(
      `Delete ${label}?`,
      last
        ? "It’s this workout’s only set, so the workout goes with it. This can’t be undone."
        : "This can’t be undone.",
      () => void deleteSet(record, label),
    );
  }

  async function deleteSet(record: LiftRecordResponse, label: string) {
    const now = latest.current;
    const current = now.status === "loaded" ? now.workout : null;
    if (!current || !beginWrite()) return;
    setSend(record.id, { status: "sending", op: "delete" });
    try {
      await client.deleteLiftRecord(
        NON_CYCLE_PROGRAM,
        record.id,
        current.macrocycleId,
      );
      closeDraft(record.id);
      setSend(record.id, { status: "idle" });
      // Decided from the latest list: a non-cycle workout is its sets, so with the last one gone
      // the screen starts a new one.
      const after = latest.current;
      const left =
        after.status === "loaded" && after.workout
          ? after.workout.records.filter((r) => r.id !== record.id)
          : [];
      if (left.length === 0) {
        updateWorkout(() => null);
        setDate(localToday());
        showWorkout(null);
        setStatus(`Deleted ${label}, and with it the workout.`);
      } else {
        updateWorkout((w) =>
          w
            ? { ...w, records: w.records.filter((r) => r.id !== record.id) }
            : w,
        );
        setStatus(`Deleted ${label}.`);
      }
    } catch (err) {
      setSend(record.id, {
        status: "failed",
        message: writeFailureMessage(
          err,
          "Couldn’t delete the set. Check your connection and try again.",
        ),
      });
    } finally {
      endWrite();
    }
  }

  function confirmDeleteWorkout() {
    if (!workout) return;
    const target = workout;
    confirm(
      `Delete non-cycle workout ${target.workoutNum}?`,
      "All its sets go with it. This can’t be undone.",
      () => void deleteWorkout(target),
    );
  }

  async function deleteWorkout(current: NonCycleWorkoutResponse) {
    if (!beginWrite()) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await client.deleteNonCycleWorkout(
        current.workoutNum,
        current.macrocycleId,
      );
      endWrite();
      router.navigate("/history");
    } catch (err) {
      setDeleting(false);
      endWrite();
      setDeleteError(
        writeFailureMessage(
          err,
          "Couldn’t delete the workout. Check your connection and try again.",
        ),
      );
    }
  }

  return (
    <Screen testID="non-cycle-screen" align="start" scrollRef={scroll}>
      <Stack.Screen options={{ title }} />
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.body}>
        Training outside your program. These sets are kept in your history and
        count toward PRs. They don’t change a training max.
      </Text>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.subtitle}>
          Log a set
        </Text>
        {workout ? (
          <Text style={styles.body}>
            Date: {workout.date}. Fixed once the first set was saved.
          </Text>
        ) : (
          <TextField
            label="Date (year-month-day)"
            value={date}
            onChangeText={setDate}
            error={dateError}
            autoCorrect={false}
            autoCapitalize="none"
          />
        )}
        <Button
          label={lift === "" ? "Choose a lift" : `Lift: ${listing(lift)}`}
          accessibilityLabel={
            lift === ""
              ? "Choose a lift"
              : `Lift: ${listing(lift)}. Change the lift`
          }
          variant="secondary"
          onPress={() => setPicking(true)}
        />
        <View style={styles.fields}>
          <View style={styles.field}>
            <TextField
              label="Weight (lbs)"
              value={weight}
              onChangeText={setWeight}
              inputMode="decimal"
              keyboardType="decimal-pad"
            />
          </View>
          <View style={styles.field}>
            <TextField
              label="Reps"
              value={reps}
              onChangeText={setReps}
              inputMode="numeric"
              keyboardType="number-pad"
            />
          </View>
        </View>
        {/* Under the fields, so its arriving doesn't move them as the lifter taps. */}
        {reference !== "" ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {reference}
          </Text>
        ) : null}
        {unit !== "lbs" && weight.trim() !== "" && typedWeight !== null ? (
          <Text style={styles.muted}>
            ≈ {formatWeight(typedWeight, "lbs", unit)}
          </Text>
        ) : null}
        {entryHint !== null ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {entryHint}
          </Text>
        ) : null}
        {saveError !== null ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={styles.error}
          >
            {saveError}
          </Text>
        ) : null}
        <Button
          label={saving ? "Saving…" : "Save set"}
          disabled={!canSave}
          onPress={() => void saveSet()}
        />
        <Text accessibilityLiveRegion="polite" style={styles.success}>
          {status}
        </Text>
      </View>

      {records.length > 0 && workout ? (
        <View
          style={styles.section}
          onLayout={(e) => (setsY.current = e.nativeEvent.layout.y)}
        >
          <Text accessibilityRole="header" style={styles.subtitle}>
            Sets on {workout.date}
          </Text>
          <Text style={styles.muted}>
            Each lift’s sets are numbered on their own. A deleted set’s number
            isn’t used again.
          </Text>
          {records.map((record) => (
            <View
              key={record.id}
              onLayout={(e) =>
                (rowY.current[record.id] = e.nativeEvent.layout.y)
              }
            >
              <NonCycleSetItem
                record={record}
                name={listing(record.lift)}
                unit={unit}
                draft={drafts[record.id]}
                send={sendOf(record.id)}
                locked={busy}
                onEdit={() => {
                  setDrafts((d) => ({
                    ...d,
                    [record.id]: {
                      weight: String(record.weight),
                      reps: String(record.reps),
                    },
                  }));
                  // The form opens under the set, often below the screen's edge: bring the set to the top.
                  const y = rowY.current[record.id];
                  if (y !== undefined)
                    scroll.current?.scrollTo({
                      y: Math.max(0, setsY.current + y - 16),
                      animated: true,
                    });
                }}
                onChange={(draft) => {
                  setDrafts((d) => ({ ...d, [record.id]: draft }));
                  if (sendOf(record.id).status === "failed")
                    setSend(record.id, { status: "idle" });
                }}
                onSave={() => void saveEdit(record)}
                onCancel={() => {
                  closeDraft(record.id);
                  setSend(record.id, { status: "idle" });
                }}
                onDelete={() => confirmDeleteSet(record)}
              />
            </View>
          ))}
          {deleteError !== null ? (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={styles.error}
            >
              {deleteError}
            </Text>
          ) : null}
          <Button
            label={deleting ? "Deleting the workout…" : "Delete workout"}
            variant="secondary"
            disabled={busy}
            onPress={confirmDeleteWorkout}
          />
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.muted}>
          On the web for now: complexes, supersets and drop sets, the
          training-max question when you finish, and adding this workout to your
          macrocycle.
        </Text>
        <Button
          label={
            workout
              ? "Open this workout on the web"
              : "Log it on the web instead"
          }
          variant="secondary"
          opensBrowser
          onPress={() => openWeb(webPath)}
        />
      </View>

      {picking ? (
        <Modal
          visible
          animationType="slide"
          onRequestClose={() => setPicking(false)}
        >
          {/* The modal draws edge to edge, under the status bar and keyboard: the screen's insets keep
              the header clear of the one (a SafeAreaView inside a Modal reads none), and Screen pads the
              list up out of the way of the other (#2102). */}
          <View
            style={[
              styles.fill,
              {
                backgroundColor: theme.colorBg,
                paddingTop: insets.top,
                paddingBottom: insets.bottom,
              },
            ]}
          >
            <Screen align="start" testID="non-cycle-lift-sheet">
              <View style={styles.sheet}>
                <Text accessibilityRole="header" style={styles.subtitle}>
                  Choose a lift
                </Text>
                <Button
                  label="Cancel"
                  accessibilityLabel="Cancel choosing a lift"
                  variant="secondary"
                  onPress={() => setPicking(false)}
                />
                <LiftPicker
                  catalog={load.catalog}
                  owned={load.owned}
                  // Choosing only sets the lift here, so it can't fail.
                  onPick={(picked) => {
                    setLift(picked);
                    setSaveError(null);
                    setPicking(false);
                    return Promise.resolve();
                  }}
                  failureMessage={() => "Couldn’t choose that lift. Try again."}
                />
              </View>
            </Screen>
          </View>
        </Modal>
      ) : null}
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: { fontSize: 24, fontWeight: "bold", color: theme.colorTextHeading },
    subtitle: {
      fontSize: 20,
      fontWeight: "600",
      color: theme.colorTextHeading,
    },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    success: { fontSize: 16, fontWeight: "600", color: theme.colorSuccessText },
    section: { gap: 12, marginTop: 24 },
    fields: { flexDirection: "row", gap: 12 },
    field: { flex: 1 },
    fill: { flex: 1 },
    sheet: { gap: 12 },
  });
}
