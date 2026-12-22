import { Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  PrismaClientKnownRequestError,
  PrismaClientUnknownRequestError,
  PrismaClientValidationError,
} from '@prisma/client/runtime/library';
import { RlsContextService } from '../adapters/prisma/rls-context.service';
import { requestErrorBody } from '../common/filters/request-error.filter';
import { AuthUser } from '../ports/auth';
import { RequestConflictError, RequestUnavailableError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { SnapshotsController, TRAINING_DATA_TX_TIMEOUT_MS } from './snapshots.controller';
import { DATA_CHANGED, dataChanged } from './training-data.service';

const FAILURE_LOG = 'Training data action failed (#1309)';
const USER: AuthUser = { id: 'snapshots-controller-spec', email: 'spec@example.com', provider: 'dev' };
const prismaError = (code: string, dbCode?: string) =>
  new PrismaClientKnownRequestError('Unique constraint failed on notes "row contents"', {
    code,
    clientVersion: '5.22.0',
    meta: dbCode === undefined ? { target: ['userId'] } : { code: dbCode, message: 'row contents' },
  });

/** A Postgres error Prisma 5 has no code for, in the text it gives one (copied from a real deadlock, #2407). */
const unknownError = (dbCode: string) =>
  new PrismaClientUnknownRequestError(
    'Error occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: ' +
      `QueryError(PostgresError { code: "${dbCode}", message: "row contents", severity: "ERROR", detail: None, column: None, hint: None }), transient: false })`,
    { clientVersion: '5.22.0' },
  );

/** The controller with a user context that fails with `failure`, and the error log it writes. */
function failingWith(failure: unknown) {
  const withUserContext = jest.fn().mockRejectedValue(failure);
  const controller = new SnapshotsController({} as IRepositoryFactory, { withUserContext } as unknown as RlsContextService);
  const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  return { controller, withUserContext, logged };
}

describe('SnapshotsController failures (#1309)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('runs clear, restore and a download at the default level, READ COMMITTED, with the long timeout', async () => {
    const { controller, withUserContext } = failingWith(prismaError('P2034'));

    await expect(controller.clear(USER, { counts: {} as never })).rejects.toBeInstanceOf(RequestConflictError);
    await expect(controller.restore(USER, 'id')).rejects.toBeInstanceOf(RequestConflictError);
    await expect(controller.liftRecordParts(USER, 'id')).rejects.toBeInstanceOf(RequestConflictError);

    // A REPEATABLE READ snapshot would be fixed before the macrocycle lock's wait, and miss what
    // the writes it waited for added.
    expect(withUserContext.mock.calls.map((call) => call.slice(1))).toEqual([
      [TRAINING_DATA_TX_TIMEOUT_MS],
      [TRAINING_DATA_TX_TIMEOUT_MS],
      [TRAINING_DATA_TX_TIMEOUT_MS],
    ]);
  });

  it.each([
    ['P2034', undefined],
    ['P2003', undefined],
    ['P2010', '40P01'],
    ['P2010', '40001'],
  ])('turns %s %s, a write committed alongside, into a 409 that says nothing changed', async (code, dbCode) => {
    const { controller, logged } = failingWith(prismaError(code, dbCode));

    const err = await controller.restore(USER, 'id').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(RequestConflictError);
    // Names the other write and says this restore did nothing, with no "changed" meaning both (#2409).
    expect(requestErrorBody(err as RequestConflictError)).toMatchObject({
      statusCode: 409,
      code: DATA_CHANGED,
      message:
        'Another change to your training data was being saved at the same moment, so this restore did nothing. Please try again.',
    });
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ code, reason: DATA_CHANGED, ...(dbCode ? { dbCode } : {}) }),
      FAILURE_LOG,
    );
  });

  it('turns a client query’s deadlock, which Prisma gives no code, into the same 409 (#2407)', async () => {
    const { controller, logged } = failingWith(unknownError('40P01'));

    const err = await controller.restore(USER, 'id').catch((e: unknown) => e);

    expect(requestErrorBody(err as RequestConflictError)).toMatchObject({ statusCode: 409, code: DATA_CHANGED });
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'PrismaClientUnknownRequestError', dbCode: '40P01', reason: DATA_CHANGED }),
      FAILURE_LOG,
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain('row contents');
  });

  it('leaves another client-query failure with no Prisma code a 500, and logs its Postgres code', async () => {
    const failure = unknownError('53300');
    const { controller, logged } = failingWith(failure);

    await expect(controller.restore(USER, 'id')).rejects.toBe(failure);
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ dbCode: '53300' }), FAILURE_LOG);
    expect(logged.mock.calls[0]?.[0]).not.toHaveProperty('reason');
  });

  it('leaves another raw-query failure a 500, and logs its code but not its message', async () => {
    const failure = prismaError('P2010', '23505');
    const { controller, logged } = failingWith(failure);

    await expect(controller.restore(USER, 'id')).rejects.toBe(failure);
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ code: 'P2010', dbCode: '23505' }), FAILURE_LOG);
    expect(logged.mock.calls[0]?.[0]).not.toHaveProperty('reason');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('row contents');
  });

  it('logs a data-changed 409 the service raised as it logs the ones Postgres reports, and not a counts-changed one', async () => {
    const changed = dataChanged('clear');
    const { controller, logged } = failingWith(changed);

    await expect(controller.clear(USER, { counts: {} as never })).rejects.toBe(changed);
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ action: 'clear', reason: DATA_CHANGED }), FAILURE_LOG);

    logged.mockClear();
    const countsChanged = new RequestConflictError('The counts changed', { code: 'counts-changed' });
    await expect(failingWith(countsChanged).controller.clear(USER, { counts: {} as never })).rejects.toBe(countsChanged);
    expect(logged).not.toHaveBeenCalled();
  });

  it('turns a timeout into a 503, logged as a failure but not a collision', async () => {
    const { controller, logged } = failingWith(prismaError('P2028'));

    await expect(controller.restore(USER, 'id')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ code: 'P2028' }), FAILURE_LOG);
    expect(logged.mock.calls[0]?.[0]).not.toHaveProperty('reason');
  });

  it('logs a failed save’s cause with its Prisma code, and never a Prisma message, which can quote rows', async () => {
    const wrapped = new RequestUnavailableError('Your data couldn’t be backed up', { cause: prismaError('P2002') });
    const { controller, logged } = failingWith(wrapped);

    await expect(controller.clear(USER, { counts: {} as never })).rejects.toBe(wrapped);

    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'clear', error: 'PrismaClientKnownRequestError', code: 'P2002', target: ['userId'] }),
      FAILURE_LOG,
    );
    expect(logged.mock.calls[0]?.[0]).not.toHaveProperty('reason');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('row contents');
  });

  it('leaves out the message of a Prisma error with no code', async () => {
    const { controller, logged } = failingWith(new PrismaClientValidationError('Argument notes: "row contents"', { clientVersion: '5.22.0' }));

    await expect(controller.restore(USER, 'id')).rejects.toBeInstanceOf(PrismaClientValidationError);

    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ error: 'PrismaClientValidationError' }), expect.any(String));
    expect(JSON.stringify(logged.mock.calls)).not.toContain('row contents');
  });
});
