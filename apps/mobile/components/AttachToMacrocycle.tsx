import {
  suggestedTarget,
  type AttachOffer,
  type AttachTarget,
} from "@lifting-logbook/view-models/nonCycle";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useTheme, type Theme } from "../theme";
import { Button } from "./Button";
import { ChoiceSheet } from "./ChoiceSheet";

type Props = {
  offer: AttachOffer;
  /** The non-cycle workout's date, YYYY-MM-DD. */
  date: string;
  /** Greyed while another write is sending, or while this move is. */
  disabled: boolean;
  moving: boolean;
  error: string | null;
  /** Asks to move into `target`; the screen confirms and makes the move. */
  onMove: (target: AttachTarget) => void;
};

const label = (t: AttachTarget) =>
  `Workout ${t.workoutNum} · Week ${t.week} · planned ${t.date}${t.skipped ? " (skipped)" : ""}`;

/**
 * Add to your macrocycle on the phone (#3265), as the web offers it (#2790): the current
 * macrocycle's workouts with nothing logged, the one dated this workout's day chosen first (else the
 * last one before it, else the first). A macrocycle that starts after this workout says so instead.
 */
export function AttachToMacrocycle({ offer, date, disabled, moving, error, onMove }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [chosen, setChosen] = useState(
    () => suggestedTarget(offer.targets, date)?.workoutNum,
  );
  const heading = (
    <Text accessibilityRole="header" style={styles.subtitle}>
      Add to your macrocycle
    </Text>
  );

  if (date < offer.startDate) {
    return (
      <View style={styles.section}>
        {heading}
        <Text style={styles.muted}>
          Your current macrocycle starts on {offer.startDate}, after this
          workout, so it can’t be added to it.
        </Text>
      </View>
    );
  }
  if (offer.targets.length === 0) return null;
  const target = offer.targets.find((t) => t.workoutNum === chosen);

  return (
    <View style={styles.section} testID="attach-to-macrocycle">
      {heading}
      <Text style={styles.muted}>
        This workout belongs to no macrocycle. If you did it as part of your
        current macrocycle, move it into one of the macrocycle’s workouts with
        nothing logged yet. The sets move rather than copy, so they count once,
        and they keep this workout’s date, {date}.
      </Text>
      <ChoiceSheet
        label="Workout"
        options={offer.targets.map((t) => ({
          value: String(t.workoutNum),
          label: label(t),
        }))}
        value={chosen === undefined ? "" : String(chosen)}
        onChange={(value) => setChosen(Number(value))}
      />
      {error !== null ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.error}
        >
          {error}
        </Text>
      ) : null}
      <Button
        label={moving ? "Moving the workout…" : "Move to this workout"}
        variant="secondary"
        disabled={disabled || target === undefined}
        onPress={() => target && onMove(target)}
      />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 12, marginTop: 24 },
    subtitle: {
      fontSize: 20,
      fontWeight: "600",
      color: theme.colorTextHeading,
    },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
