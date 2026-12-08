import { AsyncZipDeflate, strToU8, Zip } from 'fflate';
import { complexIdOf, complexIntervalOf, complexLift, toIsoDate } from '@lifting-logbook/core';
import {
  serializeComplexes,
  serializeCustomLifts,
  serializeLiftRecords,
  serializeProgramSpec,
  serializeSavedGroups,
  serializeStrengthGoals,
  serializeTrainingMaxes,
} from '@lifting-logbook/core/csv';
import type { ComplexComponent, ComplexInterval } from '@lifting-logbook/types';
import { UserDataRows } from '../ports/IUserDataExportRepository';
import { exportParts } from './lift-record-export';

/** Bumped when `logbook.json` changes shape, so a future restore path can migrate older bundles. */
const LOGBOOK_SCHEMA_VERSION = 1;

/** Names Windows refuses as a folder, whatever the extension. */
const RESERVED_FOLDER_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Row counts per table, the only thing the export logs about a user's data. */
export function rowCounts(rows: UserDataRows): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [table, value] of Object.entries(rows)) {
    counts[table] = Array.isArray(value) ? value.length : value === null ? 0 : 1;
  }
  counts['customProgramSpecs'] = rows.customPrograms.reduce((sum, p) => sum + p.specs.length, 0);
  return counts;
}

/**
 * The archive's files, path to text.
 *
 * Lift records cover every program, since their `Program` column says which. Training maxes,
 * strength goals and program specs can't name a program: `/import` takes it from the URL. So the
 * root holds those for the active program, and each other program with any gets its own folder.
 * Built-in programs have no spec rows of their own, so their `program-spec.csv` is a header.
 *
 * Every CSV writes a custom lift by name, not id: it reads in a spreadsheet, and import resolves
 * either, but only the name means anything on another account. `complexes.csv` holds the lifter's
 * complexes, which belong to no program, and a spec row names a complex by name for the same
 * reason (#1514). `custom-lifts.csv` defines those named lifts, so an account without them can
 * import it first and the others then resolve (#1531). `groups.csv` holds the lifter's saved
 * supersets and circuits beside the complexes (#1742).
 */
export function buildExportFiles(rows: UserDataRows, now: Date): Record<string, string> {
  const names = new Map(rows.customLifts.map((lift) => [lift.id, lift.name]));
  const named = <R extends { lift: string }>(row: R): R => ({ ...row, lift: names.get(row.lift) ?? row.lift });
  const complexes = storedComplexes(rows.barbellComplexes);
  // A spec row plans a complex as `complex:<id>`, an id another account doesn't have, so it is
  // written by the complex's name, which the program-spec import reads back (#1514).
  const complexNames = new Map(complexes.map((c) => [c.id, c.name]));
  const namedSpec = <R extends { lift: string }>(row: R): R => {
    const id = complexIdOf(row.lift);
    const complex = id === undefined ? undefined : complexNames.get(id);
    return complex === undefined ? named(row) : { ...row, lift: complexLift(complex) };
  };
  const maxesFor = (program: string) => rows.trainingMaxes.filter((m) => m.program === program).map(named);
  const goalsFor = (program: string) => rows.strengthGoals.filter((g) => g.program === program).map(named);
  const specsFor = (program: string) =>
    (rows.customPrograms.find((p) => p.id === program)?.specs ?? []).map(namedSpec);

  const parts = exportParts(rows.liftRecords.map(named), rows.macrocycles);
  const files: Record<string, string> = {};
  if (parts.length > 1) {
    parts.forEach((part, i) => {
      files[`lift-records-part-${i + 1}.csv`] = serializeLiftRecords(part);
    });
  } else {
    files['lift-records.csv'] = serializeLiftRecords(parts[0] ?? []);
  }

  const programs = [
    ...new Set([
      ...rows.trainingMaxes.map((m) => m.program),
      ...rows.strengthGoals.map((g) => g.program),
      ...rows.customPrograms.filter((p) => p.specs.length > 0).map((p) => p.id),
    ]),
  ].sort();
  // With no saved setting the app treats this default as active (apps/web/lib/active-program.ts),
  // so it leads here too when it holds anything.
  const defaultProgram = process.env.DEFAULT_PROGRAM ?? '5-3-1';
  const rootProgram =
    rows.userSettings?.activeProgram ?? (programs.includes(defaultProgram) ? defaultProgram : programs[0]);

  files['training-maxes.csv'] = serializeTrainingMaxes(rootProgram ? maxesFor(rootProgram) : []);
  files['strength-goals.csv'] = serializeStrengthGoals(rootProgram ? goalsFor(rootProgram) : [], now);
  files['program-spec.csv'] = serializeProgramSpec(rootProgram ? specsFor(rootProgram) : []);

  const folders = new Set<string>();
  for (const program of programs.filter((p) => p !== rootProgram)) {
    const folder = uniqueFolder(program, rows, folders);
    if (maxesFor(program).length > 0) {
      files[`${folder}/training-maxes.csv`] = serializeTrainingMaxes(maxesFor(program));
    }
    if (goalsFor(program).length > 0) {
      files[`${folder}/strength-goals.csv`] = serializeStrengthGoals(goalsFor(program), now);
    }
    if (specsFor(program).length > 0) {
      files[`${folder}/program-spec.csv`] = serializeProgramSpec(specsFor(program));
    }
  }

  files['custom-lifts.csv'] = serializeCustomLifts(rows.customLifts);
  files['complexes.csv'] = serializeComplexes(complexes.map((c) => ({ ...c, components: c.components.map(named) })));
  files['groups.csv'] = serializeSavedGroups(
    rows.savedGroups.map((row) => ({
      name: String(row['name']),
      // Written only by the saved-group repository, as a list of lifts.
      lifts: (Array.isArray(row['lifts']) ? row['lifts'] : []).map((lift) => names.get(String(lift)) ?? String(lift)),
    })),
  );

  files['logbook.json'] = JSON.stringify({
    schemaVersion: LOGBOOK_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    tables: rows,
  });
  return files;
}

/** The stored complexes, read from their rows as `PrismaBarbellComplexRepository` reads them. */
function storedComplexes(stored: UserDataRows['barbellComplexes']): {
  id: string;
  name: string;
  components: readonly ComplexComponent[];
  interval: ComplexInterval | null;
  trainingMax: number | null;
}[] {
  const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null);
  return stored.map((row) => ({
    id: String(row['id']),
    name: String(row['name']),
    // Written only through the repository's `toJson`, under the DTO's checks.
    components: row['components'] as ComplexComponent[],
    // The timing's three columns are all set or all null, which a check constraint holds (#1556).
    interval: complexIntervalOf({
      workSeconds: numberOrNull(row['workSeconds']),
      restSeconds: numberOrNull(row['restSeconds']),
      rounds: numberOrNull(row['rounds']),
    }),
    trainingMax: numberOrNull(row['trainingMax']),
  }));
}

/**
 * Program keys and custom program names are the user's text, so the path keeps only safe
 * characters. That can make two programs equal, hence the counter, which ignores case because
 * Windows and macOS merge folders that differ only by case. A custom program also gets part of its
 * id, because its name alone doesn't identify it and its key is an opaque uuid.
 */
function uniqueFolder(program: string, rows: UserDataRows, taken: Set<string>): string {
  const custom = rows.customPrograms.find((p) => p.id === program);
  const label = custom ? `${custom.name}-${program.slice(0, 8)}` : program;
  const safe = label
    .replace(/[^A-Za-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const base = `other-programs/${RESERVED_FOLDER_NAME.test(safe) ? `program-${safe}` : safe || 'program'}`;
  let folder = base;
  for (let n = 2; taken.has(folder.toLowerCase()); n++) folder = `${base}-${n}`;
  taken.add(folder.toLowerCase());
  return folder;
}

/**
 * Compresses off the event loop, since a long history takes seconds and the API has one vCPU, and
 * one file at a time: fflate's `zip` starts a worker per file at once, which doubled peak memory on
 * a 41-file export.
 */
export async function zipExportFiles(files: Record<string, string>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    const archive = new Zip((err, chunk, final) => {
      if (err) return reject(err);
      chunks.push(chunk);
      if (final) resolve();
    });
    void (async () => {
      for (const [path, text] of Object.entries(files)) {
        await new Promise<void>((done, fail) => {
          const entry = new AsyncZipDeflate(path);
          archive.add(entry);
          const forward = entry.ondata;
          entry.ondata = (err, chunk, final) => {
            forward.call(entry, err, chunk, final);
            if (err) fail(err);
            else if (final) done();
          };
          entry.push(strToU8(text), true);
        });
      }
      archive.end();
    })().catch(reject);
  });
  return Buffer.concat(chunks);
}

/** For the `Content-Disposition` header, for clients other than the web page, which names its own. */
export function exportFileName(now: Date): string {
  return `lifting-logbook-export-${toIsoDate(now)}.zip`;
}
