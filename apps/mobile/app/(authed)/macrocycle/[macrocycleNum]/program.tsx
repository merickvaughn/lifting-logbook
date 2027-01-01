import { WEEK_TYPE_LABELS, equipmentNoteText, glossaryTerm, type LiftEquipmentMark } from '@lifting-logbook/view-models';
import { programVolume, volumeInputNotes } from '@lifting-logbook/view-models/volume';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../../../../components/Button';
import { CompactButton } from '../../../../components/CompactButton';
import { DataRow, SectionHeading } from '../../../../components/DataRow';
import { ListRow } from '../../../../components/ListRow';
import { LoadState } from '../../../../components/LoadState';
import { Screen } from '../../../../components/Screen';
import { VolumeSummary } from '../../../../components/VolumeSummary';
import { loadProgramView, useMacrocycleView, type ProgramView } from '../../../../lib/macrocycleViews';
import { openWeb } from '../../../../lib/openWeb';
import { useTheme, type Theme } from '../../../../theme';

type Styles = ReturnType<typeof makeStyles>;

/**
 * The web's Program page on the phone (#3422): the program's name and a way into its editor, its
 * length, frequency, current week type and sets, the lifts it plans with what the lifter's
 * equipment can't do, the weekly sets per muscle or pattern, and the way into focus work. The web
 * page's historical import stays on the web (#3502), and so does choosing a swap (#3501).
 */
export default function MacrocycleProgramScreen() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { macrocycleNum } = useLocalSearchParams<{ macrocycleNum: string }>();
  const { load, retry } = useMacrocycleView('program view', loadProgramView);
  const view = load.status === 'loaded' ? load.view : null;

  // Another macrocycle's number shows the one in progress, as the web's page redirects. Setting the
  // param keeps this screen, so nothing is read twice.
  useEffect(() => {
    if (view && String(view.macrocycleNum) !== macrocycleNum) router.setParams({ macrocycleNum: String(view.macrocycleNum) });
  }, [view, macrocycleNum]);

  return (
    <Screen testID="macrocycle-program-screen" align="start">
      <Stack.Screen options={{ title: 'Program' }} />
      {load.status !== 'loaded' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the program"
          errorMessage="Couldn’t load the program. Check your connection and try again."
          onRetry={retry}
        />
      ) : view === null ? (
        <View style={styles.page}>
          <Text style={styles.body}>No macrocycle is in progress, so there’s no program to show.</Text>
          <Button label="Choose a program" variant="secondary" onPress={() => router.push('/programs')} />
        </View>
      ) : (
        <ProgramDetails view={view} styles={styles} />
      )}
    </Screen>
  );
}

function ProgramDetails({ view, styles }: { view: ProgramView; styles: Styles }) {
  const { summary, editor, equipment, volumeInputs } = view;
  const volume = useMemo(() => programVolume(view.volumeSpecs, volumeInputs), [view.volumeSpecs, volumeInputs]);
  const sets = `${summary.warmUpSets > 0 ? `${summary.warmUpSets} warm-up + ` : ''}${summary.workingSets} working`;
  const webPage = `/macrocycle/${view.macrocycleNum}/program`;
  return (
    <View style={styles.page}>
      <Text accessibilityRole="header" style={styles.heading}>
        {view.name}
      </Text>
      {/* Opens the program editor on this program, or a copy of a built-in one (#976). */}
      <Button
        label={editor?.label ?? 'Edit Program'}
        variant="secondary"
        onPress={() =>
          editor === null
            ? router.push('/programs')
            : router.push({
                pathname: '/program-editor',
                params: editor.mode === 'edit' ? { mode: 'edit', id: editor.id } : { mode: 'clone', template: editor.template },
              })
        }
      />
      <View style={styles.rows}>
        <DataRow label="Duration" value={`${summary.durationWeeks} weeks`} />
        <DataRow label="Frequency" value={`${summary.frequency}× / week`} />
        <DataRow label="Current week type" value={WEEK_TYPE_LABELS[view.currentWeekType]} />
        <DataRow label="Sets structure" value={sets} />
      </View>

      <SectionHeading title="Lifts" term={{ id: 'lift', name: glossaryTerm('lift').term }} />
      {equipment.kind === 'no-saved-list' && (
        <View style={styles.note}>
          <Text style={styles.body}>Save the equipment you have, and this list marks the lifts you can’t do.</Text>
          <CompactButton label="Set your equipment" onPress={() => router.push('/settings/equipment')} />
        </View>
      )}
      <View>
        {summary.exercises.map(({ lift, name }) => (
          <LiftRow key={lift} name={name} mark={equipment.kind === 'marks' ? equipment.mark(lift) : undefined} webPage={webPage} styles={styles} />
        ))}
      </View>

      <SectionHeading title="Sets per week" />
      <VolumeSummary caption="Weekly working sets" volume={volume} />
      {volumeInputNotes(volumeInputs).map((note) => (
        <Text key={note} style={styles.muted}>
          {note}
        </Text>
      ))}

      <SectionHeading title="Focus work" />
      <Text style={styles.body}>
        Extra accessory work for one muscle area or strength quality, layered onto every workout for a month, a quarter
        or a whole macrocycle.
      </Text>
      <ListRow label="Focus work" onPress={() => router.push('/programs/focus')} />

      <SectionHeading title="Import historical lift records" />
      <ListRow label="Import a CSV of past sets" detail="On the web" opensBrowser onPress={() => openWeb(webPage)} />
    </View>
  );
}

/**
 * A lift the program plans, with what it needs that the lifter lacks and the swap their workouts
 * use, in the web's words (#2288). Choosing or changing a swap is on the web for now (#3501).
 */
function LiftRow({ name, mark, webPage, styles }: { name: string; mark: LiftEquipmentMark | undefined; webPage: string; styles: Styles }) {
  return (
    <View style={styles.lift}>
      <Text style={styles.liftName}>{name}</Text>
      {mark !== undefined && (
        <>
          <Text style={styles.muted}>{equipmentNoteText(mark)}</Text>
          {(mark.swap !== undefined || mark.suggestions.length > 0) && (
            <CompactButton
              label={mark.swap === undefined ? 'Choose a swap on the web' : 'Change swap on the web'}
              accessibilityLabel={`${mark.swap === undefined ? 'Choose a swap' : 'Change swap'} for ${name}, on the web`}
              onPress={() => openWeb(webPage)}
            />
          )}
        </>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 12 },
    heading: { fontSize: 22, fontWeight: '700', color: theme.colorTextHeading },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    rows: { gap: 4 },
    note: { gap: 8 },
    lift: { gap: 6, paddingVertical: 10, borderBottomWidth: 1, borderColor: theme.colorBorder },
    liftName: { fontSize: 16, color: theme.colorText },
  });
}
