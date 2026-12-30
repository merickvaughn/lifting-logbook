import { formatWeight } from "@lifting-logbook/core";
import type { WeightUnit } from "@lifting-logbook/types";
import type {
  MaxResetAnswerResult,
  MaxResetRow,
} from "@lifting-logbook/view-models/logger";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme, type Theme } from "../theme";
import { Button } from "./Button";
import { Screen } from "./Screen";

type Props = {
  rows: readonly MaxResetRow[];
  /** A lift's name as the set list shows it; a complex's row carries the complex's own name. */
  nameOf: (lift: string) => string;
  unit: WeightUnit;
  /** Why the question is asked, under the title. */
  intro: string;
  /** Saves one row's answer, all or nothing (view-models' `answerMaxReset`). */
  answer: (row: MaxResetRow, accept: boolean) => Promise<MaxResetAnswerResult>;
  /** Called once, on Not now, Android's Back, or once every row is answered. */
  onDone: () => void;
};

/** A row's key: a complex may share a lift's name. */
const keyOf = (row: MaxResetRow) =>
  row.complexId === undefined ? `lift:${row.lift}` : `complex:${row.complexId}`;

/**
 * Finish workout's training-max question on the phone (#3265), as the web's MaxResetDialog asks it:
 * for each row, the max now and the one its sets propose, with **No, keep** and **Yes, set**. Either
 * answer holds the row's sets so they aren't read again; Yes also writes the max. **Not now** (or
 * Back) leaves the rest unanswered. An answer that fails leaves its row, with an error, to try again
 * or leave. The writes are the caller's, through `answer`, so a program workout's question can reuse
 * this sheet with its own.
 */
export function MaxResetSheet({ rows: proposals, nameOf, unit, intro, answer, onDone }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState(proposals);
  const [busy, setBusy] = useState<string | null>(null);
  // Read synchronously, so a second tap can't start another answer before the re-render.
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const left = useRef(false);
  const weight = (lbs: number) => formatWeight(lbs, "lbs", unit);
  const shownName = (row: MaxResetRow) =>
    row.complexId === undefined ? nameOf(row.lift) : row.lift;

  const leave = () => {
    if (left.current || busyRef.current) return;
    left.current = true;
    onDone();
  };

  useEffect(() => {
    if (rows.length === 0 && !left.current) {
      left.current = true;
      onDone();
    }
  }, [rows.length, onDone]);

  async function press(row: MaxResetRow, accept: boolean) {
    if (busyRef.current) return;
    const key = keyOf(row);
    busyRef.current = true;
    setBusy(key);
    setError(null);
    try {
      const result = await answer(row, accept);
      if (!result.saved) {
        setError(
          `Couldn’t save your answer for ${shownName(row)}. Try again, or choose Not now.`,
        );
        return;
      }
      setRows((prev) => prev.filter((r) => keyOf(r) !== key));
      setNotice(
        accept
          ? `${shownName(row)}’s training max is now ${weight(row.proposedMax)}.`
          : `${shownName(row)}’s training max stays ${weight(row.currentMax)}.`,
      );
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  const reason = (row: MaxResetRow) => {
    if (row.complexId !== undefined)
      return `Your heaviest round was at ${weight(row.topWeight)}.`;
    const hit = row.targetHit
      ? `You hit the target reps at ${weight(row.topWeight)}`
      : `You missed the target reps at ${weight(row.topWeight)}`;
    return row.bodyweight === undefined
      ? `${hit}.`
      : `${hit} total, with ${weight(row.bodyweight.bodyWeight)} body weight and ${weight(row.bodyweight.addedWeight)} added.`;
  };

  const allAnswered = rows.length === 0;
  return (
    <Modal visible animationType="slide" onRequestClose={leave}>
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
        <Screen align="start" testID="max-reset-sheet">
          <View accessibilityViewIsModal style={styles.sheet}>
            <Text accessibilityRole="header" style={styles.title}>
              {allAnswered ? "Your answers are saved" : "Reset training maxes?"}
            </Text>
            <Text style={styles.body}>
              {allAnswered ? "Finishing your workout…" : intro}
            </Text>
            <Text accessibilityLiveRegion="polite" style={styles.success}>
              {notice}
            </Text>
            {rows.map((row) => (
              <View key={keyOf(row)} style={styles.row}>
                <Text style={styles.body}>
                  <Text style={styles.strong}>{shownName(row)}</Text>:{" "}
                  {weight(row.currentMax)} → {weight(row.proposedMax)}.{" "}
                  <Text style={styles.muted}>{reason(row)}</Text>
                </Text>
                <Button
                  label={`No, keep ${weight(row.currentMax)}`}
                  accessibilityLabel={`${shownName(row)}: no, keep ${weight(row.currentMax)}`}
                  variant="secondary"
                  disabled={busy !== null}
                  onPress={() => void press(row, false)}
                />
                <Button
                  label={
                    busy === keyOf(row)
                      ? "Saving…"
                      : `Yes, set ${weight(row.proposedMax)}`
                  }
                  accessibilityLabel={`${shownName(row)}: yes, set ${weight(row.proposedMax)}`}
                  disabled={busy !== null}
                  onPress={() => void press(row, true)}
                />
              </View>
            ))}
            {error !== null ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={styles.error}
              >
                {error}
              </Text>
            ) : null}
            {!allAnswered ? (
              <Button
                label="Not now"
                variant="secondary"
                disabled={busy !== null}
                onPress={leave}
              />
            ) : null}
          </View>
        </Screen>
      </View>
    </Modal>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: { flex: 1 },
    sheet: { gap: 12 },
    title: { fontSize: 24, fontWeight: "bold", color: theme.colorTextHeading },
    body: { fontSize: 16, color: theme.colorText },
    strong: { fontWeight: "600" },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    success: { fontSize: 16, fontWeight: "600", color: theme.colorSuccessText },
    row: {
      gap: 8,
      padding: 12,
      borderWidth: 1,
      borderRadius: 8,
      borderColor: theme.colorBorderField,
      backgroundColor: theme.colorSurface,
    },
  });
}
