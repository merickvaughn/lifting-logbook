import type { FocusArea } from '@lifting-logbook/types';
import { FOCUS_AREAS } from '@lifting-logbook/types/values';
import {
  fetchCustomLifts,
  fetchProgramSpec,
} from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { getActiveProgram } from '@/lib/active-program';
import { loadOwnedEquipment } from '@/lib/loadOwnedEquipment';
import { getDefaultWeightIncrement, getPhaseSuggestionDays, getPreferredUnit } from '@/lib/preferences';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import { focusProgramContext } from '@lifting-logbook/view-models/focus';
import FocusSetup from './FocusSetup';
import type { Metadata } from 'next';
import { pageTitle } from '@/lib/page-title';

export const metadata: Metadata = { title: pageTitle('Focus work') };

/**
 * Focus work setup (#1057). The program context — its lifts and the current macrocycle's
 * workouts — loads here; the focus blocks themselves load in the browser, because their
 * status depends on the user's calendar day. `?area=` (#2276) fills in a new block for that
 * area, which saves only when the lifter presses Save; an unknown area is ignored.
 */
export default async function FocusPage({
  searchParams,
}: {
  searchParams: Promise<{ block?: string | string[]; area?: string | string[] }>;
}) {
  const { block, area } = await searchParams;
  const prefillArea = FOCUS_AREAS.find((a): a is FocusArea => a === area);
  const program = await getActiveProgram();
  const [dashboard, programSpecs, customLifts, unit, phaseSuggestionDays, owned, defaultIncrement, muscles] = await Promise.all([
    readMacrocycleDashboard(program),
    fetchProgramSpec(program),
    fetchCustomLifts(),
    getPreferredUnit(),
    getPhaseSuggestionDays(),
    loadOwnedEquipment('FocusPage'),
    getDefaultWeightIncrement(),
    // The lifter's muscles, so a pool lift is judged as the workout's planner judges it (#2702).
    // Without them the catalog's muscles are used, and the loader logs why.
    loadVolumeResolvers('FocusPage'),
  ]);
  // The program's lifts, the current macrocycle's workouts and how a wave rounds, worked out as the
  // mobile app's Focus work screen does (#3377).
  const { programLifts, workouts, waveIncrements } = focusProgramContext({
    program,
    programSpecs,
    dashboard,
    customLifts,
    defaultIncrement,
  });

  return (
    <FocusSetup
      program={program}
      macrocycleNum={dashboard ? dashboard.macrocycleNum : null}
      programLifts={programLifts}
      workouts={workouts}
      unit={unit}
      waveIncrements={waveIncrements}
      phaseSuggestionDays={phaseSuggestionDays}
      requestedBlock={typeof block === 'string' ? block : undefined}
      prefillArea={prefillArea}
      owned={owned}
      customLifts={customLifts}
      muscleOverrides={muscles.overrides}
    />
  );
}
