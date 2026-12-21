/** @jest-environment node */
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

// e2e/mock-router.mjs gives each Playwright worker a mock of its own (#2657): one worker's
// /__reset must not change what another worker's mock serves, which is how two workers broke
// each other's tests when they shared one (#2607, #2602). The router starts the mocks as child
// processes, so this starts it as one too, on a free port.

const HEADER = 'x-e2e-mock-state';
let router: ChildProcess;
let base: string;

beforeAll(async () => {
  router = spawn(process.execPath, [join(__dirname, 'mock-router.mjs')], {
    env: { ...process.env, MOCK_API_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const out = router.stdout;
  if (!out) throw new Error('mock-router was started without a stdout pipe');
  base = await new Promise<string>((resolve, reject) => {
    out.setEncoding('utf8');
    out.on('data', (text: string) => {
      const url = /\[mock-router\] Listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(text)?.[1];
      if (url) resolve(url);
    });
    router.on('exit', (code) => reject(new Error(`mock-router exited with code ${code}`)));
  });
}, 60_000);

afterAll(() => {
  router?.kill();
});

async function trainingMaxes(worker?: string): Promise<unknown[]> {
  const res = await fetch(`${base}/v1/programs/5-3-1/training-maxes`, { headers: worker ? { [HEADER]: worker } : {} });
  return (await res.json()) as unknown[];
}

it("keeps one worker's reset out of another worker's mock", async () => {
  await fetch(`${base}/__reset`, { headers: { [HEADER]: '0' } });
  await fetch(`${base}/__reset?noTrainingMaxes=true`, { headers: { [HEADER]: '1' } });

  expect(await trainingMaxes('1')).toEqual([]);
  expect((await trainingMaxes('0')).length).toBeGreaterThan(0);
}, 60_000);

it("keeps a request without the header out of every worker's mock", async () => {
  await fetch(`${base}/__reset?noTrainingMaxes=true`, { headers: { [HEADER]: '0' } });
  await fetch(`${base}/__reset?noTrainingMaxes=true`, { headers: { [HEADER]: '1' } });
  await fetch(`${base}/__reset`);

  expect(await trainingMaxes('0')).toEqual([]);
  expect(await trainingMaxes('1')).toEqual([]);
  expect((await trainingMaxes()).length).toBeGreaterThan(0);
}, 60_000);
