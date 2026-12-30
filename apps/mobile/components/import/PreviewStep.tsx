import { IMPORT_KIND_LABEL } from '@lifting-logbook/view-models/import';
import { View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { CountTile, ErrorList, Hint, Note, StepTitle, TileRow } from './parts';

/** What the commit would do, from the dry run of the lifter's Review choices (#1123). */
export function PreviewStep({ w }: { w: MobileImportWizard }) {
  const { plannedCommit, commitErrors } = w.state;
  const { unresolvedCount, changedCount } = w.model;
  const excludedCount = (w.model.previewBody?.deltas ?? []).filter((d) => w.state.excludedKeys.has(d.key)).length;
  const one = (n: number, single: string, many: string) => (n === 1 ? single : many);
  return (
    <View style={{ gap: 16 }}>
      <StepTitle>Preview changes</StepTitle>
      <TileRow testID="import-counts">
        {plannedCommit ? (
          <>
            <CountTile value={plannedCommit.counts.created} label="Create" />
            <CountTile value={plannedCommit.counts.updated} label="Update" />
            <CountTile value={plannedCommit.counts.skipped} label="Skip" />
            {/* Rows left out at Review, which the counts above don't include (#1948). */}
            {excludedCount > 0 ? <CountTile value={excludedCount} label="Excluded" /> : null}
          </>
        ) : null}
        {unresolvedCount > 0 ? <CountTile value={unresolvedCount} label="Unresolved" /> : null}
      </TileRow>
      {plannedCommit && excludedCount > 0 ? (
        <Hint>{`${one(excludedCount, 'The row you excluded is', `The ${excludedCount} rows you excluded are`)} left out. The counts above are the rows this import will write or skip.`}</Hint>
      ) : null}
      {unresolvedCount > 0 ? (
        <Note tone="error">
          {`This file can’t be imported until ${one(unresolvedCount, 'that row is', 'those rows are')} fixed or excluded. Go back to Review to resolve ${one(unresolvedCount, 'it', 'them')}.`}
        </Note>
      ) : null}
      {changedCount > 0 ? (
        <Hint>
          {`${changedCount} skipped ${one(changedCount, 'row differs', 'rows differ')} from the set already stored, in weight or reps. The stored ${one(changedCount, 'set stays as it is', 'sets stay as they are')}, so this import won’t apply ${one(changedCount, 'that change', 'those changes')}.`}
        </Hint>
      ) : null}
      {plannedCommit?.counts.split ? (
        <View style={{ gap: 8 }}>
          <Hint>{`Also going to ${IMPORT_KIND_LABEL[plannedCommit.counts.split.destination]}:`}</Hint>
          <TileRow testID="import-split-counts">
            <CountTile value={plannedCommit.counts.split.created} label="Create" />
            <CountTile value={plannedCommit.counts.split.updated} label="Update" />
            <CountTile value={plannedCommit.counts.split.skipped} label="Skip" />
          </TileRow>
        </View>
      ) : null}
      {commitErrors ? (
        <ErrorList
          title={plannedCommit ? 'The import failed:' : 'This file can’t be imported yet:'}
          errors={commitErrors.errors}
          total={commitErrors.errorTotal}
          testID="import-commit-errors"
        />
      ) : null}
    </View>
  );
}
