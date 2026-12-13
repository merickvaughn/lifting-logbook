import { ArgumentsHost, HttpException } from '@nestjs/common';
import { GoogleSheetError, type GoogleSheetErrorStatus } from '../../ports/errors';
import { GoogleSheetErrorFilter } from './google-sheet-error.filter';

function capture(err: GoogleSheetError) {
  const send = jest.fn();
  const status = jest.fn().mockReturnValue({ send });
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  new GoogleSheetErrorFilter().catch(err, host);
  return { status: status.mock.calls[0]?.[0], body: send.mock.calls[0]?.[0] };
}

describe('GoogleSheetErrorFilter (#1720)', () => {
  // The response each status's error replaced: the HttpException the services built themselves.
  it.each<GoogleSheetErrorStatus>([400, 403, 404, 409, 502, 503])('sends %i with the body the HttpException sent', (code) => {
    const before = new HttpException({ statusCode: code, error: 'google-sheet-not-linked', message: 'No Google Sheet is linked.' }, code);
    const { status, body } = capture(new GoogleSheetError(code, 'google-sheet-not-linked', 'No Google Sheet is linked.'));
    expect(status).toBe(before.getStatus());
    expect(body).toEqual(before.getResponse());
  });
});
