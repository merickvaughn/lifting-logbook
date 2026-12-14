import { CsvError, parse } from 'csv-parse/sync';
import { SpreadsheetCell } from '../../models';

/**
 * The text isn't valid CSV: a row with a different number of cells from the first row, or a
 * quote that isn't closed. The message names the line, for a client to show the lifter (#1497).
 */
export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvParseError';
  }
}

const PARSE_OPTIONS = { skip_empty_lines: true };

/**
 * Parses a raw CSV string into a 2D array of SpreadsheetCells.
 * The first row is treated as the header row (same convention as parseLiftRecords).
 *
 * `delimiter` reads tab-separated text (a spreadsheet copy); `bom` drops a leading byte-order mark,
 * as the supplement export writes one, and `relaxColumnCount` accepts a row shorter or longer than
 * the first, as a hand-edited copy can be (#2216).
 *
 * @throws CsvParseError when the text isn't valid CSV.
 */
export function parseCsvText(
  text: string,
  { relaxColumnCount, ...options }: { delimiter?: string; bom?: boolean; relaxColumnCount?: boolean } = {},
): SpreadsheetCell[][] {
  try {
    return parse(text, { ...PARSE_OPTIONS, ...options, ...(relaxColumnCount ? { relax_column_count: true } : {}) }) as SpreadsheetCell[][];
  } catch (err) {
    if (!(err instanceof CsvError)) throw err;
    if (err.code === 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH') {
      // The error doesn't carry the expected count, so read it off the first row. csv-parse
      // sets `lines` and `record` on this error but types its context fields as unknown.
      const [first = []] = parse(text, { ...PARSE_OPTIONS, ...options, to: 1 }) as string[][];
      const got = (err.record as string[] | undefined)?.length ?? 0;
      throw new CsvParseError(
        `Line ${String(err.lines)} has ${got} cells, but the first row has ${first.length}. ` +
          'Every row of the file needs the same number of cells.',
      );
    }
    throw new CsvParseError(`The file isn't valid CSV: ${err.message}`);
  }
}
