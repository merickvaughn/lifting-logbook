import path from 'node:path';
import { scanControllers, type ControllerScan } from './scan-controllers';

const TSCONFIG = path.resolve(__dirname, '../../tsconfig.typecheck.json');
const fixture = (name: string) => path.join(__dirname, 'fixtures', 'scan', name);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

// Each scan builds a TypeScript program over apps/api, which takes several seconds.
jest.setTimeout(120_000);

describe('scanControllers', () => {
  let scan: ControllerScan;
  const route = (key: string) => {
    const found = scan.routes.get(key);
    if (!found) throw new Error(`no route ${key}; scanned ${[...scan.routes.keys()].join(', ')}`);
    return found;
  };

  beforeAll(() => {
    scan = scanControllers(fixture('valid'), TSCONFIG);
  });

  it('reads a JSON body and a header named by a constant', () => {
    expect(route('ThingsController.create')).toEqual({
      params: [{ in: 'header', name: 'x-thing-version', required: false, schema: { type: 'string' } }],
      body: { contentType: 'application/json', schema: ref('CreateThingDto') },
      response: { kind: 'json', schema: ref('Thing') },
      isPublic: false,
    });
    expect(scan.registry.components.CreateThingDto).toEqual({
      type: 'object',
      properties: { name: { type: 'string' }, count: { type: 'number' } },
      required: ['name'],
    });
  });

  it('expands a @Query() DTO into one parameter per property', () => {
    expect(route('ThingsController.list').params).toEqual([
      { in: 'query', name: 'page', required: false, schema: { type: 'number' } },
      { in: 'query', name: 'sort', required: true, schema: { type: 'string', enum: ['asc', 'desc'] } },
      { in: 'query', name: 'tag', required: false, schema: { type: 'string' } },
    ]);
  });

  it('takes a streamed file’s content type, without parameters, from new StreamableFile', () => {
    const exported = route('ThingsController.export');
    expect(exported.params).toEqual([{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }]);
    expect(exported.response).toEqual({ kind: 'file', contentType: 'text/csv' });
  });

  it('describes a @Req() upload as multipart, with text fields only for the form reader', () => {
    const file = { type: 'string', format: 'binary' };
    expect(route('ThingsController.upload')).toMatchObject({
      body: { contentType: 'multipart/form-data', schema: { type: 'object', properties: { file }, required: ['file'] } },
      response: { kind: 'none' },
    });
    expect(route('ThingsController.upload').body?.schema).not.toHaveProperty('additionalProperties');
    expect(route('ThingsController.importForm').body?.schema).toMatchObject({ additionalProperties: { type: 'string' } });
  });

  it('treats @Public as no credentials, unless the route has its own guard', () => {
    expect(route('OpenController.ping').isPublic).toBe(true);
    expect(route('ThingsController.webhook').isPublic).toBe(false);
  });

  it('refuses a handler that reads @Req() without a known reader', () => {
    expect(() => scanControllers(fixture('raw-request'), TSCONFIG)).toThrow(
      /RawController\.read.*takes @Req\(\) but calls none of readUploadedCsv, readImportForm/,
    );
  });

  it('refuses a handler whose return type is unknown', () => {
    expect(() => scanControllers(fixture('returns-unknown'), TSCONFIG)).toThrow(/UnknownController\.read.*returns unknown/);
  });
});
