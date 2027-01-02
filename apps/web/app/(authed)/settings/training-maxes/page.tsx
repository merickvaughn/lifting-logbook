import {
  fetchCustomLifts,
  fetchCustomPrograms,
  fetchProgramSpec,
  fetchTrainingMaxes,
  fetchTrainingMaxHistory,
  fetchTrainingMaxImportBatches,
} from '@/lib/api';
import { DEFAULT_WEIGHT_INCREMENT } from '@lifting-logbook/types/values';
import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { getActiveProgram, getUserSettings } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import { toCustomLiftName } from '@/lib/liftNames';
import RepMaxCalculator from '@/components/RepMaxCalculator';
import TrainingMaxesForm from './TrainingMaxesForm';
import MissingTrainingMaxes from './MissingTrainingMaxes';
import { resolveStepIncrements } from '@lifting-logbook/view-models/trainingMaxes';
import MaxHistory from './MaxHistory';
import TrainingMaxImports, { TrainingMaxImportsLink } from './TrainingMaxImports';
import { programDisplayName } from '@lifting-logbook/view-models';
import { isCustomProgramId } from '@/lib/user-programs';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';

export const metadata: Metadata = { title: sectionTitle('/settings/training-maxes') };

/**
 * The program's name, which labels each import (#3302): the catalog's for a built-in, the lifter's
 * for a custom program, read only then. When it can't be read, the label says "Custom program".
 */
async function loadProgramName(program: string): Promise<string> {
  if (!isCustomProgramId(program)) return programDisplayName(program, []);
  // fallback-covered-by: apps/web/app/(authed)/settings/training-maxes/page.test.tsx
  const custom = await fetchCustomPrograms().catch((err: unknown) => {
    console.error('[TrainingMaxesPage] custom programs fetch failed, imports say Custom program', err);
    return null;
  });
  return programDisplayName(program, custom);
}

export default async function TrainingMaxesPage() {
  const program = await getActiveProgram();
  let importsFailed = false;
  const [maxes, history, specs, settings, unit, imports, customLifts, programName] = await Promise.all([
    fetchTrainingMaxes(program),
    fetchTrainingMaxHistory(program),
    fetchProgramSpec(program),
    getUserSettings(),
    getPreferredUnit(),
    // The imports Undo is offered for (#1405). Without them the page is whole but shows no Undo,
    // so the notice says only that.
    // fallback-covered-by: apps/web/app/(authed)/settings/training-maxes/page.test.tsx
    fetchTrainingMaxImportBatches(program).catch((err: unknown): TrainingMaxImportBatchSummary[] => {
      console.error('[TrainingMaxesPage] training-max imports fetch failed, showing no Undo', err);
      importsFailed = true;
      return [];
    }),
    // Custom lifts only name a custom lift's row, so the page still renders, with stored ids for
    // those names, when they can't be read (#1291). Deleted ones too, whose max keeps their id (#2568).
    // fallback-covered-by: apps/web/app/(authed)/settings/training-maxes/page.test.tsx
    fetchCustomLifts({ includeArchived: true })
      .then((lifts) => lifts.map(toCustomLiftName))
      .catch((err: unknown) => {
        console.error('[TrainingMaxesPage] custom lifts fetch failed, showing custom lifts by id', err);
        return [];
      }),
    loadProgramName(program),
  ]);
  const lifts = maxes.map((m) => m.lift);
  const defaultIncrement =
    settings.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;
  const increments = resolveStepIncrements(lifts, specs, defaultIncrement);
  // The components below copy the maxes into their own state, so a refresh alone leaves them
  // showing the old values. An undo removes its import from the list, so keying them on the list
  // remounts them with the restored maxes; otherwise the form's next Save would write the undone
  // values back (#1405). A refresh that only adds a max keeps the form's unsaved edits. Each key
  // is prefixed, since siblings sharing a key leave the old copy on the page.
  const importsKey = imports.map((b) => b.id).join(',');

  return (
    <>
      <TrainingMaxImportsLink count={imports.length} />
      <MissingTrainingMaxes key={`missing:${importsKey}`} program={program} preferredUnit={unit} step={defaultIncrement} />
      <TrainingMaxesForm
        key={`form:${importsKey}`}
        program={program}
        lifts={lifts}
        maxes={maxes}
        customLifts={customLifts}
        increments={increments}
        unit={unit}
      />
      <TrainingMaxImports imports={imports} programName={programName} customLifts={customLifts} failed={importsFailed} />
      <MaxHistory key={`history:${importsKey}`} initialEntries={history.entries} program={program} unit={unit} />
      <RepMaxCalculator unit={unit} />
    </>
  );
}
