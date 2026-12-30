import type { ImportWizardContext } from './importWizardPorts';

/**
 * Reading what replacing would remove (#1182): all and imported history once Replace is picked,
 * and a range as the lifter sets it. A read the lifter has since moved on from is dropped.
 */
export function createOverwriteReads<F>(
  programId: string,
  { dispatch, refs, ports }: Pick<ImportWizardContext<F>, 'dispatch' | 'refs' | 'ports'>,
) {
  function loadScopeCounts() {
    const generation = ++refs.scopesGeneration.current;
    dispatch({ type: 'set', patch: { scopesRead: 'reading' } });
    void (async () => {
      try {
        const scopes = await ports.client.fetchOverwriteCounts(programId);
        if (refs.scopesGeneration.current !== generation) return;
        dispatch({ type: 'scopeCountsRead', scopes });
      } catch (e) {
        if (refs.scopesGeneration.current !== generation) return;
        ports.logError('fetchOverwriteCounts', e, { programId });
        dispatch({ type: 'set', patch: { scopesRead: 'failed' } });
      }
    })();
  }
  // A range read's state belongs to the days it read, so a failure isn't shown for days entered since.
  function loadRangeCounts(from: string, to: string) {
    const key = `${from}|${to}`;
    refs.rangeKey.current = key;
    dispatch({ type: 'set', patch: { rangeRead: { key, read: 'reading' } } });
    void (async () => {
      try {
        const range = await ports.client.fetchOverwriteRangeCounts(programId, from, to);
        if (refs.rangeKey.current !== key) return;
        dispatch({ type: 'rangeCountsRead', from, to, range });
      } catch (e) {
        if (refs.rangeKey.current !== key) return;
        ports.logError('fetchOverwriteRangeCounts', e, { programId });
        dispatch({ type: 'set', patch: { rangeRead: { key, read: 'failed' } } });
      }
    })();
  }
  return { loadScopeCounts, loadRangeCounts };
}
