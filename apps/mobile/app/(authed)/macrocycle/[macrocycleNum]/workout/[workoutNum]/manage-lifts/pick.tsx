import { pickBody } from '@lifting-logbook/view-models/manageLifts';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../../../../../../../api';
import { LiftPicker } from '../../../../../../../components/LiftPicker';
import { LoadState } from '../../../../../../../components/LoadState';
import { Screen } from '../../../../../../../components/Screen';
import { forgetIdempotencyKey, idempotencyKeyFor } from '../../../../../../../lib/idempotencyKeys';
import { macrocycleChanged } from '../../../../../../../lib/macrocycleChanged';
import { loadLiftCatalog, type LiftCatalog } from '../../../../../../../lib/manageLifts';
import { readProgram } from '../../../../../../../lib/program';
import { useLatestRequest } from '../../../../../../../lib/useLatestRequest';

type Params = {
  macrocycleNum: string;
  workoutNum: string;
  /** The program Manage Lifts read, so the picker needn't read it again; read when a link leaves it out. */
  program?: string;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId?: string;
  action?: string;
  /** The lift being replaced, as stored, its name, and which occurrence of it (#1637). */
  replacing?: string;
  replacingName?: string;
  occurrence?: string;
};

type Load = { status: 'loading' } | { status: 'error' } | ({ status: 'loaded'; program: string } & LiftCatalog);

/** The API refusing a key whose first request is still running: the key is kept, so a retry resends under it. */
const keyInUse = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'idempotency-key-in-use';

/**
 * Add Lift, or Replace a lift, for one workout (#3168): the lift picker over the program's lifts.
 * A pick is saved at once and goes back to Manage Lifts, which says which lift was added or
 * swapped in. A failed save stays here to pick again; picking the same lift again, here or from
 * the picker opened again, sends the same idempotency key, so a save whose answer was lost isn't
 * stored twice (#1662).
 */
export default function PickLiftScreen() {
  const client = useApiClient();
  const router = useRouter();
  const params = useLocalSearchParams<Params>();
  const macrocycleNum = Number(params.macrocycleNum);
  const workoutNum = Number(params.workoutNum);
  const replacing =
    params.action === 'replace' && params.replacing
      ? { lift: params.replacing, occurrence: Number(params.occurrence) > 0 ? Number(params.occurrence) : undefined }
      : undefined;
  const title = replacing === undefined ? 'Add Lift' : `Replace ${params.replacingName ?? replacing.lift}`;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const requests = useLatestRequest();
  const programParam = params.program;

  const read = useCallback(() => {
    const id = requests.begin();
    setLoad({ status: 'loading' });
    (programParam ? Promise.resolve(programParam) : readProgram(client))
      .then(async (program) => ({ program, ...(await loadLiftCatalog(client, program)) }))
      .then(
        (loaded) => requests.isLatest(id) && setLoad({ status: 'loaded', ...loaded }),
        () => requests.isLatest(id) && setLoad({ status: 'error' }),
      );
  }, [client, requests, programParam]);

  useEffect(() => {
    read();
    return requests.invalidate;
  }, [read, requests]);

  const save = async (program: string, lift: string) => {
    const body = pickBody(lift, replacing);
    // The macrocycle's id stands for it where there is one, as on the web, so a retry after a renumber matches.
    const request = [program, params.macrocycleId ?? macrocycleNum, workoutNum, body];
    const key = idempotencyKeyFor(request);
    try {
      await client.upsertLiftOverride(program, macrocycleNum, workoutNum, body, params.macrocycleId, key);
    } catch (err) {
      // A failed save keeps its key for the retry, even from a picker opened again, unless the API refused the key itself.
      if (typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 422) {
        forgetIdempotencyKey(request);
      }
      throw err;
    }
    forgetIdempotencyKey(request);
    router.dismissTo({
      pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts',
      params: {
        macrocycleNum: String(macrocycleNum),
        workoutNum: String(workoutNum),
        ...(replacing === undefined ? { added: lift } : { swapped: lift }),
      },
    });
  };

  const failureMessage = (lift: string, err: unknown) => {
    if (keyInUse(err)) return `${lift} is still being saved. Try again in a moment.`;
    if (macrocycleChanged(err)) {
      return 'This workout changed since it was opened, so nothing was saved. Go back to Manage Lifts to see it as it is now.';
    }
    return writeFailureMessage(err, `Couldn’t save ${lift}. Check your connection and try again.`);
  };

  return (
    <Screen testID="pick-lift-screen" align="start">
      <Stack.Screen options={{ title }} />
      {load.status === 'loaded' ? (
        <LiftPicker
          catalog={load.catalog}
          owned={load.owned}
          onPick={(lift) => save(load.program, lift)}
          failureMessage={failureMessage}
        />
      ) : (
        <LoadState
          status={load.status}
          loadingLabel="Loading the lifts"
          errorMessage="Couldn’t load the lifts to choose from. Check your connection and try again."
          onRetry={read}
        />
      )}
    </Screen>
  );
}
