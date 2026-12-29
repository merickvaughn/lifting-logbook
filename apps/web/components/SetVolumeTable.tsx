import type { VolumeRowOrder } from '@lifting-logbook/core';
import { volumeTableView, type VolumeTableColumn } from '@lifting-logbook/view-models/volume';
import styles from './SetVolumeTable.module.css';

export { weekColumns, type VolumeTableColumn } from '@lifting-logbook/view-models/volume';

interface Props {
  caption: string;
  /** Heading of the row-label column, such as "Muscle" or "Pattern". */
  rowHeader: string;
  order: VolumeRowOrder;
  columns: readonly VolumeTableColumn[];
}

/**
 * Weekly working sets as a table: a row per muscle group or movement pattern and a column per
 * breakdown (weeks, or Planned and Done). `volumeTableView`, shared with the phone (#3241),
 * orders the rows, joins keys across columns and words the cells. Lifts no row counts are listed
 * under "No muscle assigned, so not in the totals above" (or "No pattern …") rather than dropped.
 */
export default function SetVolumeTable({ caption, rowHeader, order, columns }: Props) {
  const table = volumeTableView(caption, rowHeader, order, columns);

  if (table.empty !== null) {
    return <p className={styles.empty}>{table.empty}</p>;
  }

  return (
    <table className={styles.table}>
      <caption className={styles.caption}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{rowHeader}</th>
          {table.columns.map((label) => (
            <th scope="col" key={label} className={styles.number}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row) => (
          <tr key={row.key}>
            <th scope="row">{row.key}</th>
            {row.cells.map((cell, i) => (
              <td key={i} className={styles.number}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {table.uncountedHeading !== null && (
        <tfoot className={styles.uncounted}>
          <tr>
            <th scope="colgroup" colSpan={table.columns.length + 1}>
              {table.uncountedHeading}
            </th>
          </tr>
          {table.uncounted.map((lift) => (
            <tr key={lift.key}>
              <th scope="row">{lift.key}</th>
              {lift.cells.map((cell, i) => (
                <td key={i} className={styles.number}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tfoot>
      )}
    </table>
  );
}
