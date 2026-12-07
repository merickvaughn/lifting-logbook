import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  InvalidRequestError,
  RecordNotFoundError,
  RequestConflictError,
  RequestError,
  RequestUnavailableError,
} from '../../ports/errors';
import { RequestErrorFilter, isClientError } from './request-error.filter';

function capture(err: RequestError) {
  const send = jest.fn();
  const status = jest.fn().mockReturnValue({ send });
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  new RequestErrorFilter().catch(err, host);
  return { status: status.mock.calls[0]?.[0], body: send.mock.calls[0]?.[0] };
}

describe('RequestErrorFilter (#1667)', () => {
  // The body each error replaced: what Nest's own exception sent for the same message.
  it.each<[RequestError, HttpException]>([
    [new InvalidRequestError('bad'), new BadRequestException('bad')],
    [new RecordNotFoundError('gone'), new NotFoundException('gone')],
    [new RequestConflictError('taken'), new ConflictException('taken')],
    [new RequestUnavailableError('later'), new ServiceUnavailableException('later')],
  ])('sends %p as Nest sent its uncoded exception', (err, nest) => {
    const { status, body } = capture(err);
    expect(status).toBe(nest.getStatus());
    expect(body).toEqual(nest.getResponse());
  });

  it('counts 4xx errors from both hierarchies as client errors, and no 5xx', () => {
    expect([
      new InvalidRequestError('bad'),
      new RequestConflictError('taken'),
      new NotFoundException('gone'),
      new RequestUnavailableError('later'),
      new ServiceUnavailableException('later'),
      new Error('boom'),
    ].map(isClientError)).toEqual([true, true, true, false, false, false]);
  });

  it('names each error by its own class, a subclass included', () => {
    class SpecificRefusal extends InvalidRequestError {}
    expect(new RecordNotFoundError('gone').name).toBe('RecordNotFoundError');
    expect(new SpecificRefusal('no').name).toBe('SpecificRefusal');
  });

  it('adds the code and the extra fields of a coded error', () => {
    const { status, body } = capture(
      new RequestConflictError('moved', { code: 'macrocycle-moved', fields: { macrocycleNum: 3 } }),
    );
    expect(status).toBe(409);
    expect(body).toEqual({ statusCode: 409, error: 'Conflict', message: 'moved', code: 'macrocycle-moved', macrocycleNum: 3 });
  });

  it('never sends the cause', () => {
    const { body } = capture(new RequestUnavailableError('later', { cause: new Error('db down') }));
    expect(body).toEqual({ statusCode: 503, error: 'Service Unavailable', message: 'later' });
  });

  it("doesn't let a field replace the status, reason or message", () => {
    const { body } = capture(new InvalidRequestError('bad', { fields: { statusCode: 200, message: 'ok' } }));
    expect(body).toEqual({ statusCode: 400, error: 'Bad Request', message: 'bad' });
  });
});
