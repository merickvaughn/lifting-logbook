import ts from 'typescript';
import { SchemaRegistry } from './schema-registry';

/** Compiles `source` in memory and returns a registry plus a lookup for its exported types. */
function compile(source: string) {
  const fileName = 'fixture.ts';
  const options: ts.CompilerOptions = { strict: true, exactOptionalPropertyTypes: true, target: ts.ScriptTarget.ES2022, noEmit: true };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => (name === fileName ? source : readFile(name));
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version) =>
    name === fileName ? ts.createSourceFile(name, source, version) : getSourceFile(name, version);
  host.fileExists = ((exists) => (name: string) => name === fileName || exists(name))(host.fileExists.bind(host));
  const program = ts.createProgram([fileName], options, host);
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(fileName);
  if (!file) throw new Error('fixture did not compile');
  const registry = new SchemaRegistry(checker);
  const typeOf = (name: string) => {
    const symbol = checker.getSymbolAtLocation(file)?.exports?.get(ts.escapeLeadingUnderscores(name));
    if (!symbol) throw new Error(`fixture exports no ${name}`);
    return checker.getDeclaredTypeOfSymbol(symbol);
  };
  return { registry, typeOf };
}

describe('SchemaRegistry', () => {
  it('writes a named interface as a component with its required and optional properties', () => {
    const { registry, typeOf } = compile(`
      export type Unit = 'kg' | 'lb';
      export interface Entry { date: string; weight: number; unit?: Unit; note: string | null; side: 'left' | 'right' | null; at: Date }
    `);
    expect(registry.schemaOf(typeOf('Entry'))).toEqual({ $ref: '#/components/schemas/Entry' });
    expect(registry.components.Entry).toEqual({
      type: 'object',
      properties: {
        date: { type: 'string' },
        weight: { type: 'number' },
        // The optional property keeps the alias's component rather than an inlined enum.
        unit: { $ref: '#/components/schemas/Unit' },
        note: { type: 'string', nullable: true },
        // `nullable` doesn't widen an enum, so null is one of the values.
        side: { type: 'string', enum: ['left', 'right', null], nullable: true },
        at: { type: 'string', format: 'date-time' },
      },
      required: ['date', 'weight', 'note', 'side', 'at'],
    });
    expect(registry.components.Unit).toEqual({ type: 'string', enum: ['kg', 'lb'] });
  });

  it('resolves Pick, Omit and Partial to the properties TypeScript gives them', () => {
    const { registry, typeOf } = compile(`
      interface Base { a: string; b: number; c: boolean }
      export type Picked = Pick<Base, 'a' | 'b'>;
      export type Loose = Partial<Omit<Base, 'a'>>;
    `);
    registry.schemaOf(typeOf('Picked'));
    expect(registry.components.Picked).toEqual({
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'number' } },
      required: ['a', 'b'],
    });
    // TypeScript names this type after `Partial` with type arguments, so it is written inline.
    expect(registry.schemaOf(typeOf('Loose'))).toEqual({
      type: 'object',
      properties: { b: { type: 'number' }, c: { type: 'boolean' } },
    });
  });

  it('includes inherited class fields and skips methods and private fields', () => {
    const { registry, typeOf } = compile(`
      class Base { id!: string; private secret = 1; describe(): string { return this.id; } }
      export class Dto extends Base { count?: number; tags!: string[] }
    `);
    registry.schemaOf(typeOf('Dto'));
    expect(registry.components.Dto).toEqual({
      type: 'object',
      properties: { count: { type: 'number' }, tags: { type: 'array', items: { type: 'string' } }, id: { type: 'string' } },
      required: ['tags', 'id'],
    });
  });

  it('writes records, unions, nullable references and generic instantiations', () => {
    const { registry, typeOf } = compile(`
      interface Item { id: string }
      interface Page<T> { items: T[]; next: string | null }
      export interface Holder {
        byId: Record<string, Item>;
        byDay: Record<number, string>;
        either: Item | number;
        maybe: Item | null;
        flag: boolean;
        page: Page<Item>;
        pair: [string, number];
      }
    `);
    registry.schemaOf(typeOf('Holder'));
    const item = { $ref: '#/components/schemas/Item' };
    expect(registry.components.Holder).toEqual({
      type: 'object',
      properties: {
        byId: { type: 'object', additionalProperties: item },
        // JSON keys are strings, so a number index describes its values the same way.
        byDay: { type: 'object', additionalProperties: { type: 'string' } },
        // Union members are sorted, so their order can't shift with the checker's.
        either: { anyOf: [item, { type: 'number' }] },
        maybe: { allOf: [item], nullable: true },
        flag: { type: 'boolean' },
        // A generic instantiation has no single name, so it is written inline.
        page: {
          type: 'object',
          properties: { items: { type: 'array', items: item }, next: { type: 'string', nullable: true } },
          required: ['items', 'next'],
        },
        pair: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'number' }] }, minItems: 2, maxItems: 2 },
      },
      required: ['byId', 'byDay', 'either', 'maybe', 'flag', 'page', 'pair'],
    });
    expect(Object.keys(registry.components).sort()).toEqual(['Holder', 'Item']);
  });

  it('refers a self-referencing type to its own component', () => {
    const { registry, typeOf } = compile(`export interface Node { children: Node[] }`);
    registry.schemaOf(typeOf('Node'));
    expect(registry.components.Node).toEqual({
      type: 'object',
      properties: { children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } },
      required: ['children'],
    });
  });

  it('numbers a second type that shares a name rather than overwriting the first', () => {
    const { registry, typeOf } = compile(`
      export interface Thing { a: string }
      export namespace Other { export interface Thing { b: number } }
      export interface Both { first: Thing; second: Other.Thing }
    `);
    registry.schemaOf(typeOf('Both'));
    expect(registry.components.Thing).toEqual({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] });
    expect(registry.components.Thing2).toEqual({ type: 'object', properties: { b: { type: 'number' } }, required: ['b'] });
  });
});
