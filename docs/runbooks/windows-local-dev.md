# Runbook: Windows local development failures

**Triggers:** a local `npm install`, `npm test`, `npm run typecheck` or turbo run on Windows fails with a missing module, `TS1110`/`TS7016`, `EFTYPE`, "not a valid Win32 application", a Jest worker OOM, a hook timeout, `0xC0000409`, or a `process.env.TZ` mutation that has no effect; also where the turbo cache shared by all worktrees lives and how it is pruned; also directories left under `.claude/worktrees/` after a worktree was removed
**Default severity:** N/A: local development only; Linux CI is unaffected
**Dashboard:** N/A

The rules these sections back are in [`CLAUDE.md` → Platform & Environment](../../CLAUDE.md#platform--environment) and [Known test-environment traps](../../CLAUDE.md#known-test-environment-traps). Each section below is the full story, diagnosis and fix, moved from `CLAUDE.md` by [#850](https://github.com/merickvaughn/lifting-logbook/issues/850).

## Windows npm-install tarball extraction (any Node version)

- **Windows npm-install tarball extraction (any Node version):** `npm install` on Windows occasionally extracts dependency tarballs incompletely — reproduces on Node 24 and on the currently-pinned Node 20.11.1 alike, so this is a Windows/npm reliability issue independent of Node version, not a Node-24-specific one. Observed failure shapes:
  - Missing or truncated declared `types/` content: `node_modules/light-my-request/types/index.d.ts` cut mid-type; `@testing-library/react` and `@vercel/otel` with the declared `types/`/`dist/types/` directory absent entirely despite `package.json` pointing at it.
  - Regular (non-types) lib file or directory missing entirely: `node_modules/iconv-lite/lib/`; `iterare` missing `lib/utils.js`; `node_modules/turbo` missing `.bin/turbo`.
  - Malformed or truncated native binary: `node_modules/@turbo/windows-64/bin/turbo.exe` failing with `EFTYPE`; `@next/swc-win32-x64-msvc`'s native `.node` binary present but invalid ("not a valid Win32 application").
  - Dependency fully unresolvable ("Module not found") despite npm reporting a successful install: `@clerk/clerk-react` unresolvable from `@clerk/nextjs`.

  Downstream failures: `nest build` CJS resolution errors (`iconv-lite/lib/streams`, `minimatch/dist/commonjs/index.js`), `TS1110 Type expected` from `light-my-request`, `TS7016 Could not find a declaration file` from `@testing-library/react`/`@vercel/otel`, `spawnSync ... EFTYPE` or `"not a valid Win32 application"` from turbo/next-swc, or a plain `next dev` "Module not found" crash from `@clerk/clerk-react`. Fix: `rm -rf node_modules/<package> && npm install <package> --no-save` re-extracts a single package — but fixing packages one at a time can keep surfacing a *new* broken package on each subsequent command, since `typecheck` → `lint`/`test` → `next dev` each exercises a different subset of the dependency graph and earlier gates don't catch what a later one needs. **Past ~2 individually-fixed packages in one session, stop whack-a-moling and escalate to a full reset:** `rm -rf node_modules` in the repo root *and* every workspace under `apps/*`, `packages/*`, `tools/*`, then `npm ci` from the repo root. CI runs Node 20 on Linux and is unaffected. Original investigation: [#373](https://github.com/merickvaughn/lifting-logbook/issues/373); broadened failure-shape catalog and escalation guidance: [#721](https://github.com/merickvaughn/lifting-logbook/issues/721).

## Node 24 Jest worker OOM (Windows only)

- **Node 24 Jest worker OOM (Windows only):** Several `packages/core` CSV-fixture-heavy suites exhaust per-worker heap when run in parallel on Node 24. Codified workaround: `jest.config.base.js` applies `workerIdleMemoryLimit: '512MB'` + `maxWorkers: '50%'` when `process.platform === 'win32'`. Linux Node 20 CI is unaffected by both the failure and the setting. Investigation: [#419](https://github.com/merickvaughn/lifting-logbook/issues/419).

## Windows full-suite parallel-load flakes (local only)

- **Windows full-suite parallel-load flakes (local only):** Under a full `npm test` (`turbo run test` runs several jest processes concurrently), Windows oversubscribes the CPU and produces isolation-only flakes — the api `*.db.e2e.spec.ts` `beforeAll` hooks (DB connect + seed + Nest bootstrap) trip Jest's 5s default hook timeout, and a slow web suite occasionally reports `1 failed`. Codified workaround: the two `apps/api/src/**/*.db.e2e.spec.ts` suites pass an explicit 30s `beforeAll` timeout (`DB_E2E_HOOK_TIMEOUT_MS`; apps/api's jest config is standalone and does not extend the win32-capped base), and `jest.config.base.js` adds `testTimeout: 15000` on win32 for the base-extending workspaces (web/core/types/api-client). `apps/api/jest.config.js` sets the same win32 `testTimeout: 15000` itself, after an api DB e2e test timed out at 5 s under a loaded full run ([#1517](https://github.com/merickvaughn/lifting-logbook/issues/1517)). Linux CI keeps the 5s default, except that every `*.db.e2e.spec.ts` test gets 30 s on all platforms from `apps/api/jest.db-e2e-timeout.setup.js`, after three of them timed out at 5 s in a loaded merge-queue run ([#2283](https://github.com/merickvaughn/lifting-logbook/issues/2283)). Investigation: [#567](https://github.com/merickvaughn/lifting-logbook/issues/567). About half of these flakes come from several sessions running full suites at once, which those mitigations can't absorb as more sessions start; Claude sessions therefore run the full suite through dev-env's machine-wide test slot (`CLAUDE.md` → Testing, dev-env [ADR-169](https://github.com/brownm09/dev-env/blob/main/docs/adr/169-machine-wide-test-slot-limit.md), [#1674](https://github.com/merickvaughn/lifting-logbook/issues/1674)). Timing budgets inside a test are asserted off win32 (that is, on CI), not on Windows: `import-breakdown.db.e2e.spec.ts`'s `ROW_LIMIT_BUDGET_MS` is 30 s on CI (183 runs took 1.8–4.0 s, medians under 3 s, and one PR run's undo took 18.7 s with no code change behind it, [#1518](https://github.com/merickvaughn/lifting-logbook/issues/1518)), and on win32 the commit and undo timings are logged as `[#1397] ...` lines, with free memory, rather than asserted. With no code change, Windows runs took 3.3 s alone, 9.8 s idle, 15.45 s under CPU load and 37.2 s with 2.7 GB of 15.3 GB memory free, so no local bound can tell a regression from a loaded machine. A 30 s win32 bound ([PR #1404](https://github.com/merickvaughn/lifting-logbook/pull/1404)) failed under memory pressure ([#1397](https://github.com/merickvaughn/lifting-logbook/issues/1397)).

## Windows web test timeouts from typing long strings (local only)

- **Windows web test timeouts from typing long strings (local only):** `user.type` sends five key events and a timer yield per character, and in a component like `ImportWizard` each character's `input` re-renders the whole tree. Typing an 84-character Google Sheets link took 3.6 s of a 9 s test run alone, and under a parallel Windows run that pushed a test past the 15 s `testTimeout` above. Convention: enter a long string with `await user.click(field); await user.paste(text)` (one `input` event), and keep `user.type` for tests that are about typing. Don't raise `testTimeout` for this. Investigation: [#1232](https://github.com/merickvaughn/lifting-logbook/issues/1232).

## Windows web-suite worker OOM (local only)

- **Windows web-suite worker OOM (local only):** A full `npm test -w @lifting-logbook/web` parallel run on Windows can OOM a Jest worker at load — most visibly the CSV-heavy onboarding suites (`StepImport`/`StepLifts`), which pull jsdom + React + the full `@lifting-logbook/core` barrel into every worker; every test that *runs* passes and the suites pass cleanly in isolation (`npx jest --config apps/web/jest.config.js --runInBand "StepImport.test|StepLifts.test"`). The [#419](https://github.com/merickvaughn/lifting-logbook/issues/419) `workerIdleMemoryLimit`/`maxWorkers` mitigation lives in `jest.config.base.js` but is gated to Node ≥ 24, so on Node 20 the web project had no memory guard (only the [#567](https://github.com/merickvaughn/lifting-logbook/issues/567) `testTimeout`). Codified workaround: `apps/web/jest.config.js` re-applies `workerIdleMemoryLimit: '512MB'` + `maxWorkers: '50%'` on *every* win32 Node (independent of the base's Node-24 gate), since web's per-worker footprint is heavier than `packages/core`'s. Linux CI is unaffected (not win32). Investigation: [#807](https://github.com/merickvaughn/lifting-logbook/issues/807).

## Windows api-suite worker OOM (local only)

- **Windows api-suite worker OOM (local only):** A full `npm test -w @lifting-logbook/api` parallel run on Windows can OOM a Jest worker at load — most visibly `programs.e2e.spec.ts` and `programs.db.e2e.spec.ts` (1700+ / 1400+ lines each, both bootstrap a full NestJS + Fastify app), which crash with "Jest worker ran out of memory" while every other suite, and both files run in isolation, pass cleanly. `apps/api`'s jest config is standalone and does not extend `jest.config.base.js` (see the "Windows full-suite parallel-load flakes" bullet above), so it had no memory guard at all until now. Codified workaround: `apps/api/jest.config.js` applies the same `workerIdleMemoryLimit: '512MB'` + `maxWorkers: '50%'` pair directly, for every win32 Node. Linux CI is unaffected (not win32). Found while adding DB-e2e coverage for [#904](https://github.com/merickvaughn/lifting-logbook/issues/904); fixed in [PR #907](https://github.com/merickvaughn/lifting-logbook/pull/907).

## Windows disk-pressure native crashes under concurrent turbo runs (local only, no code fix)

- **Windows disk-pressure native crashes under concurrent turbo runs (local only, no code fix):** distinct from the OOM entries above — this one is triggered by severe local disk pressure (`C:` at ~98% full), not by a specific suite's per-worker footprint, and it hits workspaces that have nothing to do with whatever change is being verified. Observed signatures: `tools/eslint-rules#test`'s `node --test` files exiting `3221226505` (`0xC0000409`, Windows `STATUS_STACK_BUFFER_OVERRUN`); a raw V8 fatal crash (`node::OnFatalError`) surfacing directly out of an eslint invocation (`packages/core#lint`); and the existing #807 "Jest worker ran out of memory" signature appearing even under `turbo run test --concurrency=1` (fully serial), not just full-parallel `npm test`. **Diagnosis:** every one of these passes cleanly when run standalone in its own workspace (`npm run test`/`npm run lint` invoked directly, or the single failing Jest suite with `--runInBand`) — a clean standalone pass alongside a turbo-context native crash is the signature of host resource pressure, not a code defect, and no amount of per-suite `workerIdleMemoryLimit` tuning fixes it, because the failing workspace isn't the one under memory pressure. Check `df -h /c` first (the global `CLAUDE.md`'s Disk-Full (ENOSPC) guidance is scoped to *install* truncation; this is the *test-run* analogue of the same root cause). **Fix:** free disk space, then either re-run standalone per failing workspace to confirm, or re-run the full pipeline with `npx turbo run lint typecheck test --concurrency=1` — serializing tasks reduces peak concurrent memory/paging load and was sufficient to get a clean 24/24 run in the reference incident even without freeing additional space beyond a `npm cache clean --force`. Investigation: [#974](https://github.com/merickvaughn/lifting-logbook/issues/974). Low free *memory* from other sessions' node processes gives the same signatures: on 2026-11-22, with 2.7 GB of 15.3 GB free, a turbo run hit V8 `Fatal process out of memory: Zone` and `memory allocation of ... bytes failed` in a suite unrelated to the change, and the row-limit undo in `import-breakdown.db.e2e.spec.ts` took 37.2 s against 3.3 s alone ([#1397](https://github.com/merickvaughn/lifting-logbook/issues/1397)). Check free memory (`systeminfo | grep "Available Physical"`) alongside `df -h /c`, and confirm with the same standalone re-run.

## Typecheck TS7016 on `react-dom/server` — incomplete install, not a code defect

**Pattern:** `npm run typecheck` fails on `apps/web` with:

```
error TS7016: Could not find a declaration file for module 'react-dom/server'.
'.../apps/web/node_modules/react-dom/server.node.js' implicitly has an 'any' type.
```

on the five `page.test.tsx` files that `import { renderToStaticMarkup } from 'react-dom/server'`.

**Root cause:** `react-dom@19`'s `package.json` `exports["./server"]` ships only runtime conditions (`node → server.node.js`, `browser`, `default`, …) and **no `types` condition**, so TypeScript cannot source the `react-dom/server` declaration from `react-dom` itself — it resolves the declaration solely from the **`@types/react-dom` devDependency** (whose `exports["./server"].types → server.d.ts`). `react-dom` is a runtime `dependency` while `@types/react-dom` is a `devDependency`, so any install that has deps but not devDeps — `npm install --omit=dev`, a partial/interrupted extract, or a worktree whose `npm install` never completed — leaves `react-dom` present but `@types/react-dom` absent → TS7016 on every `react-dom/server` import. It is **not** a version or `tsconfig` bug: a clean install (`npm ci` in CI, a fresh worktree `npm install`) always resolves it, and `@types/react-dom` resolves whether it sits in `apps/web/node_modules` or is hoisted to the repo-root `node_modules`.

**Symptom that confirms it:** the error names a `server.node.js` runtime file (so `react-dom` IS installed) rather than "Cannot find module" (which would mean `react-dom` itself is missing); the same five files pass under `npm ci` or a completed `npm install`.

**Fix:** run a full install in the worktree — `npm install`, or `rm -rf node_modules && npm ci` — then re-run `npm run typecheck`. As of [#777](https://github.com/merickvaughn/lifting-logbook/issues/777), `@types/react` + `@types/react-dom` are now also declared in the **root** `package.json` (`^19`), so they hoist to the repo-root `node_modules` and resolve from `apps/web` even when the workspace-local `devDependency` copy is torn — this **hardens but does not eliminate** the failure: an `--omit=dev` install still drops them everywhere, so the full-install recovery above remains the fix. (The hoist became possible once `apps/mobile` moved to Expo SDK 55 / RN 0.83 / React 19.2, aligning its `@types/react` onto the 19.2.x line so a single root-hoisted `@types/react` satisfies both apps; it previously `ERESOLVE`d against mobile's Expo 54 / RN 0.81 `@types/react@19.1.x` pin vs. `@types/react-dom`'s `@types/react@^19.2.0` peer.) Motivating incident: [#769](https://github.com/merickvaughn/lifting-logbook/issues/769).

## Jest silently ignores a mid-process `process.env.TZ` mutation on this repo's Windows setup

**Pattern:** A test that needs to exercise a genuinely different host timezone (e.g. "does this code correctly resolve a date on a host ahead of UTC") mutates `process.env.TZ` in a `beforeEach`/`beforeAll` and constructs `Date`/`Intl` objects afterward, on the commonly-cited assumption that Node respects `TZ` changes made at runtime. That assumption holds for a bare `node -e` script — it does **not** hold inside a Jest worker (`testEnvironment: 'node'`) on this repo's Windows/Node setup, where the identical mutation is a silent no-op: subsequently-constructed `Date` objects keep resolving local time against whatever timezone the process started with.

**Symptom:** A test asserting on `Date`-derived local-time fields (e.g. `new Date("12/16/2025").getUTCDate()`) doesn't change value across the `process.env.TZ` mutation, even though the identical mutation in a standalone `node -e` script works correctly. `Intl.DateTimeFormat().resolvedOptions().timeZone` confirms it directly — it stays pinned to the process's original timezone (e.g. `America/New_York`) after `process.env.TZ = 'Pacific/Auckland'` runs inside a test.

**Diagnosis:** Jest/V8 appears to cache host timezone data before test code executes, which is why a mid-test mutation never takes effect. A shell-level `TZ=X node ...` prefix (Git Bash) does **not** work around this on this Windows setup either — that's a separate MSYS environment-passthrough issue, not the same root cause as the Jest caching above, so ruling it out too is what confirms the mutation approach itself is the dead end, not a fixture or assertion bug.

**Fix:** Set `TZ` in the `env` option of a `child_process.spawnSync`/`execFileSync` call instead, launching a genuinely fresh child process — `TZ` set at process-launch time IS reliably respected. See [`packages/core/tests/core/utils/parser/dateParsing.aheadOfUtc.test.ts`](../../packages/core/tests/core/utils/parser/dateParsing.aheadOfUtc.test.ts) + [`packages/core/tests/support/aheadOfUtcChild.js`](../../packages/core/tests/support/aheadOfUtcChild.js) for the reference implementation: a single `beforeAll` spawns the child script once with `TZ=Pacific/Auckland` set in its environment, and assertions run against the real parser results it reports back over stdout. A new child script should `require("./registerTsRequire")` from [`packages/core/tests/support/registerTsRequire.js`](../../packages/core/tests/support/registerTsRequire.js), which registers the transpile-on-require hook and `@src/core` alias these children need, rather than copying it; [`packages/core/tests/core/services/workout/distributeWorkouts.timezone.test.ts`](../../packages/core/tests/core/services/workout/distributeWorkouts.timezone.test.ts) is a second example, running one child per zone ([#1031](https://github.com/merickvaughn/lifting-logbook/issues/1031)).

Motivating incident: discovered while building the regression tests for [#894](https://github.com/merickvaughn/lifting-logbook/issues/894) (merged in [PR #900](https://github.com/merickvaughn/lifting-logbook/pull/900)) and extended for [#899](https://github.com/merickvaughn/lifting-logbook/issues/899) (merged in [PR #903](https://github.com/merickvaughn/lifting-logbook/pull/903)); documented in [#901](https://github.com/merickvaughn/lifting-logbook/issues/901).

## Shared turbo cache across worktrees (local only)

Every worktree on this machine shares one Turborepo local cache, so a task whose inputs match a run in another worktree replays (`cache hit, replaying logs`) instead of rebuilding. turbo keys each cache entry by a hash of the task's inputs, which are repo-relative, so two worktrees on the same commit compute the same hash ([Turborepo docs: caching](https://turbo.build/repo/docs/crafting-your-repository/caching)). Without this, each new worktree started with an empty `.turbo/cache` and rebuilt every package the first time it ran `build`, `lint`, `typecheck`, `npm run dev` or Playwright ([#1968](https://github.com/merickvaughn/lifting-logbook/issues/1968)).

**Mechanism: the `TURBO_CACHE_DIR` user environment variable**, set to `%USERPROFILE%\.cache\turbo` on the machine. turbo reads it as the default for `--cache-dir` ([`turbo run --cache-dir`](https://turbo.build/repo/docs/reference/run#--cache-dir-path), [system environment variables](https://turbo.build/repo/docs/reference/system-environment-variables)). Alternatives rejected:

| # | Alternative | Why rejected |
|---|---|---|
| 1 | `cacheDir` in `turbo.json`, pointing outside the worktree | It applies to every clone, CI and the Docker build, not only this machine. CI's `actions/cache` step saves `.turbo` and `scripts/prune-turbo-cache.mjs` prunes `.turbo/cache`, so CI would lose its cache, and an absolute Windows path can't work on a Linux runner. |
| 2 | Set `TURBO_CACHE_DIR` in an npm script or the pre-commit hook | Only covers the commands that go through that script; a bare `npx turbo run` in a session would still use the worktree's own `.turbo`. |
| 3 | A directory under `%LOCALAPPDATA%` | The Claude desktop app is packaged, and a folder it creates there can be private to the app, so a terminal outside the app would see a different cache. `%USERPROFILE%\.cache` is not redirected. |
| 4 | A remote cache (Vercel or self-hosted) | Needs a server and a token for a cache that only this machine uses. |

CI never sets the variable, so its turbo steps keep using `.turbo` and their own `actions/cache` key.

**Bound: 10 GB, pruned weekly.** turbo never evicts local cache entries. [`scripts/prune-local-turbo-cache.mjs`](../../scripts/prune-local-turbo-cache.mjs) deletes whole entries (turbo's `<hash>.tar.zst`, `-meta.json` and `-manifest.json`), oldest first, until the cache fits under the cap. Age is when turbo wrote the entry, not when it was last used, since a cache hit doesn't update the file times; an entry many worktrees replay can be removed before a newer one-off build. A deleted entry only means that task runs again next time. It runs every Sunday at 03:00 from the Windows scheduled task `lifting-logbook turbo cache prune`, which reads the script from the canonical checkout's `origin/main` (no fetch, so no credential prompt) into `%USERPROFILE%\.cache\prune-local-turbo-cache.mjs` and appends its output and any error to `%USERPROFILE%\.cache\prune-local-turbo-cache.log`. The task runs as the signed-in user without elevation, in a hidden console (`conhost --headless`). The command line lives in `%USERPROFILE%\.cache\prune-local-turbo-cache.cmd` because `conhost --headless` drops a nested quoted `cmd /c "…"` line without running it; a run missed while signed out starts at the next chance (`-StartWhenAvailable`). Registering a task that runs while signed out (`-LogonType S4U`) needs an elevated shell, which this setup avoids. Run it by hand with:

```bash
node scripts/prune-local-turbo-cache.mjs            # uses $TURBO_CACHE_DIR, 10 GB cap
node scripts/prune-local-turbo-cache.mjs "$TURBO_CACHE_DIR" --max-gb 5
```

**Setting up a machine** (done on ANGSTROM-B on 2026-12-10), in PowerShell:

```powershell
$cache = "$env:USERPROFILE\.cache\turbo"
New-Item -ItemType Directory -Force $cache | Out-Null
[Environment]::SetEnvironmentVariable('TURBO_CACHE_DIR', $cache, 'User')

$git = (Get-Command git).Source; $node = (Get-Command node).Source
$script = "$env:USERPROFILE\.cache\prune-local-turbo-cache.mjs"; $log = "$env:USERPROFILE\.cache\prune-local-turbo-cache.log"
$cmd = "$env:USERPROFILE\.cache\prune-local-turbo-cache.cmd"
Set-Content -Encoding ascii $cmd "@`"$git`" -C C:\Users\brown\Git\lifting-logbook show origin/main:scripts/prune-local-turbo-cache.mjs > `"$script`" 2>> `"$log`" && `"$node`" `"$script`" `"$cache`" >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless $cmd"
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3am
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable
Register-ScheduledTask -TaskName 'lifting-logbook turbo cache prune' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
```

The variable reaches only programs started after it is set: restart the terminal, the editor and the Claude desktop app. Check with `echo $TURBO_CACHE_DIR` in Git Bash. To undo, remove the variable (`[Environment]::SetEnvironmentVariable('TURBO_CACHE_DIR', $null, 'User')`), unregister the task, and delete `%USERPROFILE%\.cache\turbo`; each worktree then falls back to its own `.turbo`. Once the variable is set, a checkout's old `.turbo/cache` is no longer read and can be deleted.

**Concurrent runs** in several worktrees write to the same directory. Two runs that produce the same hash write the same content, so either copy is correct. The prune runs at 03:00 on Sunday to stay clear of turbo runs; if one fails while restoring an entry the prune removed at that moment, run it again.

## Orphaned `.claude/worktrees/` directories (local only)

**Pattern:** `git worktree remove` on Windows deregisters a worktree, then fails to delete its directory: `Filename too long` (MAX_PATH on a deep `node_modules`), `Directory not empty`, or a live process whose cwd is inside the tree. `git worktree list` is clean, but the directory, with a full `node_modules` of hundreds of MB, stays on disk and nothing in git points at it. A 2026-07-05 audit found 26 such directories from earlier removals, and 11 more appeared by 2026-07-07 ([#728](https://github.com/merickvaughn/lifting-logbook/issues/728)). Disk filling up shows up indirectly as truncated installs (see the torn `npm install` rule above).

**Fix:** [`scripts/sweep-orphan-worktrees.mjs`](../../scripts/sweep-orphan-worktrees.mjs), run from the canonical checkout:

```bash
git fetch origin main
node scripts/sweep-orphan-worktrees.mjs             # dry run: lists what it would delete and what it skips
node scripts/sweep-orphan-worktrees.mjs --delete    # deletes the safe orphans
```

How it decides:

1. **Orphans = directories on disk minus `git worktree list`.** A registered worktree, or a directory that contains one, is never touched.
2. **Unsaved-work check gates every deletion.** A file in the orphan that is absent from `origin/main` blocks it, unless the file is generated (`node_modules`, `dist`, `.next`, `.turbo`, `*.tsbuildinfo`, …), main deleted or renamed that path in its history, or the same path sits in two or more orphans (a stale checkout of an older main, not someone's work). It compares file paths, not contents, so a local edit to a file main also has is not detected; a branch that was never pushed keeps its commits in the shared object store, so check `git branch` for it before relying on the sweep.
3. **Deletion handles long paths.** On Windows it mirrors an empty directory over the orphan with `robocopy /MIR`, then removes the empty shell; elsewhere it uses `rm -r`.
4. **A directory a live process holds is retried** (`--retries`, default 3, 2 s apart) and then skipped, to be picked up by the next sweep.
5. **Nothing is dropped silently:** each skip is logged as `SKIPPED <dir>: <reason>`.

**Where it lives (decision for #728): this repo's `scripts/`, not a global dev-env tool, for now.** The mechanic is repo-agnostic, but this repo is where it bites (60+ concurrent worktrees), the script needs no dev-env code, and the other local-only maintenance here (`prune-local-turbo-cache.mjs`) sets the precedent. It takes `--repo`, `--base` and a directory, so it can move to dev-env beside its worktree-squatting detection ([ADR-058](https://github.com/brownm09/dev-env/blob/main/docs/adr/058-worktree-squatting-main-detection-correction.md)) unchanged if a second repo needs it. Scheduling it, for instance from the `prune-stale-worktrees` routine, is a separate step: that routine lives in dev-env, and a sweep is only worth running on a schedule once a dry run has been read by a person.
