/**
 * Peak resident memory of building Download My Data's archive for a large account (#1188).
 *
 *   npm run export:memory -w @lifting-logbook/api [rows]     (default 200000)
 *
 * Seeds `rows` lift records, plus a tenth as many of other tables, as `readAll` would return them,
 * then builds and zips the archive as the controller does. Prints peak RSS, sampled every 5 ms from
 * a fresh process, and the longest event-loop stall. Exits 1 above the 400 MB budget. It measures
 * the build, not the database read, which the transaction holds separately.
 */
import { performance } from 'node:perf_hooks';
import { planExportFiles, zipExportFiles } from '../src/data-export/build-data-export';
import type { StoredRow, UserDataRows } from '../src/ports/IUserDataExportRepository';

const BUDGET_MB = 400;
const rows = Number(process.argv[2] ?? 200_000);
const MB = 1024 * 1024;

const stored = (i: number): StoredRow => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  program: '5-3-1',
  macrocycleNum: 1 + (i % 40),
  note: `row ${i}`,
  createdAt: new Date(Date.UTC(2020, 0, 1) + i * 60_000),
});

function seed(): UserDataRows {
  const other = Math.floor(rows / 10);
  const many = () => Array.from({ length: other }, (_, i) => stored(i));
  const lifts = ['Squat', 'Bench Press', 'Deadlift', 'Overhead Press'];
  return {
    liftRecords: Array.from({ length: rows }, (_, i) => ({
      program: '5-3-1',
      macrocycleNum: 1 + Math.floor(i / 5_000),
      workoutNum: 1 + Math.floor(i / 5) % 1_000,
      date: new Date(Date.UTC(2015, 0, 1) + Math.floor(i / 20) * 86_400_000),
      lift: lifts[i % 4]!,
      occurrence: 0,
      setNum: 1 + (i % 5),
      weight: 100 + (i % 50),
      reps: 5,
      notes: i % 10 === 0 ? 'felt strong' : '',
      modifications: [],
    })),
    trainingMaxes: [],
    strengthGoals: [],
    customPrograms: [],
    customLifts: [],
    barbellComplexes: [],
    savedGroups: [],
    programDayGroups: [],
    phaseStretches: [],
    proposedAdditions: [],
    userSettings: null,
    macrocycles: [],
    macrocycleDashboards: many(),
    macrocycleScheduledWorkouts: many(),
    trainingMaxHistory: many(),
    bodyWeights: many(),
    bodyMeasurements: many(),
    workoutDateOverrides: [],
    workoutSkipOverrides: [],
    workoutLiftOverrides: [],
    workoutEndMarks: [],
    liftMetadata: [],
    liftAliases: [],
    liftModifications: [],
    liftModificationMaxes: [],
    missingMaxDismissals: [],
    focusBlocks: [],
    focusDayStates: [],
    supplementDayTypes: [],
    supplementItems: [],
    supplementDoses: [],
    supplementMixParts: [],
    supplementChanges: [],
    googleSheetLinks: [],
  };
}

async function main() {
  const data = seed();
  let peak = process.memoryUsage().rss;
  let longestStall = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    longestStall = Math.max(longestStall, now - last - 5);
    last = now;
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 5);

  const zip = await zipExportFiles(planExportFiles(data, new Date()));
  clearInterval(timer);
  peak = Math.max(peak, process.memoryUsage().rss);

  const peakMb = Math.round(peak / MB);
  console.log(
    `rows=${rows} archive=${(zip.length / MB).toFixed(1)}MB peakRss=${peakMb}MB longestStall=${Math.round(longestStall)}ms`,
  );
  if (peakMb >= BUDGET_MB) {
    console.error(`Over the ${BUDGET_MB} MB budget.`);
    process.exit(1);
  }
}

void main();
