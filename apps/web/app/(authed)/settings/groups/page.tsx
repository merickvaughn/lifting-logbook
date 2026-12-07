import { fetchBarbellComplexes, fetchCustomLifts, fetchSavedGroups } from '@/lib/api';
import ComplexesEditor from './ComplexesEditor';
import SavedGroupsEditor from './SavedGroupsEditor';

/** Settings → Groups (#1742): the lifter's complexes and their saved supersets and circuits. */
export default async function GroupsPage() {
  const [complexes, savedGroups, customLifts] = await Promise.all([
    fetchBarbellComplexes(),
    fetchSavedGroups(),
    // Custom lifts only widen the lift choices, so the page still renders with the catalog's
    // when they can't be read.
    // fallback-covered-by: apps/web/app/(authed)/settings/groups/page.test.tsx
    fetchCustomLifts().catch((err: unknown) => {
      console.error('[GroupsPage] custom lifts fetch failed, offering catalog lifts only', err);
      return [];
    }),
  ]);
  const lifts = customLifts.map(({ id, name }) => ({ id, name }));
  return (
    <>
      <ComplexesEditor initialComplexes={complexes} customLifts={lifts} />
      <SavedGroupsEditor initialGroups={savedGroups} customLifts={lifts} />
    </>
  );
}
