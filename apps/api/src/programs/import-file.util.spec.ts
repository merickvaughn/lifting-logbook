import { BadRequestException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { readUploadedCsv } from './import-file.util';

// The interceptor reads an upload before the transaction opens, then the handler reads it again
// (#925). A body can be read only once, so the second call must get the first one's result.
describe('readUploadedCsv, read twice on one request', () => {
  function upload(file: unknown): { req: FastifyRequest; file: jest.Mock } {
    const fileFn = jest.fn(async () => file);
    return { req: { file: fileFn } as unknown as FastifyRequest, file: fileFn };
  }

  it('reads the body once and gives both callers its text', async () => {
    const { req, file } = upload({ toBuffer: async () => Buffer.from('lift,weight\nSquat,100\n'), file: { truncated: false } });

    const first = await readUploadedCsv(req);
    const second = await readUploadedCsv(req);

    expect(second).toBe(first);
    expect(first).toContain('Squat');
    expect(file).toHaveBeenCalledTimes(1);
  });

  it('gives both callers the same error when there is no file', async () => {
    const { req, file } = upload(null);

    await expect(readUploadedCsv(req)).rejects.toThrow(BadRequestException);
    await expect(readUploadedCsv(req)).rejects.toThrow('No file uploaded');
    expect(file).toHaveBeenCalledTimes(1);
  });

  it('reads each request separately', async () => {
    const a = upload({ toBuffer: async () => Buffer.from('a\n1\n'), file: { truncated: false } });
    const b = upload({ toBuffer: async () => Buffer.from('b\n2\n'), file: { truncated: false } });

    expect(await readUploadedCsv(a.req)).not.toBe(await readUploadedCsv(b.req));
  });
});
