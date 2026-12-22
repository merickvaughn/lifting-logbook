# Runbook: Playwright e2e (`apps/web`) local runs

**Triggers:** `npm run test:e2e -w @lifting-logbook/web` fails locally: a webServer that never starts or times out, a click stuck at `waiting for element to be visible, enabled and stable`, every test failing with `ECONNREFUSED`, a Finish workout test left on the workout page, a test that fails opening its page (`browserContext.newPage`), a test that only times out closing its browser (`Tearing down "context"`), a step that times out though its target is in the page snapshot, a failure that says the page lost one of the app's own files, or a cold-compile timeout
**Default severity:** N/A: local development only
**Dashboard:** N/A

The rule (run the suite before pushing UI-string changes) and the command are in [`CLAUDE.md` → apps/web Playwright E2E (local)](../../CLAUDE.md#appsweb-playwright-e2e-local). Each section below is the full story, moved from `CLAUDE.md` by [#850](https://github.com/merickvaughn/lifting-logbook/issues/850).

## Per-spec `beforeAll` warmups (the pattern before the global warmup below)

**Per-spec `beforeAll` warmups (the pattern before the global warmup below).** When a Playwright e2e spec targets a heavy App Router route that Next dev compiles on-demand (e.g. `/import`), the first cold compile on Windows local dev can exceed Playwright's default `expect` (5s) *and* per-test (30s) timeouts — the first `page.goto` dies before any assertion runs. Warm the route once in a `test.beforeAll` that navigates a throwaway page to it with generous headroom (`test.setTimeout(120_000)` plus a ~90s `goto`/`expect` timeout), so every test then runs against an already-compiled route; CI (Linux) compiles fast enough that the warmup is a no-op there. Reference implementation: [`apps/web/e2e/import.spec.ts`](../../apps/web/e2e/import.spec.ts); motivating incident [#698](https://github.com/merickvaughn/lifting-logbook/issues/698) / [PR #715](https://github.com/merickvaughn/lifting-logbook/pull/715).

## Local runs now warm every page before the first test

**Local runs now warm every page before the first test.** Per-spec warmups only covered the route a spec opens with `page.goto`. A link click into a page nothing had compiled yet still failed: its soft navigation doesn't change the URL until the compile finishes, and on a cold Windows run each `/macrocycle/1/...` page took 14–19 s, so `toHaveURL`'s 5 s ran out ([#1049](https://github.com/merickvaughn/lifting-logbook/issues/1049)). [`apps/web/e2e/warmup.global-setup.ts`](../../apps/web/e2e/warmup.global-setup.ts) runs after the webServers start and before any test. It loads every `page.tsx` under `apps/web/app` once (89–224 s on a cold `.next`, 34–82 s on a warm one; logged as `[e2e warmup] <route> -> <status> (<s>)`), then resets the mock. A route that errors is logged as `failed` and skipped rather than stopping the run. It is skipped when `CI` is set, so CI is unchanged, and when `E2E_SKIP_WARMUP=1` is set, for a quick local run of one spec against a warm `.next`: `E2E_SKIP_WARMUP=1 npx playwright test e2e/focus.spec.ts` from `apps/web`. A new page with a dynamic segment needs a value in `SEGMENT_VALUES` in [`apps/web/e2e/warmup-routes.ts`](../../apps/web/e2e/warmup-routes.ts); the warmup throws until it has one. A new spec doesn't need its own `beforeAll` warmup to pass locally. A compiled page can still render slowly under the full suite's load, so local Windows runs also raise `expect`'s timeout from 5 s to 15 s; CI keeps 5 s.

## Reading the trace of a failing local test

**Reading the trace of a failing local test.** A local run keeps a trace for each test that fails (`trace: 'retain-on-failure'` when `CI` isn't set), at `apps/web/test-results/<folder>/trace.zip`; a passing test's trace is deleted. The folder is named from the spec and test title, shortened with a hash (for example `start-workout-the-nav-stil-06e1c-ne-with-Workout-in-its-menu-chromium`), so take the exact path from the failure's `attachment #N: trace (application/zip)` line in the run output. CI is unchanged: it retries a failure once and traces the retry (`on-first-retry`). Open one from `apps/web` with `npx playwright show-trace test-results/<folder>/trace.zip`, or from the HTML report (`npx playwright show-report`), which links it on the failed test. The trace has each action's DOM snapshot before and after, the network requests, and the console, which is usually enough to tell a slow server from a re-render or a lost event. Playwright empties `test-results/` and rewrites the report at the start of every run, so copy the folder somewhere else before re-running the spec alone ([#2351](https://github.com/merickvaughn/lifting-logbook/issues/2351)).

## Troubleshooting — `Another next dev server is already running` (webServer never starts)

**Troubleshooting — `Another next dev server is already running` (webServer never starts).** Next 16 holds a lock in `apps/web/.next` while `next dev` runs, so only one dev server runs per checkout. Stopping a backgrounded `npm run dev` from Git Bash with `kill` ends the npm wrapper but leaves the real server, `next/dist/server/lib/start-server.js`, running and holding the lock. Any later `next dev` in that checkout then exits with this message, which prints the holder's PID. In an e2e run it shows as a `[WebServer]` line followed by `Error: Process from config.webServer was not able to start. Exit code: 1`, within seconds. Stop it with `taskkill //PID <pid> //T //F` from Git Bash. If the PID isn't shown, find the listener with `netstat -ano | grep LISTENING` and match the port. Playwright's own webServer shutdown kills the whole process tree, so a normal e2e run doesn't leave one behind ([#1049](https://github.com/merickvaughn/lifting-logbook/issues/1049)).

## Troubleshooting — webServer times out after 120 s

**Troubleshooting — webServer times out after 120 s.** A cold `next dev` answers its first page in about 30 s on this machine with free disk (measured 2026-11-15, Turbopack root inferred or pinned). The 292 s cold start in [#1049](https://github.com/merickvaughn/lifting-logbook/issues/1049) was seen when `C:` was nearly full, so check `df -h /c` first, as for the [disk-pressure crashes](windows-local-dev.md#windows-disk-pressure-native-crashes-under-concurrent-turbo-runs-local-only-no-code-fix) in the Windows runbook ([#974](https://github.com/merickvaughn/lifting-logbook/issues/974)), and the orphaned-server case just above.

## Troubleshooting — a click stays at `waiting for element to be visible, enabled and stable`

**Troubleshooting — a click stays at `waiting for element to be visible, enabled and stable`.** If the call log ends on that line, with no `element is not stable` or `retrying click action` after it, the element never moved. The browser stopped producing animation frames, which Playwright's stability check waits on. It isn't `page.clock`: the check runs in Playwright's utility world, where the clock doesn't reach. On 2026-11-22 two `calendar.spec.ts` clicks stalled this way while the NVIDIA driver timed out and recovered (TDRs). The next test waited 11.5 minutes, until the driver recovered ([#1425](https://github.com/merickvaughn/lifting-logbook/issues/1425)). Before debugging the page, look for those timeouts and for low memory ([#1418](https://github.com/merickvaughn/lifting-logbook/issues/1418)), in PowerShell. A query that finds none prints the error `No events were found that match the specified selection criteria`, which means the condition isn't present. If either query returns events, re-run the spec once the machine is quiet:

```powershell
Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-WerKernel/Operational'; Id=1001; StartTime=(Get-Date).AddHours(-2)} | Where-Object Message -match 'WATCHDOG'
Get-WinEvent -FilterHashtable @{LogName='System'; Id=2004; StartTime=(Get-Date).AddHours(-2)}
```

## Troubleshooting — Finish workout stays on the workout page during a loaded run

**Troubleshooting — Finish workout stays on the workout page during a loaded run.** If a spec that finishes a cycle workout fails `toHaveURL(/\/macrocycle\/1$/)` with `Received string: …/macrocycle/1/workout/1`, the page is most likely waiting on a slow server, not dropping the navigation. It has been seen only when the machine was short of memory or CPU, for example during another full `npm test`. The shared warmup has already compiled `/macrocycle/1`, so it isn't a cold compile. The cycle workout leaves with `router.push` alone (`useFinishWorkout.ts`). Its only other router calls are the background `router.refresh()` calls after writes ([#1773](https://github.com/merickvaughn/lifting-logbook/issues/1773)), which all come before Finish. That is a different order from the non-cycle Finish bug ([#2127](https://github.com/merickvaughn/lifting-logbook/issues/2127)), where a `refresh()` straight after the `push()` cancelled the navigation. [#2194](https://github.com/merickvaughn/lifting-logbook/issues/2194) slowed those refreshes and the destination page by 1.5 to 4 s with `page.route`: `main`'s code left in 15 of 16 runs, and the one that stayed came while the machine was overloaded enough that Chromium's network service crashed at launch in the run before. The spec itself passed 10 of 10 with another session's full suite running and 0.5 GB of memory free. Check memory and disk as in the [disk-pressure section](windows-local-dev.md#windows-disk-pressure-native-crashes-under-concurrent-turbo-runs-local-only-no-code-fix), then re-run the spec alone. If it fails with the machine quiet, reopen #2194 with the failing run's trace (see [Reading the trace of a failing local test](#reading-the-trace-of-a-failing-local-test)).

## Troubleshooting — a test fails in `browserContext.newPage`, before its first step

**Troubleshooting — a test fails in `browserContext.newPage`, before its first step.** On a loaded Windows machine, Chromium has most likely run out of memory. It shows as `browserContext.newPage: Target page, context or browser has been closed` (the browser died, often with `Worker teardown timeout of 30000ms exceeded.` after it) or `browserContext.newPage: Test timeout of 30000ms exceeded.` (the new page never finished opening). The test named in the failure is only the one that was starting, so don't debug it.

For the first form, Windows records the crash. `0xe0000008` is the exception Chromium raises on itself when an allocation fails ([`kOomExceptionCode` in Chromium's source](https://source.chromium.org/chromium/chromium/src/+/main:base/allocator/partition_allocator/src/partition_alloc/oom.h)). In PowerShell, look for one at the time of the failure:

```powershell
Get-WinEvent -FilterHashtable @{LogName='Application'; ProviderName='Application Error'; StartTime=(Get-Date).AddHours(-2)} | Where-Object Message -match 'chrome-headless-shell' | Format-List TimeCreated, Message
```

The second form may leave no event. Then compare the machine's committed memory with its limit:

```powershell
(Get-Counter '\Memory\Committed Bytes', '\Memory\Commit Limit').CounterSamples | ForEach-Object { '{0}: {1:N1} GB' -f $_.Path, ($_.CookedValue / 1GB) }
```

An allocation fails when committed memory reaches the limit (RAM plus the page file), even with several GB of physical memory shown as available. Windows can raise the limit by growing the page file, but not when `C:` is full, so check `df -h /c` too. Free disk space or close other work, then re-run the spec alone. If it fails with committed memory well under the limit and no crash event, it is a different problem: file it with the trace.

Evidence, from [#2373](https://github.com/merickvaughn/lifting-logbook/issues/2373) on 2026-12-14: `supplements.spec.ts` failed the first way in a run from 17:42 to 17:47, and Windows logged a `chrome-headless-shell.exe` crash with `0xe0000008` at 17:45:11. `C:` had run out of space minutes earlier in another session's run. No low-memory event (`System` log, id 2004) was logged, so its absence rules nothing out. Capping only Chromium's memory with a Windows job object, then opening pages in a loop, gave both forms: of 14 tries with 14 to 32 MB allowed above the idle browser's use, 9 hung in `newPage` for over 15 s and 5 failed because the browser had closed, two of those with the browser process itself exiting `0xe0000008`. With no cap, or 34 MB or more, all 40 pages opened. Nothing in the Playwright config, the warmup or the webServer is involved, and a retry or a longer timeout would only hide it.

## Troubleshooting — `Tearing down "context" exceeded the test timeout`

**Troubleshooting — `Tearing down "context" exceeded the test timeout`.** If this is the only failure and no assertion failed, the test itself had already passed, and the disk most likely stalled while Playwright was closing the browser context. The time didn't go to the test body: Playwright gives fixture teardown [its own timeout](https://playwright.dev/docs/test-timeouts#test-timeout), the same length as the test's. So closing the context alone took over 30 s, and the test named is only the one that was finishing. Don't debug it or raise its timeout.

A stall shows up at the close because of how a trace is saved. Playwright queues its trace files without waiting for them while the test runs, then waits for the whole queue when the context closes. Local runs trace every test, so any of them can be the one caught.

1. Open the trace (see [Reading the trace of a failing local test](#reading-the-trace-of-a-failing-local-test)). Under **After Hooks**, `Fixture "context"` takes the full 30 s, while the test's own steps took their usual few seconds.
2. Look for a disk stall at the time of the failure, in PowerShell. Volsnap event 25 says Windows dropped its shadow copies because their storage couldn't grow in time. NTFS events 147 and 157 name an operation that took over 30 s. Finding none proves nothing: the failure below had only the Volsnap event.

   ```powershell
   Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Volsnap'; Id=25} -MaxEvents 5 | Format-List TimeCreated, Message
   ```

   ```powershell
   Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-Ntfs/Operational'; Id=147,157} -MaxEvents 5 | Format-List TimeCreated, Message
   ```
3. Re-run the spec alone, once other sessions' suites have finished. If it passes, there is nothing to fix in the app or the test. Add the time of the failure to [dev-env#1702](https://github.com/brownm09/dev-env/issues/1702), which tracks what stalls the disk.
4. If it fails the same way again with no sign of a stall, it is a different problem: file it with the trace.

Turning local traces off would avoid this one message, but it would lose the trace that explains every other random failure ([#2351](https://github.com/merickvaughn/lifting-logbook/issues/2351)).

Evidence, from [#2482](https://github.com/merickvaughn/lifting-logbook/issues/2482): on 2026-12-16 `smoke.spec.ts:35` failed this way as test 63 of 99, in a run that ended at 00:40:13. Windows logged Volsnap event 25 at 00:37:55, and at 00:37:49 a different session's test on the same machine also waited over 30 s for its browser to close (dev-env#1702). The trace of the failing test was overwritten, so the match rests on those times and on a reproduction. Holding only Playwright's trace writes for 45 s gave the same message 3 times out of 3, with the test body finishing normally. With a 10 s hold, or a 45 s hold and tracing off, it passed. With nothing held it passed 20 of 20, each test taking 1.2 to 2.4 s. The reproduction also printed `browserContext.close: Test ended.`, which the original failure didn't.

## Troubleshooting — a step times out though its target is in the page snapshot

**Troubleshooting — a step times out though its target is in the page snapshot.** If the failure is `locator.fill: Test timeout of 30000ms exceeded` (or a click), its call log stops at `waiting for getByRole(…)` with no `locator resolved to` line, and the snapshot shows the element, suspect the earlier steps first. `Test timeout` is the whole test's 30 s, not the step's own limit, so the step named is only the one running when the time ran out. On a loaded machine the page loads before it can use nearly all of that. Open the trace (see [Reading the trace of a failing local test](#reading-the-trace-of-a-failing-local-test)) and read each action's duration. If the navigations took most of the 30 s and the failed step started in the last moments, the dev server or the browser was slow and neither the step nor its locator is at fault: check memory and disk as in the [disk-pressure section](windows-local-dev.md#windows-disk-pressure-native-crashes-under-concurrent-turbo-runs-local-only-no-code-fix), then re-run the spec alone. If the failed step itself ran for many seconds, it is a different problem: file it with the trace.

Evidence, from [#1781](https://github.com/merickvaughn/lifting-logbook/issues/1781): on 2026-12-06 `non-cycle-workout.spec.ts` failed this way filling **Lift**, while Docker ran the same suite on the same machine. That run kept no trace, but its snapshot shows the form with an empty **Date**, which the page fills in as soon as it has mounted, so the form had only just appeared. Holding the History page's response for 17 s and the form's for 29 s, with the browser's CPU slowed 6 times, gave the same message, the same one-line call log and a snapshot with the Lift field in it. The heading the test waits for appeared at about 30.1 s. With nothing held, the fill finished 4.3 s into the test.

## Troubleshooting — a page loses one of its requests (`net::ERR_NO_BUFFER_SPACE`)

**Troubleshooting — a page loses one of its requests (`net::ERR_NO_BUFFER_SPACE`).** A failing test prints an extra error that starts `The page lost 1 of its requests` when its page couldn't load one of the app's scripts or stylesheets, or when a request to the mock API got no answer. It names the request and the browser's reason. Read that one first. Without its stylesheet an element is drawn unstyled, without a script a control does nothing, and without the API's answer the page stays where it was and may say "Failed to fetch", so the test's own error looks like a layout or behaviour bug that isn't there.

`net::ERR_NO_BUFFER_SPACE` means Windows had no socket buffer space for the request. It is [Chromium's name](https://chromium.googlesource.com/chromium/src/+/main/net/base/net_errors_win.cc) for the Windows Sockets error [`WSAENOBUFS` (10055)](https://learn.microsoft.com/en-us/windows/win32/winsock/windows-sockets-error-codes-2), so it comes from the machine, not the app.

To see it in the trace (see [Reading the trace of a failing local test](#reading-the-trace-of-a-failing-local-test)), open the **Console** tab and look for `Failed to load resource: net::ERR_NO_BUFFER_SPACE`, which links the request. The **Network** tab lists the same request with no status.

What to do:

1. Re-run the spec alone, once other sessions' suites have finished, from the repo root: `npm run test:e2e -w @lifting-logbook/web -- <name>.spec.ts`. If it passes, there is nothing to fix in the app.
2. Check whether Windows ran out of network ports, in PowerShell. [Event 4231](https://learn.microsoft.com/en-us/troubleshoot/windows-client/networking/tcp-ip-port-exhaustion-troubleshooting) means it did for TCP, and 4266 for UDP. Windows seems to log each at most about once a day, so finding none proves nothing:

   ```powershell
   Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Tcpip'; Id=4231,4266} -MaxEvents 5 | Format-Table TimeCreated, Id
   ```
3. If it fails the same way again, see what is holding sockets. The first command counts them by state, the second by process:

   ```powershell
   Get-NetTCPConnection | Group-Object State -NoElement | Sort-Object Count -Descending
   ```

   ```powershell
   Get-NetTCPConnection | Group-Object OwningProcess -NoElement | Sort-Object Count -Descending | Select-Object -First 10
   ```

   Add the counts to [dev-env#1701](https://github.com/brownm09/dev-env/issues/1701): what uses up the ports isn't known.
4. For any other reason, such as `net::ERR_CONNECTION_REFUSED`, or `HTTP 500` on a script or stylesheet, look at `next dev`'s `[WebServer]` lines in the run output first.

Don't add a retry for this: it would hide the next real failure too.

How it works: specs import `test` and `expect` from [`apps/web/e2e/fixtures.ts`](../../apps/web/e2e/fixtures.ts), which records the app's scripts and stylesheets that fail to load or answer 400 or above, and the requests to the mock API that get no answer, and reports them only when the test has already failed. An API request that gets an answer is never listed, even an `HTTP 500`, because the mock gives error answers on purpose. It leaves out `net::ERR_ABORTED`, `net::ERR_FAILED` and `net::ERR_BLOCKED_BY_CLIENT`, which are what leaving a page or a test's own `route.abort()` gives. It watches the test's own `page` and `context`, not a page that a `beforeAll` opens with `browser.newPage()`.

Evidence, from [#2422](https://github.com/merickvaughn/lifting-logbook/issues/2422): on 2026-12-15 one of 275 tests in a full local run failed, `skip-link.spec.ts` at phone size. The skip link was on screen before Tab was pressed, because the page had lost the stylesheet that hides it. Every other request of that page load returned 200, and the spec then passed 4 of 4 alone. Several sessions were running suites at the time. About 20 minutes later the machine had only 497 sockets in `TIME_WAIT`, but Windows had logged running out of TCP ports (event 4231) at 08:56:59 that morning, 12 minutes before the failure was filed. From [#2473](https://github.com/merickvaughn/lifting-logbook/issues/2473), late the same day: `import-assign.spec.ts` waited 30 s for **Next** because its import request had failed with "Failed to fetch", and passed five times alone. No event was logged then, and the browser's reason was lost with the trace. These tests aren't what uses up the ports: two overlapping runs peaked at 1,243 of the 16,384.

From [#2686](https://github.com/merickvaughn/lifting-logbook/issues/2686), 2026-12-21: a full two-worker run failed 1 of 444 with `page.goto: net::ERR_NO_BUFFER_SPACE`, and a one-worker run on a branch without the per-worker mock router failed the same way, so neither the router nor a second worker causes it. Sampled every second on ANGSTROM-B, the TCP sockets in use peaked at:

| # | Run | Result | Peak sockets | Of them in `TIME_WAIT` |
|---|---|---|---|---|
| 1 | Full suite, one worker, without the router | 451 passed (9.7m) | 1,257 | 1,065 |
| 2 | Full suite, one worker, with the router | 451 passed (8.2m) | 1,328 | 1,168 |
| 3 | Full suite, two workers, three runs in a row | 451 passed each (6.9m, 5.7m, 6.9m) | 1,513, 2,016, 1,657 | 1,303, 1,806, 1,454 |
| 4 | Full unit suite (`npm test` from the repo root), and 150 s after it | 15 of 15 tasks | 1,903 | 1,742 |

The router adds about 100 sockets in `TIME_WAIT` to a run (row 2 against row 1), and the highest peak, 2,016, is about a seventh of the roughly 14,800 ports Windows leaves free. So this can't be prevented from the repo: what uses up the ports is something else on the machine, tracked in [dev-env#1701](https://github.com/brownm09/dev-env/issues/1701). Windows logged TCP port exhaustion (event 4231) on 11 of the 14 days before 2026-12-21, and UDP port exhaustion (event 4266) as well.

## Running on more than one worker (`--workers=N`)

The suite runs on one worker by default. `--workers=N` is safe and nothing refuses it, because each worker has a mock API of its own: `npx playwright test e2e/calendar.spec.ts e2e/focus.spec.ts --workers=2` from `apps/web`. Two workers is the count that was tested; more can still help, since `fullyParallel` spreads a file's tests across workers, but all workers share one `next dev`, so gains shrink as you add them.

**In a spec**, reach the mock through the test's own `request`, `page` or `context`, at the URL the config gives every spec:

```ts
import { test, expect } from './fixtures';
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test('…', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withGroups=true`);
  await page.goto('/macrocycle/1/workout/1');
});
```

The test's `request`, `page` and `context` carry the header that names the worker's mock. A plain `fetch`, or a page from `browser.newPage()` (the `beforeAll` warm-ups), carries none and reaches the *unnamed mock*, a separate mock shared by every caller without the header, so seeing it in the log is expected: fine for a warm-up that only loads a page, wrong for anything that resets or changes state.

**If a two-worker run shows another test's data,** check, in order: the spec imports `test` from `./fixtures`; the call goes through `request`, `page` or `context`, not `fetch` or `browser.newPage()`; and the page's data doesn't come from a server-side cached call (below). To see which mock served what, rerun with the servers' output shown, `DEBUG=pw:webserver npx playwright test <spec> --workers=2`; each mock's lines start `[mock-api <worker>]`, or `[mock-api unnamed]`, and a reset or write on the unnamed mock means a missing header.

**How it works** ([#2657](https://github.com/merickvaughn/lifting-logbook/issues/2657)): `e2e/mock-router.mjs` listens at `PLAYWRIGHT_MOCK_API_URL` and starts one unchanged `mock-api.mjs` per worker, on the worker's first request. `e2e/fixtures.ts` puts an `X-E2E-Mock-State` header on every request the test's page, context and `request` make, carrying Playwright's `parallelIndex`, the worker's slot from 0 to N - 1. A worker that restarts after a failure takes the same slot and so the same mock; each test resets it anyway. `lib/api.ts` passes the header on from the web server to the API, in local dev auth only. All workers share one `next dev`, so a server-side cache of an API answer is shared too. The only one today is a built-in program's spec (`revalidate: 3600` in `packages/api-client`), which the mock serves the same whatever `/__reset` asked for; a new cached call that depends on the mock's state would leak between workers (`docs/standards/fetch-cache-semantics.md`).

**Why:** each test sets the mock's state with `GET /__reset`. When all workers shared one mock, one worker's reset landed in the middle of another's test and replaced the state it set up: with `--workers=2`, `calendar.spec.ts` lost its empty Focus row to another calendar test's focus blocks, and `group-card.spec.ts` lost its logged superset and timed out waiting for the Ungroup `PATCH` ([#2607](https://github.com/merickvaughn/lifting-logbook/issues/2607), [#2602](https://github.com/merickvaughn/lifting-logbook/issues/2602)).

## Troubleshooting — one test fails with `read ECONNRESET` on a mock request

**Troubleshooting — one test fails with `read ECONNRESET` on a mock request.** If a single test fails with `apiRequestContext.get: read ECONNRESET`, usually on a `beforeEach` `GET /__reset`, check that `apps/web/e2e/mock-api.mjs` still sets `server.keepAliveTimeout = 0`. Playwright sends every request fixture call through one keep-alive agent per worker, so a test's first request reuses a socket from an earlier test. With Node's default 5 s timeout, the mock closed idle sockets on a timer. Node's client drops a pooled socket a second before that, which covers an idle mock, but not a mock whose event loop stalls on a loaded machine: the request arrives during the stall, and when the loop resumes, the timer closes the socket before the mock reads it, so Windows resets the connection. Stalling the real mock this way failed 6 of 6 requests before the fix and passed 10 of 10 after it. With the setting in place, the mock never closes an idle socket, and the clients close theirs at the end of the run ([#2374](https://github.com/merickvaughn/lifting-logbook/issues/2374), seen in [#1781](https://github.com/merickvaughn/lifting-logbook/issues/1781) and [#1689](https://github.com/merickvaughn/lifting-logbook/issues/1689)).

## Troubleshooting — `ECONNREFUSED` on Windows (all e2e tests fail at once)

**Troubleshooting — `ECONNREFUSED` on Windows (all e2e tests fail at once).** If every test fails with `apiRequestContext.get: connect ECONNREFUSED` (on `::1:3004` *or* `127.0.0.1:3004`) and `page.goto` hangs until it times out, the cause is an IPv4/IPv6 loopback mismatch, not a UI-string regression. On Windows the `webServer` processes (`node e2e/mock-api.mjs` on :3004, `next dev` on :3000) bind loopback **non-deterministically** — the default `server.listen(port)` / `next dev` host can come up IPv4-only *or* `::1`-only across runs — while Node 18+'s `verbatim` DNS resolves `localhost` to `::1` first. So a client dialing one family can reach a server listening on the other and get refused. The harness pins **everything** to `127.0.0.1` (unambiguous IPv4 loopback on every platform) so client, server bind, and readiness probe always agree: Playwright `use.baseURL`, the webServer `API_URL` / `PUBLIC_API_URL` env, `next dev --hostname 127.0.0.1`, the `url:` readiness probes (not bare `port:`) — all in [`apps/web/playwright.config.ts`](../../apps/web/playwright.config.ts) — plus the mock's `server.listen(PORT, '127.0.0.1')` bind in [`apps/web/e2e/mock-api.mjs`](../../apps/web/e2e/mock-api.mjs) and the `MOCK_API` constant in each spec. Linux CI is unaffected (`localhost` and `127.0.0.1` both resolve to IPv4 loopback there), so **keep these on `127.0.0.1`, never `localhost`** — reverting any one of them reintroduces the Windows failure. Because `reuseExistingServer` is on locally, a leftover/zombie server from a prior run could once be silently reused across worktrees; [#746](https://github.com/merickvaughn/lifting-logbook/issues/746) fixed that structurally — `playwright.config.ts` now allocates a **free port per run** (`allocatePorts()`) for both the mock and `next dev`, threading it through `MOCK_API_PORT` / `PLAYWRIGHT_MOCK_API_URL` and `use.baseURL`, so concurrent worktrees each start their own servers and never share. A stale server squatting this run's freshly-allocated port is astronomically unlikely and would surface as a startup `EADDRINUSE`, not a silent wrong-build reuse. Motivating incidents: [#741](https://github.com/merickvaughn/lifting-logbook/issues/741) (127.0.0.1 host pinning), [#746](https://github.com/merickvaughn/lifting-logbook/issues/746) (per-worktree dynamic ports).
