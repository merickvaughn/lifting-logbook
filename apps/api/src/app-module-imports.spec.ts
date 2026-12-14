// AppModule's imports must not load the OpenTelemetry SDK (#2006). otel.ts imports the SDK and
// every auto-instrumentation package, and main.ts imports it on its own before anything else. When
// the health controller imported a helper from otel.ts, every API spec that boots the app loaded
// the whole SDK too: several seconds per spec file on Windows, enough to push a beforeAll past
// its timeout under a loaded run.
//
// This walks the source files statically rather than loading AppModule, which would cost the
// seconds this test is guarding.
import { existsSync, readFileSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';

const SRC = __dirname;
const ENTRY = join(SRC, 'app.module.ts');
const OTEL_SDK_PACKAGES = /^@opentelemetry\/(sdk-node|auto-instrumentations-node)$/;

// `from '…'`, `import '…'`, `import('…')` and `require('…')`, in either quote style.
const SPECIFIER = /(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;

function resolveRelative(fromFile: string, specifier: string): string | undefined {
  const base = resolve(dirname(fromFile), specifier);
  return [`${base}.ts`, join(base, 'index.ts')].find(existsSync);
}

/** Every source file AppModule reaches, each mapped to the file that first imported it. */
function importGraph(entry: string): { files: Map<string, string | undefined>; packages: Map<string, string> } {
  const files = new Map<string, string | undefined>([[entry, undefined]]);
  const packages = new Map<string, string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      if (!specifier) continue;
      if (!specifier.startsWith('.')) {
        if (!packages.has(specifier)) packages.set(specifier, file);
        continue;
      }
      const target = resolveRelative(file, specifier);
      if (target && !files.has(target)) {
        files.set(target, file);
        queue.push(target);
      }
    }
  }
  return { files, packages };
}

/** The chain of imports from AppModule to `file`, for a readable failure. */
function chain(files: Map<string, string | undefined>, file: string): string {
  const path: string[] = [];
  for (let at: string | undefined = file; at; at = files.get(at)) path.unshift(relative(SRC, at));
  return path.join(' -> ');
}

describe("AppModule's imports (#2006)", () => {
  const { files, packages } = importGraph(ENTRY);

  it('reach the feature modules, so the walk is following imports', () => {
    expect(files.size).toBeGreaterThan(100);
    expect(files.has(join(SRC, 'health', 'health.controller.ts'))).toBe(true);
  });

  it('do not include otel.ts', () => {
    const otel = join(SRC, 'otel.ts');
    expect(files.has(otel) ? chain(files, otel) : 'not imported').toBe('not imported');
  });

  it('do not import the OpenTelemetry SDK packages', () => {
    const found = [...packages].filter(([name]) => OTEL_SDK_PACKAGES.test(name));
    expect(found.map(([name, file]) => `${name} from ${chain(files, file)}`)).toEqual([]);
  });
});
