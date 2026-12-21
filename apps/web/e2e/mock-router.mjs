#!/usr/bin/env node
// Gives each Playwright worker a mock API of its own (#2657).
//
// Every test sets the mock's state with /__reset, so two workers sharing one mock replaced each
// other's state mid-test (#2607, #2602). This listens where the mock used to, starts one
// unchanged mock-api.mjs per worker the first time that worker calls, and forwards each request
// to the worker's mock. The worker is named by the X-E2E-Mock-State header, which
// e2e/fixtures.ts sets on every browser and test request and lib/api.ts passes on from the web
// server. A request without it (the warmup, a spec's beforeAll page from browser.newPage()) goes
// to a mock of its own, so nothing a test didn't name can reach a worker's state.

import { spawn } from 'node:child_process';
import { createServer, request as forward, Agent } from 'node:http';
import { fileURLToPath } from 'node:url';

const PORT = process.env.MOCK_API_PORT ? Number(process.env.MOCK_API_PORT) : 3004;
const HEADER = 'x-e2e-mock-state';
const MOCK = fileURLToPath(new URL('./mock-api.mjs', import.meta.url));
// The mocks never close an idle socket (mock-api.mjs, #2374), so pooling them is safe.
const agent = new Agent({ keepAlive: true });

/** @type {Map<string, Promise<number>>} the port of each worker's mock, once it listens */
const mocks = new Map();
const children = [];

function startMock(key) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MOCK], {
      env: { ...process.env, MOCK_API_PORT: '0' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.push(child);
    let started = false;
    child.on('error', (error) => {
      mocks.delete(key);
      reject(new Error(`mock ${key} could not start: ${error.message}`));
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      process.stdout.write(text.replace(/^\[mock-api\]/gm, `[mock-api ${key}]`));
      const port = !started && /Listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(text)?.[1];
      if (port) {
        started = true;
        resolve(Number(port));
      }
    });
    child.on('exit', (code) => {
      mocks.delete(key);
      if (!started) reject(new Error(`mock ${key} exited with code ${code} before it listened`));
      else console.error(`[mock-router] mock ${key} exited with code ${code}; the next request starts another`);
    });
  });
}

function mockFor(key) {
  if (!mocks.has(key)) mocks.set(key, startMock(key));
  return mocks.get(key);
}

const server = createServer(async (req, res) => {
  const named = req.headers[HEADER];
  const key = typeof named === 'string' && /^\d{1,3}$/.test(named) ? named : 'unnamed';
  let port;
  try {
    port = await mockFor(key);
  } catch (error) {
    res.writeHead(502, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end(`[mock-router] ${error.message}`);
    return;
  }
  const upstream = forward(
    { host: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers, agent },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  // A request the mock drops is dropped here too, so the page sees what it would have without
  // the router; a page that gives up on its request ends the mock's side as well.
  upstream.on('error', () => res.destroy());
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  req.pipe(upstream);
});

// As in mock-api.mjs (#2374): never close an idle keep-alive socket a client may be reusing.
server.keepAliveTimeout = 0;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-router] Listening on http://127.0.0.1:${server.address().port}`);
});

function stop() {
  for (const child of children) child.kill();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', () => {
  for (const child of children) child.kill();
});
