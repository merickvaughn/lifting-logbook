// createTestApp must not load AppModule itself (#2122). Loaded inside the function, AppModule's
// whole import graph loaded inside each spec's beforeAll and took up to 45 s of that hook's 30 s
// on a loaded Windows machine; imported at the top of create-test-app.ts, it loads while Jest
// collects the spec, which Jest doesn't time. Nothing else would fail if the lazy import came back.
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(__dirname, 'create-test-app.ts'), 'utf8');

describe('createTestApp loads AppModule at file scope (#2122)', () => {
  it('imports AppModule at the top of the file', () => {
    expect(source).toMatch(/^import \{ AppModule \} from '\.\.\/app\.module';$/m);
  });

  it('never loads a module with a dynamic import', () => {
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).not.toMatch(/\brequire\s*\(/);
  });
});
