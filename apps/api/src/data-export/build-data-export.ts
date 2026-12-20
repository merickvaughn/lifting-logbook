import { ZipDeflate, strToU8, Zip } from 'fflate';
import { complexIdOf, complexIntervalOf, complexLift, toIsoDate } from '@lifting-logbook/core';
import {
  DayGroupExportRow,
  LiftRecordExportRow,
  serializeComplexes,
  serializeCustomLifts,
  serializeDayGroups,
  serializeEquipment,
  serializeLiftRecords,
  serializeProgramSpec,
  serializeSavedGroups,
  serializeStrengthGoals,
  serializeTrainingMaxes,
  splitLiftRecordsForImport,
} from '@lifting-logbook/core/csv';
import type { ComplexComponent, ComplexInterval } from '@lifting-logbook/types';
import { readStoredEquipment } from '@lifting-logbook/types/values';
import { UserDataRows } from '../ports/IUserDataExportRepository';
import { MAX_IMPORT_ROWS } from '../programs/import-file.util';
import { withStatuses } from './lift-record-export';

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
 * supersets and circuits beside the complexes (#1742). A program with day groups gets a
 * `day-groups.csv` beside its spec, which names their days; import it after the spec (#1845).
 * `equipment.csv` is the lifter's equipment, and is left out when they have saved no list, since
 * importing one would save it (#2287).
 */
export function buildExportFiles(rows: UserDataRows, now: Date): Record<string, string> {
  return Object.fromEntries(planExportFiles(rows, now).map(([path, pieces]) => [path, [...pieces()].join('')]));
}

/** Rows serialized per piece: big enough to stay cheap, small enough that no piece stalls the loop. */
const ROWS_PER_PIECE = 1_000;

/** A file's text as pieces whose concatenation is the whole file, made one at a time. */
type Pieces = () => Iterable<string>;

/** `serializeRows` over `rows` in slices, so the file's text is never one piece. Header first. */
function* rowPieces<R>(rows: readonly R[], serializeRows: (rows: readonly R[]) => string): Generator<string> {
  const header = serializeRows([]);
  yield header;
  for (let i = 0; i < rows.length; i += ROWS_PER_PIECE) {
    // Each slice repeats the header, and rows are joined by `\n`, so drop the header and keep that join.
    yield serializeRows(rows.slice(i, i + ROWS_PER_PIECE)).slice(header.length);
  }
}

/** `JSON.stringify(value)` in pieces: a table's rows are stringified a slice at a time. */
function* jsonPieces(value: unknown): Generator<string> {
  if (!Array.isArray(value) || value.length <= ROWS_PER_PIECE) {
    yield JSON.stringify(value);
    return;
  }
  yield '[';
  for (let i = 0; i < value.length; i += ROWS_PER_PIECE) {
    const body = JSON.stringify(value.slice(i, i + ROWS_PER_PIECE)).slice(1, -1);
    yield i === 0 ? body : `,${body}`;
  }
  yield ']';
}

/**
 * The archive's files as lazy pieces, so a zip can take them one piece at a time and the whole
 * archive's text is never in memory at once (#1188). `buildExportFiles` joins them.
 */
export function planExportFiles(rows: UserDataRows, now: Date): [path: string, pieces: Pieces][] {
  const names = new Map(rows.customLifts.map((lift) => [lift.id, lift.name]));
  // A row whose lift isn't a custom one is kept as it is, not copied: most are, and a long history is
  // many rows (#1188).
  const named = <R extends { lift: string }>(row: R): R => {
    const name = names.get(row.lift);
    return name === undefined ? row : { ...row, lift: name };
  };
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
  // Written only by the program-day group repository: an offset and a list of members.
  const dayGroupsFor = (program: string): DayGroupExportRow[] =>
    rows.programDayGroups
      .filter((g) => g['program'] === program)
      .map((g) => ({
        offset: Number(g['offset']),
        lifts: (Array.isArray(g['lifts']) ? (g['lifts'] as { lift: string; occurrence?: number }[]) : []).map((m) => ({
          ...m,
          lift: names.get(m.lift) ?? m.lift,
        })),
      }));
  const writeDayGroups = (path: string, program: string) => {
    const groups = dayGroupsFor(program);
    if (groups.length > 0) text(path, () => serializeDayGroups(groups));
  };

  // Split first and add each set's status as its slice is written: the split ignores status, and a
  // copy of every set up front is what a long history can't afford (#1188).
  const parts = splitLiftRecordsForImport(rows.liftRecords.map(named), MAX_IMPORT_ROWS);
  const serializeWithStatus = (slice: readonly LiftRecordExportRow[]) =>
    serializeLiftRecords(withStatuses(slice, rows.macrocycles));
  const files: [string, Pieces][] = [];
  const text = (path: string, make: () => string) => files.push([path, () => [make()]]);
  if (parts.length > 1) {
    parts.forEach((part, i) => {
      files.push([`lift-records-part-${i + 1}.csv`, () => rowPieces(part, serializeWithStatus)]);
    });
  } else {
    files.push(['lift-records.csv', () => rowPieces(parts[0] ?? [], serializeWithStatus)]);
  }

  const programs = [
    ...new Set([
      ...rows.trainingMaxes.map((m) => m.program),
      ...rows.strengthGoals.map((g) => g.program),
      ...rows.customPrograms.filter((p) => p.specs.length > 0).map((p) => p.id),
      ...rows.programDayGroups.map((g) => String(g['program'])),
    ]),
  ].sort();
  // With no saved setting the app treats this default as active (apps/web/lib/active-program.ts),
  // so it leads here too when it holds anything.
  const defaultProgram = process.env.DEFAULT_PROGRAM ?? '5-3-1';
  const rootProgram =
    rows.userSettings?.activeProgram ?? (programs.includes(defaultProgram) ? defaultProgram : programs[0]);

  text('training-maxes.csv', () => serializeTrainingMaxes(rootProgram ? maxesFor(rootProgram) : []));
  text('strength-goals.csv', () => serializeStrengthGoals(rootProgram ? goalsFor(rootProgram) : [], now));
  text('program-spec.csv', () => serializeProgramSpec(rootProgram ? specsFor(rootProgram) : []));
  if (rootProgram) writeDayGroups('day-groups.csv', rootProgram);

  const folders = new Set<string>();
  for (const program of programs.filter((p) => p !== rootProgram)) {
    const folder = uniqueFolder(program, rows, folders);
    if (maxesFor(program).length > 0) {
      text(`${folder}/training-maxes.csv`, () => serializeTrainingMaxes(maxesFor(program)));
    }
    if (goalsFor(program).length > 0) {
      text(`${folder}/strength-goals.csv`, () => serializeStrengthGoals(goalsFor(program), now));
    }
    if (specsFor(program).length > 0) {
      text(`${folder}/program-spec.csv`, () => serializeProgramSpec(specsFor(program)));
    }
    writeDayGroups(`${folder}/day-groups.csv`, program);
  }

  // Live lifts only: importing the file must not bring back a lift the lifter deleted (#1293).
  text('custom-lifts.csv', () => serializeCustomLifts(rows.customLifts.filter((lift) => !lift.archivedAt)));
  text('complexes.csv', () =>
    serializeComplexes(complexes.map((c) => ({ ...c, components: c.components.map(named) }))),
  );
  text('groups.csv', () =>
    serializeSavedGroups(
      rows.savedGroups.map((row) => ({
        name: String(row['name']),
        // Written only by the saved-group repository, as a list of lifts.
        lifts: (Array.isArray(row['lifts']) ? row['lifts'] : []).map(
          (lift) => names.get(String(lift)) ?? String(lift),
        ),
      })),
    ),
  );

  const equipment = readStoredEquipment(rows.userSettings?.equipment);
  if (equipment !== null) text('equipment.csv', () => serializeEquipment(equipment));

  files.push([
    'logbook.json',
    function* () {
      yield `{"schemaVersion":${LOGBOOK_SCHEMA_VERSION},"exportedAt":${JSON.stringify(now.toISOString())},"tables":{`;
      let first = true;
      for (const [table, value] of Object.entries(rows)) {
        if (value === undefined) continue; // as JSON.stringify drops it
        yield `${first ? '' : ','}${JSON.stringify(table)}:`;
        first = false;
        yield* jsonPieces(value);
      }
      yield '}}';
    },
  ]);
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

/** Lets timers, and other requests, run between two pieces of serializing. */
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Compresses a file a piece at a time, on the event loop with it yielded between pieces. Workers
 * (`AsyncZipDeflate`) cost about 100 MB at peak on a 200,000-row export, and a piece takes only a
 * few milliseconds to compress, so the longest stall is the piece's. The archive's text is never
 * held whole either (#1188).
 */
export async function zipExportFiles(files: Iterable<[path: string, pieces: Pieces]>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    const archive = new Zip((err, chunk, final) => {
      if (err) return reject(err);
      chunks.push(chunk);
      if (final) resolve();
    });
    void (async () => {
      for (const [path, pieces] of files) {
        await new Promise<void>((done, fail) => {
          const entry = new ZipDeflate(path);
          archive.add(entry);
          const forward = entry.ondata;
          entry.ondata = (err, chunk, final) => {
            forward.call(entry, err, chunk, final);
            if (err) fail(err);
            else if (final) done();
          };
          void (async () => {
            for (const piece of pieces()) {
              entry.push(strToU8(piece), false);
              await yieldToEventLoop();
            }
            entry.push(new Uint8Array(0), true);
          })().catch(fail);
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
