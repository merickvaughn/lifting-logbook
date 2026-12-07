import fs from 'node:fs';
import { describeDrift, SPEC_PATH } from './generate-openapi';

type Doc = {
  paths: Record<string, Record<string, { operationId: string; parameters?: { in: string; name: string }[]; responses: Record<string, unknown> }>>;
  components: Record<string, Record<string, unknown>>;
};

/**
 * Structural checks on the committed spec, apps/api/openapi/v1.json. CI's drift check
 * (`npm run openapi:check`) proves it matches the code; these prove it is a usable document.
 */
describe('committed OpenAPI document', () => {
  const doc = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8')) as Doc;
  const operations = Object.entries(doc.paths).flatMap(([route, item]) =>
    Object.entries(item).map(([method, op]) => ({ route, method, op })),
  );

  it('lists routes', () => {
    expect(operations.length).toBeGreaterThan(100);
  });

  it('resolves every $ref to a component', () => {
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"#\/components\/(\w+)\/(\w+)"/g)];
    expect(refs.length).toBeGreaterThan(0);
    const missing = refs.filter(([, section = '', name = '']) => !doc.components[section]?.[name]).map(([ref]) => ref);
    expect(missing).toEqual([]);
  });

  it('gives every operation a unique id and one success response', () => {
    const ids = operations.map(({ op }) => op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const noSuccess = operations.filter(({ op }) => Object.keys(op.responses).filter((c) => /^2\d\d$/.test(c)).length !== 1);
    expect(noSuccess.map(({ method, route }) => `${method} ${route}`)).toEqual([]);
  });

  it('declares every path parameter', () => {
    const undeclared = operations.flatMap(({ route, method, op }) =>
      [...route.matchAll(/\{(\w+)\}/g)]
        .filter(([, name]) => !op.parameters?.some((p) => p.in === 'path' && p.name === name))
        .map(([, name]) => `${method} ${route}: ${name}`),
    );
    expect(undeclared).toEqual([]);
  });

  it('lists versioned routes under /v1 only, beside the version-neutral probes and webhook', () => {
    const unversioned = Object.keys(doc.paths).filter((route) => !route.startsWith('/v1/'));
    expect(unversioned.sort()).toEqual(['/health', '/internal/supplement-sheet-mirror', '/readyz', '/version']);
  });
});

describe('describeDrift', () => {
  const doc = (paths: object, schemas: object) => JSON.stringify({ paths, components: { schemas } });

  it('names the paths and schemas that were added, removed or changed', () => {
    const committed = doc({ '/v1/a': { get: 1 }, '/v1/b': { get: 1 } }, { A: { type: 'string' } });
    const generated = doc({ '/v1/a': { get: 2 }, '/v1/c': { get: 1 } }, { A: { type: 'number' }, B: {} });
    expect(describeDrift(committed, generated)).toEqual([
      'path /v1/a: changed',
      'path /v1/b: removed',
      'path /v1/c: added',
      'schema A: changed',
      'schema B: added',
    ]);
  });

  it('reports a missing or unreadable committed file', () => {
    expect(describeDrift('', doc({}, {}))).toEqual(['The file is missing.']);
    expect(describeDrift('{', doc({}, {}))).toEqual(['The committed file is not valid JSON.']);
  });
});
