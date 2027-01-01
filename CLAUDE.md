# Claude Code — Lifting Logbook

This file is read automatically by Claude Code at the start of every session.
It replaces the need to paste platform constraints or workflow conventions into your opening brief.
Include in your opening brief only: the issue you are working on, current branch state, and any carry-over context this file cannot know.

---

## Platform & Environment

- **OS:** Windows 11, Git Bash terminal
- **Node:** 20.11.1 (managed by nvm for Windows; `.nvmrc` is set — run `nvm use $(cat .nvmrc)` at session start if not already active).
  - **Windows local-dev failures have known causes; read [`docs/runbooks/windows-local-dev.md`](docs/runbooks/windows-local-dev.md) before debugging one as a code defect.** The rules:
    - **Torn `npm install`:** a confusing missing-module, `TS1110`, `TS7016`, `EFTYPE` or "not a valid Win32 application" error is usually a partly extracted package. Re-extract it with `rm -rf node_modules/<package> && npm install <package> --no-save`; past about two such packages in one session, `rm -rf node_modules` in the root and every workspace, then `npm ci` ([details](docs/runbooks/windows-local-dev.md#windows-npm-install-tarball-extraction-any-node-version), #373, #721).
    - **Jest memory and timeouts on win32 are configured, not bugs:** `testTimeout: 15000` and the `workerIdleMemoryLimit: '512MB'` + `maxWorkers: '50%'` pair live in `jest.config.base.js`, `apps/web/jest.config.js` and `apps/api/jest.config.js`. Web and api apply the pair on every win32 Node; the base (core, types, api-client) applies it on Node ≥ 24 only; the DB e2e suites pass a 30 s `beforeAll` timeout. Don't assert timing budgets on win32 ([details](docs/runbooks/windows-local-dev.md#windows-full-suite-parallel-load-flakes-local-only): #419, #567, #807, #907, #1517, #1518, #1397).
    - **Long strings in web tests:** enter them with `await user.click(field); await user.paste(text)`, keep `user.type` for tests about typing, and don't raise `testTimeout` for this ([details](docs/runbooks/windows-local-dev.md#windows-web-test-timeouts-from-typing-long-strings-local-only), #1232).
    - **A native crash or OOM in a workspace your change doesn't touch** (`0xC0000409`, `node::OnFatalError`, "Jest worker ran out of memory"): check `df -h /c` and free memory (`systeminfo | grep "Available Physical"`), free disk space if `C:` is nearly full, then re-run that workspace standalone or the pipeline with `--concurrency=1` ([details](docs/runbooks/windows-local-dev.md#windows-disk-pressure-native-crashes-under-concurrent-turbo-runs-local-only-no-code-fix), #974, #1397).
- **Package manager:** npm (workspaces)
- **`jq` is NOT available.** Use `node -e` with a temp file in the working directory for JSON parsing:
  ```bash
  TMPFILE="tmp_$$.json"
  some-command --format json > "$TMPFILE"
  node -e "
    const d = JSON.parse(require('fs').readFileSync('$TMPFILE','utf8'));
    console.log('VAR=' + d.field);
  "
  rm -f "$TMPFILE"
  ```
- **Never use `/tmp/`** for temp files — Node.js on Windows cannot resolve Git Bash Unix paths. Write temp files to the working directory instead.
- **`gh` CLI** is available and authenticated. The `project` scope must be added separately when needed: `gh auth refresh -s project`.
- **Prefer Git Bash** over PowerShell for scripting — PowerShell handles arrays and arithmetic differently and has caused failures in this environment.

### Tooling constraints

- **Turborepo 2.x requires a `packageManager` field in the root `package.json`.** Without it, `turbo run *` fails with `Could not resolve workspaces. Missing packageManager field in package.json`. Always ensure `packageManager` is set when scaffolding a new monorepo root or upgrading Turborepo.
- **ESLint 9 uses flat config (`eslint.config.js`), not `.eslintrc.js`.** ESLint 9 dropped `.eslintrc*` support by default, so creating an `.eslintrc.js` silently does nothing. When an issue or acceptance criterion references `.eslintrc.js`, create `eslint.config.js` instead and note the translation in the PR description. Use `@typescript-eslint/eslint-plugin`'s `flat/recommended` config — it is an array of three objects (entry 0 registers the plugin and sets the parser via `languageOptions`), so spread the whole array rather than configuring the parser separately. To fall back to the legacy config format, set `ESLINT_USE_FLAT_CONFIG=false`. Validated in PR #24.

---

## Repository Layout

Turborepo monorepo with npm workspaces:

```
packages/core        — pure domain logic (no infrastructure dependencies)
packages/types       — shared TypeScript interfaces and API contracts
packages/api-client  — typed REST client with pluggable auth (shared by web server + browser)
packages/view-models — pure functions turning API responses into screen data, shared by web
                       and mobile (ADR-050 decision 6; no React, no DOM)
packages/design-tokens — design tokens as typed TypeScript objects (navy, iron); mobile imports
                       them, and CI checks apps/web/app/globals.css against them
apps/api             — NestJS + Fastify: REST API (no GraphQL; see ADR-006)
apps/api/src/ports/  — the ports: repository and provider interfaces, the repository
                       factory and the injection tokens; adapters are in apps/api/src/adapters/
apps/web             — Next.js App Router frontend
apps/mobile          — React Native (Expo) mobile client
infra/kubernetes/    — GKE Autopilot manifests and Helm charts
infra/cloud-run/     — Cloud Run service YAML
infra/terraform/     — Shared infrastructure: VPC, load balancer, DNS, IAM
docs/adr/            — Architecture Decision Records (see docs/README.md for the full ADR index)
docs/README.md       — Full architecture narrative and ADR index
docs/domain-model.md — Training domain model as built: the lift taxonomy, the
                       Program → Macrocycle → Mesocycle → Week → Workout → Lift slot → Set
                       ladder, and which levels are persisted rows vs. recomputed per request
docs/glossary.md     — Training vocabulary (macrocycle, mesocycle/block, microcycle, and lift —
                       app labels say "lift", not "exercise"; catalog copy keeps its authors'
                       words) and the other meanings of "cycle", "wave" and "phase"; mirrored
                       in-app at /glossary (packages/view-models/src/glossary.ts)
docs/spec/           — Specification catalogue: what the app must currently do, as entries with
                       append-only IDs (requirement-N, rule-N, use-case-N, quality-N), each with
                       its authority and status (ADR-060; docs/spec/README.md)
scripts/             — Repository automation scripts
archive/             — Frozen, unbuilt code kept for reference; nothing imports it (see archive/*/README.md)
```

Architecture follows hexagonal / Ports & Adapters. `packages/core` has zero infrastructure dependencies. See [`docs/README.md`](docs/README.md) for full context. Each workspace's `README.md` says what it is for, its entry points, its test command and what it may import.

---

## Lifts in the owner's account: catalog, not custom

Before creating a lift for the owner (an import, a complex, a program), check the catalog in
[`packages/core/src/catalog/lifts.ts`](packages/core/src/catalog/lifts.ts). **A well-known lift
missing from the catalog is added to the catalog by PR, never created as a custom lift in the
owner's account**, even to unblock the task. Follow
[PR #1501](https://github.com/merickvaughn/lifting-logbook/pull/1501) (an entry with id, name,
classification, movement profile, muscles and progression, plus identity and import tests), wait for
it to reach production, then use the catalog name. A custom lift is only for a movement that is
genuinely the lifter's own: it has no catalog metadata, and its training max and history are keyed
by its id, so they must be migrated if the lift later joins the catalog. On 2026-12-03 Power Clean
and Good Morning were created as custom lifts for two complexes and had to be moved onto catalog
entries ([#1555](https://github.com/merickvaughn/lifting-logbook/issues/1555)).

The API enforces this for new lifts: `POST /lifts/custom` and a rename refuse any catalog name, id
or alias, and the custom-lift import skips a row named that way ([ADR-036](docs/adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md)
Amendment 5). A custom lift named that way before the guard is kept, and it still outranks the
catalog entry: while it holds the name, `lookupLift` resolves the name to it and a complex or import
stores its id. To move data onto the catalog lift, rename or delete the custom lift first.

---

## GitHub Project & Epic Assignment

All new issues must be added to the **Lifting Logbook** project and assigned an epic before work begins.

**Board-item lookups resolve the issue's project-item ID directly via GraphQL — they never enumerate the board, so they never truncate.** See the `gh api graphql … issue(number:$number){projectItems…}` calls in Standard Issue Workflow steps 3 and 9. Do **not** replace them with `gh project item-list --limit N` + a client-side `.find()`: that pages the entire board and silently returns `undefined` for any issue past the page limit (the project passed 500 items on 2026-07-17, so `--limit 500` could not see issue #837+). Prior `--limit` bumps (300→500→1000; [#601](https://github.com/merickvaughn/lifting-logbook/issues/601), [#632](https://github.com/merickvaughn/lifting-logbook/issues/632)) were a treadmill this approach ends ([#852](https://github.com/merickvaughn/lifting-logbook/issues/852)).

**The project's built-in workflows set Status.** In the project's [Workflows](https://github.com/orgs/merickvaughn/projects/2/workflows) settings:

| # | Workflow | Sets Status to |
|---|---|---|
| 1 | Item added to project | Todo |
| 2 | Pull request linked to issue | In Progress |
| 3 | Item closed | Done |
| 4 | Pull request merged | Done |

So Standard Issue Workflow step 9 is a fallback for when a workflow didn't fire. Step 3 still applies: "Pull request linked to issue" only sets In Progress once a PR exists, so without step 3 an issue stays in Todo while it's being worked on. "Auto-close issue" stays off on purpose: it closes an issue whenever its card is moved to Done, so a mis-drag on the [Board view](https://github.com/orgs/merickvaughn/projects/2/views/2) would close open work. The org migration in July 2026 dropped the views and left these workflows off with no target Status. Until they were set on 2026-12-05, 65 closed issues sat outside Done and 129 open issues had no Status ([#868](https://github.com/merickvaughn/lifting-logbook/issues/868)).

**Project IDs (needed for CLI commands):**
- Project number: `2`, owner: `merickvaughn`
- Project node ID: `PVT_kwDOEecHO84BeFl_`
- Epic field ID: `PVTSSF_lADOEecHO84BeFl_zhYiZmg`

**Epic options:**

| Name | Option ID |
|---|---|
| Monorepo Scaffolding | `b36a539f` |
| Package & App Scaffolding | `5f7ee7e1` |
| Port Interfaces | `679c2b39` |
| Shared Types | `cd1dd755` |
| CI/CD Foundation | `8e936837` |
| Architecture & Documentation | `2f5e3e1b` |
| Observability | `3b3b9b8c` |
| API Implementation | `df8223db` |
| Client Applications | `5111fafe` |
| Operations | `de6caeb7` |

> **IDs regenerate on every option mutation.** `updateProjectV2Field` with `singleSelectOptions` is a full replacement — passing the existing options unchanged still produces new IDs and drops every item's prior assignment. Always follow the **Backup-and-restore procedure** below before any mutation, and update this table — **plus the other two ID caches listed in step 3** — immediately after.

**Backup-and-restore procedure (mandatory before adding/removing/renaming any single-select option):**

1. Snapshot current single-select assignments (Epic, Status, Priority) to a git-tracked file. The
   query **paginates through every item** — `items(first: 100)` alone caps the snapshot at 100 items
   and silently drops the rest ([#857](https://github.com/merickvaughn/lifting-logbook/issues/857): the
   board passed 500 items on 2026-07-17), so a restore would lose the un-captured items' assignments.
   `gh api graphql --paginate` loops on `pageInfo`/`endCursor` automatically (no fixed `--limit` to
   keep bumping — the treadmill [#852](https://github.com/merickvaughn/lifting-logbook/issues/852) warns
   against), and the completeness guard refuses to commit an incomplete snapshot:
   ```bash
   mkdir -p .claude/backups
   STAMP=$(date +%Y-%m-%d-%H%M%S)
   SNAP=".claude/backups/project-epic-snapshot-$STAMP.json"
   # One line-delimited JSON object per item: id, issue number/title, and every single-select
   # field value (Epic, Status, Priority, …) so restore works whichever field is later mutated.
   gh api graphql --paginate -f query='
     query($endCursor: String) {
       node(id: "PVT_kwDOEecHO84BeFl_") { ... on ProjectV2 {
         items(first: 100, after: $endCursor) {
           pageInfo { hasNextPage endCursor }
           nodes { id content { ... on Issue { number title } }
             fieldValues(first: 20) { nodes { ... on ProjectV2ItemFieldSingleSelectValue {
               name field { ... on ProjectV2SingleSelectField { name } } } } } } } } } }' \
     --jq '.data.node.items.nodes[] | {id, number: .content.number, title: .content.title,
       fields: [.fieldValues.nodes[] | select(.name) | {field: .field.name, value: .name}]}' \
     > "$SNAP"
   # Completeness check (#857): snapshot line count must equal the live project item count, or the
   # snapshot truncated — do NOT run the mutation until the mismatch is understood.
   SNAP_ITEMS=$(wc -l < "$SNAP")
   LIVE_ITEMS=$(gh api graphql -f query='query { node(id: "PVT_kwDOEecHO84BeFl_") { ... on ProjectV2 { items { totalCount } } } }' --jq '.data.node.items.totalCount')
   echo "snapshot: $SNAP_ITEMS items   live: $LIVE_ITEMS items"
   if [ "$SNAP_ITEMS" -eq "$LIVE_ITEMS" ]; then
     git add "$SNAP"
     git commit -m "[chore] Snapshot project Epic assignments before option mutation"
   else
     echo "ERROR: snapshot incomplete ($SNAP_ITEMS of $LIVE_ITEMS captured) — do NOT proceed; investigate."
   fi
   ```
2. Run the `updateProjectV2Field` mutation with the full desired option list (existing names + new/changed).
3. Capture the new option IDs from the mutation response and update **all three places these IDs are cached**, in the same PR as the snapshot — all must match the live API:
   - the **Epic options** table above;
   - [`.claude/propose.json`](.claude/propose.json) — the `epics` array (consumed by `/propose`);
   - [`.claude/hook-config.json`](.claude/hook-config.json) — the `epic_options` map (consumed by the `post-tool-use.py` project-board hook, which prints them verbatim with no live fetch).

   > `hook-config.json` was the cache omitted in the 2026-05-10 mutation, which left the issue/PR hook suggesting dead Epic option IDs until [#627](https://github.com/merickvaughn/lifting-logbook/issues/627). Do not skip it.

   Then confirm the three caches actually agree, before committing:
   ```bash
   node scripts/check-board-id-sync.mjs
   ```
   It cross-checks the project node ID, the Epic/Status field IDs, all 10 Epic option IDs, the owner,
   the project number, the Done option ID and the milestone titles across the three files — and catches a partial hand-edit
   *within* CLAUDE.md, where the node ID alone appears six times. Note it is a **drift** check, not a
   **liveness** check: it proves the three caches agree with each other, not that they match the live
   API — that part is still on you, per this step's opening line. It also runs in CI, so a partial
   refresh fails the PR ([#865](https://github.com/merickvaughn/lifting-logbook/issues/865)).
4. Restore assignments by reading the snapshot (one JSON object per line) and re-issuing `gh project item-edit` for each item: for each line, take the `fields[]` entry whose `field` is the mutated field (e.g. `Epic`), map its `value` (the option name) → the new option ID, and edit the item by its `id`.

If a mutation runs without a prior snapshot commit, stop and recover from the latest snapshot in `.claude/backups/` before continuing any other work.

> **Milestones drift the same way, via a different trigger.** Milestones aren't a ProjectV2 single-select field, so a new milestone isn't created by the `updateProjectV2Field` mutation above — but the table below and the `milestones` arrays in `.claude/hook-config.json` and `.claude/propose.json` are just as easy to leave stale when a new milestone is created via `gh api repos/.../milestones` or the web UI. Update all three in the same PR that adds a milestone. `scripts/check-board-id-sync.mjs` compares the milestone **titles** across all three and fails CI if they diverge (the numbers live only in the table below, so they are not cross-checkable).

**Milestones:**

| Title | Number |
|---|---|
| v0.1 — Foundation | `1` |
| v0.2 — Core API | `2` |
| v0.3 — Client Applications | `3` |
| v0.4 — Alpha Release | `4` |

**Workflow — run after `gh issue create`:**

Set the milestone (step 1 below) and add exactly one `epic:<slug>` label, for example
`gh issue create … --milestone "v0.4 — Alpha Release" --label epic:api-implementation`.
[`.github/workflows/project-board.yml`](.github/workflows/project-board.yml) then does steps 2–3
on GitHub's side: it adds every opened issue to project 2, and sets the Epic from the label using
the option IDs in `.claude/hook-config.json`. The slug is the Epic name in lower case with `&` as
`and` and other punctuation as `-`; `node scripts/project-board-epic.mjs --list` prints all ten
labels. With no `epic:` label the issue lands on the board with no Epic, and the run carries an
"Epic not set" notice. An unknown label or two `epic:` labels fail the run, which lists the valid
labels. This works from sessions whose GitHub access can't reach the board ([#1385](https://github.com/merickvaughn/lifting-logbook/issues/1385)).
Token: [`docs/operations/project-board-token.md`](docs/operations/project-board-token.md).

The commands below are the fallback, for when the workflow fails or the token has expired:

```bash
# Requires project scope — add once if needed: gh auth refresh -s project

# 1. Set milestone (use the milestone title)
gh issue edit <N> --milestone "<milestone-title>"

# 2. Add issue to project, capture item ID
TMPFILE="tmp_$$.json"
gh project item-add 2 --owner merickvaughn --url <issue-url> --format json > "$TMPFILE"
ITEM_ID=$(node -e "const d=JSON.parse(require('fs').readFileSync('$TMPFILE','utf8')); console.log(d.id);")
rm -f "$TMPFILE"

# 3. Set Epic field
gh project item-edit --project-id PVT_kwDOEecHO84BeFl_ --id "$ITEM_ID" \
  --field-id PVTSSF_lADOEecHO84BeFl_zhYiZmg \
  --single-select-option-id <option-id>
```

If `--format json` is not supported by the installed `gh` version, fall back to the GraphQL API via `gh api graphql`.

---

## Standard Issue Workflow

> **Prerequisite:** ensure the issue is already in the Lifting Logbook project with an Epic set (see above).

1. Read the issue body and acceptance criteria: `gh issue view <N>`
2. Create a branch: `git checkout -b <type>/issue-<N>-<slug>` (see Branch Naming)
3. Move the issue to **In Progress** on the project board:
   ```bash
   # Resolve this issue's project-item ID directly — no board enumeration, so it never truncates (#852)
   ITEM_ID=$(gh api graphql -f query='query($number:Int!){repository(owner:"merickvaughn",name:"lifting-logbook"){issue(number:$number){projectItems(first:10){nodes{id project{number}}}}}}' -F number=<N> --jq '.data.repository.issue.projectItems.nodes[]|select(.project.number==2)|.id')
   gh project item-edit --project-id PVT_kwDOEecHO84BeFl_ --id "$ITEM_ID" \
     --field-id PVTSSF_lADOEecHO84BeFl_zhYiZk8 \
     --single-select-option-id a5322fc5
   ```
4. Implement the changes
5. Commit with `Closes #<N>` in the message (see Commit Format)
6. Push: `git push -u origin <branch>`
7. Open a PR: `gh pr create --title "<prefix> <title>" --body "..."`
8. After PR approval, merge with a single command. `main` has required a GitHub **merge queue**
   since [#695](https://github.com/merickvaughn/lifting-logbook/issues/695), so this doesn't merge
   the PR directly. Per `gh pr merge --help`, targeting a merge-queue branch needs no strategy flag
   at all: if required checks haven't finished, the call enables auto-merge; once they pass, the PR
   is added to the queue, which performs the actual squash merge (confirmed live on
   [PR #879](https://github.com/merickvaughn/lifting-logbook/pull/879), 2026-08-01). `--squash` is
   still accepted and still describes the eventual merge method, so keep passing it:
   ```bash
   gh pr merge <N> --squash
   ```
   Don't expect the PR to be merged the instant the command returns — see ["Merge enqueues instead of
   landing"](docs/runbooks/ci-and-merge-queue.md#merge-enqueues-instead-of-landing--github-merge-queue-on-main) for how to check queue position/state, and the `--admin` flag for an
   emergency bypass. Branch deletion is unaffected either way: the repo has `delete_branch_on_merge`
   enabled ([#841](https://github.com/merickvaughn/lifting-logbook/issues/841); verify live with
   `gh api repos/merickvaughn/lifting-logbook --jq .delete_branch_on_merge` → `true`), so GitHub
   deletes the remote branch server-side the instant the merge lands, queued or direct. Do **not** add
   `--delete-branch` or a manual `gh api -X DELETE .../git/refs/heads/<branch>` — the ref is already
   gone by then, so an explicit delete now 422s. Omitting `--delete-branch` also retires the
   worktree-squatting-`main` failure class: without it, the merge does no local checkout, so a
   worktree holding `main` can no longer abort it. Any open PRs stacked on (based on) the merged
   branch are auto-retargeted to `main` by GitHub when the branch is deleted.
9. Move the issue to **Done** on the project board:
   ```bash
   # Resolve this issue's project-item ID directly — no board enumeration, so it never truncates (#852)
   ITEM_ID=$(gh api graphql -f query='query($number:Int!){repository(owner:"merickvaughn",name:"lifting-logbook"){issue(number:$number){projectItems(first:10){nodes{id project{number}}}}}}' -F number=<N> --jq '.data.repository.issue.projectItems.nodes[]|select(.project.number==2)|.id')
   gh project item-edit --project-id PVT_kwDOEecHO84BeFl_ --id "$ITEM_ID" \
     --field-id PVTSSF_lADOEecHO84BeFl_zhYiZk8 \
     --single-select-option-id 0112fb7c
   ```
10. Pull main: `git checkout main && git pull`
11. Close the issue if not auto-closed: `gh issue close <N>`
12. Update journals and tracking:
    - **Project journal** (`sessions/lifting-logbook/`): write or update this session's **stub** per the global journal workflow (see [Engineering Journal](#engineering-journal)) — PR merged, decisions made
    - **Meta journal** (`sessions/meta/`): update if `CLAUDE.md` was modified or a new platform constraint was discovered
    - **ROADMAP.md**: if this PR completes a work stream listed in a milestone's Active Work table, move that row to the milestone's Shipped table; if the Active Work table becomes empty, replace it with `| *(all shipped)* | | |`
    - **Proposal Status**: if this PR ships, accepts, or declines a proposal, update the `**Status:**` field in the matching `docs/proposals/*.md` file **and** its ROADMAP.md Proposals-table row in the same PR, so the proposal file and the roadmap never diverge. Accepting a proposal also adds its acceptance criteria to the [specification catalogue](docs/spec/README.md) as `proposed` entries, and shipping it makes those entries `accepted` ([ADR-060](docs/adr/ADR-060-specification-catalogue.md) decision 5)
    - **Specification catalogue**: if this PR changes what the app must do, it adds, edits, supersedes or retires the matching entries in `docs/spec/` (see [Specification catalogue](#specification-catalogue))
13. Write the stub's `<!-- next-session-context -->` block and display it as the closing output of the session

### Waiting on a deploy

**Staging has no approval gate.** The `staging` environment has no protection rules, so a session
waiting on staging is waiting on CI or the deploy mutex. Don't describe that wait as needing approval.

**Production is the only gate.** In a `Deploy` run, `deploy-production` pauses at
`environment: production` until `brownm09` approves. Find the run with
`gh run list --workflow Deploy --branch main --status waiting`, and always give the owner its URL:
`https://github.com/merickvaughn/lifting-logbook/actions/runs/<run-id>`.

`gh` is signed in as that reviewer, so a session can approve through the
[`pending_deployments` API](https://docs.github.com/en/rest/actions/workflow-runs#review-pending-deployments-for-a-workflow-run),
and GitHub records the approval under the owner's name. **A session may approve for the owner only
when both of these hold:**

1. **The `plan-production` summary reads `No changes.`** Read it on the run page. The API and the
   job log don't carry it, and the job stays green when `terraform plan` fails, so a passing check
   proves nothing.
2. **The session can account for the whole release.** That means every commit since the last
   successful production deployment, not just the merge that started this run: cancelled runs leave
   their merges for the next one (83157d3 took 29 commits and a migration to production at once).
   Read each change in the range, including any migration, and be able to say what it does and why
   it belongs in this release:
   ```bash
   LAST=$(gh api graphql -f query='query{repository(owner:"merickvaughn",name:"lifting-logbook"){deployments(environments:["production"],first:20,orderBy:{field:CREATED_AT,direction:DESC}){nodes{commitOid latestStatus{state}}}}}' --jq '[.data.repository.deployments.nodes[]|select(.latestStatus.state=="SUCCESS")][0].commitOid')
   git fetch origin main
   git log --oneline "$LAST"..<run-sha>
   git diff --name-only "$LAST" <run-sha> -- apps/api/prisma/migrations infra/terraform
   ```

When both hold, approve with the `POST` command in
[`docs/deploy.md` → Approving a production deploy](docs/deploy.md#approving-a-production-deploy),
using this run's ID and a `comment` saying what was checked. Then tell the owner: the run URL, the
plan result and the commit range.

**Otherwise stop and send the owner the link, with what you found.** That covers a non-empty plan, a
failed plan, a summary you can't read, and a migration or other change you can't account for. Don't
reject the deployment; that's the owner's call. The approval is what applies the release, and
[#540](https://github.com/merickvaughn/lifting-logbook/issues/540) is the incident where one click
applied a production change unrelated to the merge that triggered it.

### REST-endpoint fallback when the shared GraphQL rate limit is exhausted

The `gh pr *` commands the steps above depend on — `gh pr create` (step 7), `gh pr merge`
(step 8), `gh pr view --json`, `gh pr comment` — are **all GraphQL** calls, and this repo's 60+
concurrent worktrees share **one token's GitHub API rate limits**, counted separately for GraphQL
and REST (core). GraphQL can therefore exhaust while the separate **REST (core)** bucket is still
healthy. Motivating incident:
[PR #700](https://github.com/merickvaughn/lifting-logbook/pull/700)'s session (2026-07-05) — `gh pr
create` died with `GraphQL: API rate limit already exceeded` while REST core showed 4999/5000. The
buckets are independent, so when a `gh pr` command fails that way, don't wait for the reset — fall
back to the REST equivalents. (The global
[`CLAUDE.md`](https://github.com/brownm09/dev-env/blob/main/claude/CLAUDE.md) documents the rate-limit
*hazard*; the steps below are the *mitigation*.)

- **Judge the error from the failing call, not from a `gh api rate_limit` reading.** A `gh pr`
  command that fails with `API rate limit already exceeded` is the evidence: fall back to the REST
  calls below. A reading can't confirm or refute that error. One token has two rate-limit counters
  with separate resets, and each `gh api rate_limit` read shows only one of them, often not the one
  rejecting calls. A later call that passes doesn't mean the budget is back either, since some calls
  pass while the busier counter is at 0. Recovery comes at the reset of a counter reading 0; if no
  reading shows 0, the reset time isn't known. Measured in the
  [finding on dev-env#1238](https://github.com/brownm09/dev-env/issues/1238#issuecomment-6671406131);
  the global `CLAUDE.md` states the rule under *Never mutate git state directly* → *GraphQL rate
  limits*.
- **Create a PR** instead of `gh pr create` — write the body to a scratch file first so backticks
  aren't mangled by the shell:
  ```bash
  gh api -X POST repos/merickvaughn/lifting-logbook/pulls \
    -f title="[docs] ..." -f head="<branch>" -f base=main \
    -F body=@C:/Users/brown/.claude/scratch/pr-body.md
  ```
- **Merge.** `gh pr merge <N> --auto --squash` is a single lightweight GraphQL call that arms GitHub
  to squash-merge once checks pass — try it first. If that call itself fails with a rate-limit
  error, merge over REST — GitHub still deletes the branch server-side, since
  `delete_branch_on_merge` is enabled, so there is no explicit ref-delete (it would 422):
  ```bash
  gh api -X PUT repos/merickvaughn/lifting-logbook/pulls/<N>/merge -f merge_method=squash
  ```
- **Inspect PR state** instead of `gh pr view --json`:
  ```bash
  gh api repos/merickvaughn/lifting-logbook/pulls/<N>
  ```

---

## Branch Naming

| Issue type | Pattern | Example |
|---|---|---|
| chore / scaffold | `chore/issue-<N>-<slug>` | `chore/issue-2-root-tooling` |
| feature | `feat/issue-<N>-<slug>` | `feat/issue-5-core-migration` |
| infrastructure | `infra/issue-<N>-<slug>` | `infra/issue-16-ci-pipeline` |
| documentation | `docs/issue-<N>-<slug>` | `docs/issue-15-shared-types` |
| bug fix | `fix/issue-<N>-<slug>` | `fix/issue-22-auth-token-expiry` |

---

## Commit Message Format

```
[<type>] <imperative-mood description>

<body — optional, for non-obvious decisions or multi-part changes>

Closes #<N>
```

**Types:** `chore`, `feat`, `fix`, `docs`, `infra`, `test`, `refactor`

**Example:**
```
[chore] Initialize Turborepo monorepo with workspace structure

Converts root package.json to private workspaces, adds turbo.json pipeline,
and creates directory skeleton with .gitkeep placeholders.

Closes #1
```

---

## PR Conventions

- **Title format:** `[<type>] <description>` (matching the commit type prefix)
- **Body:** Summary paragraph + Acceptance Criteria checklist (copy from issue) + test instructions
- **Merge strategy:** Squash merge only — keeps `main` history linear
- **Branch cleanup:** Automatic — `delete_branch_on_merge` is enabled ([#841](https://github.com/merickvaughn/lifting-logbook/issues/841)), so GitHub deletes the remote branch server-side on merge. Don't pass `--delete-branch` or run a manual `gh api -X DELETE .../git/refs/heads/<branch>` (it would 422); just `gh pr merge <N> --squash` per Standard Issue Workflow step 8. Any PRs stacked on the merged branch are auto-retargeted to `main`.

---

## Files to Never Read

These files are large and never need to be read directly:

- `package-lock.json` — 8,000+ lines; commit it without reading it
- `node_modules/**` — never relevant
- `.turbo/**` — build cache, never relevant

---

## Worktree Setup

Claude Code creates git worktrees under `.claude/worktrees/` when running tasks in isolation.
A new worktree has its own directory but **does not inherit a working `node_modules`** from the
main repo. Before the first commit in a worktree, always run:

```bash
npm install
```

**Why this is required:**

- The pre-commit hook (`npx turbo run lint`) needs `turbo`, which is a native binary downloaded
  during the `postinstall` script. Without `npm install`, the hook fails with
  `Error: spawnSync ... EUNKNOWN` or `%1 is not a valid Win32 application`.
- On Windows, worktrees under paths containing `.claude` cannot spawn the native `turbo.exe`
  from that path. `.husky/pre-commit` works around this by setting `TURBO_BINARY_PATH` to
  the main repo root's turbo binary — but this only works if `npm install` has been run in the
  worktree first, so that `npx turbo` resolves correctly. See [ADR-022](docs/adr/ADR-022-monorepo-docker-build-strategy.md) for broader context on why the toolchain is sensitive to install state.

**Symptom if skipped:** `Lint failed. Commit aborted.` or a Node.js `EUNKNOWN` crash on the first
`git commit`.

**Recovery after a failed `npm ci` (EUSAGE) + `npm install`:** when a lockfile-drift `npm ci`
fails mid-install and you recover with `npm install`, the worktree-local `node_modules/turbo` can
be left **missing or incomplete** — the test suite may have kept running via the *global* `turbo`,
masking the gap. The next `git commit` then fails the `.husky/pre-commit` lint hook with
`Lint failed. Commit aborted.` **even though `npx turbo run lint` passes standalone** (the hook
requires the worktree-local `turbo` via `TURBO_BINARY_PATH`, not the global one). The fix is a
clean **`npm ci`** once the lockfile is back in sync — *not* another `npm install`, which can
leave the same partial-extract state. Motivating incident: the #570/#571 session (Windows, Node 20).

**Worktrees share one turbo cache on this machine.** The `TURBO_CACHE_DIR` user environment
variable points every worktree at `%USERPROFILE%\.cache\turbo`, so a `build`, `lint` or
`typecheck` another worktree already ran replays as `cache hit`. A weekly scheduled task keeps it
under 10 GB. CI doesn't set the variable and keeps its own `.turbo` cache. Setup, undo and the
alternatives rejected: [`docs/runbooks/windows-local-dev.md`](docs/runbooks/windows-local-dev.md#shared-turbo-cache-across-worktrees-local-only) ([#1968](https://github.com/merickvaughn/lifting-logbook/issues/1968)).

**Workspace libraries build automatically for `dev` — but not for every path.** `packages/core`,
`packages/types`, `packages/api-client`, `packages/view-models` and `packages/design-tokens` are
consumed through `"main": "dist/index.js"`, so
anything importing them loads the **compiled `dist`**, never the TypeScript source. `turbo.json`'s
`dev` task depends on `^build` ([#944](https://github.com/merickvaughn/lifting-logbook/issues/944)),
so `npm run dev` builds those libs before starting any dev target and can no longer serve a stale
`dist` — a checkout once ran a seven-week-old `packages/core` that still emitted a lift-import
validation message [#912](https://github.com/merickvaughn/lifting-logbook/pull/912) had already
deleted. `npm run dev` is unfiltered `turbo run dev`, so this covers **all three** dev targets:
`apps/api` (`nest start --watch`), `apps/web` (`next dev`) and `apps/mobile` (`expo start`, which
depends on all five workspace libraries). `scripts/check-turbo-dev-build-dep.mjs` guards that dependency in CI.

> Because `dev` now depends on `^build`, a workspace library that fails to build blocks **every**
> dev target rather than silently serving a stale `dist` — which is the point, but it also means a
> torn `node_modules` (see the torn `npm install` bullet under Platform & Environment) or a mid-refactor type error in
> `packages/core` stops `apps/web` from starting at all. To bypass turbo's graph entirely, run the
> app's own dev script directly: `cd apps/web && npm run dev` invokes `next dev` with no build step.

The **e2e** path is separate and still manual — build the libs explicitly before running
Playwright in a fresh worktree (tracked in [#849](https://github.com/merickvaughn/lifting-logbook/issues/849)):

```bash
npx turbo run build --filter=@lifting-logbook/core --filter=@lifting-logbook/types --filter=@lifting-logbook/api-client --filter=@lifting-logbook/view-models
```

**Those five packages keep their build info in `dist/`** (`dist/tsconfig.tsbuildinfo`), so deleting
`dist/` deletes both. They set `composite: true`, and build info that outlives its `dist/` makes `tsc`
skip emit: `packages/types/dist` came back with `api.d.ts` and `index.js` but no `index.d.ts`, which
then failed `api-client`'s build with a misleading `TS7016`, and the shared turbo cache stored such a
build for every worktree ([#2356](https://github.com/merickvaughn/lifting-logbook/issues/2356)). A
checkout built before that change still has a `tsconfig.tsbuildinfo` at each package root; remove it
along with `dist/`:

```bash
find packages apps -maxdepth 3 -name "*.tsbuildinfo" -not -path "*/node_modules/*" -delete
```

---

## CLI Scripting Checklist

Before writing a `gh` or other CLI automation script:

1. Run `<command> --help` first to confirm flag names and syntax
2. Confirm which JSON tools are available (`jq` is NOT available — use `node -e`)
3. Confirm temp file location (`C:/Users/brown/.claude/scratch/`, not `/tmp/` or a project repo directory)
4. Check whether any additional `gh` auth scopes are needed

---

## Proposals and Roadmap

### /propose workflow

Run `/propose <one-line idea>` from the repo root to introduce a new feature or change.
The skill handles the full flow: clarifying questions → proposal doc → GitHub issue → ROADMAP entry → PR.

Do not create `docs/proposals/` files or ROADMAP entries manually unless `/propose` is
unavailable. The skill ensures the issue, epic, and milestone are assigned consistently.
It sets the Epic by following *Workflow — run after `gh issue create`* above, so the issue it
creates needs one `epic:<slug>` label (`.claude/propose.json` → `github_project.epic_label`).

### docs/proposals/ convention

- Files live at `docs/proposals/YYYY-MM-DD-<slug>.md`
- The master template is at `dev-env/claude/templates/proposal.md` — do not duplicate it here
- Statuses: `draft` → `accepted` → `shipped` | `declined`
- Update the `**Status:**` field in the proposal file when status changes
- When a proposal is `accepted`, add its acceptance criteria to the specification catalogue as
  `proposed` entries; when it is `shipped`, make those entries `accepted` (ADR-060 decision 5)
- Update the linked issue's milestone or labels to match if scope changes

### Specification catalogue

`docs/spec/` says what the app must currently do ([ADR-060](docs/adr/ADR-060-specification-catalogue.md)).
**A PR that changes required behaviour updates the matching catalogue entries in the same PR.** How
to add, supersede or retire an entry, why IDs are never reused, and what to do when code contradicts
an entry are in [`docs/spec/README.md`](docs/spec/README.md).

### ROADMAP.md maintenance

- `ROADMAP.md` at the repo root is the editorial view; it is **not** a GitHub mirror
- `/propose` appends rows to the correct milestone's **Proposals** table automatically
- Update the **Active Work** tables manually when: an item starts, completes, or moves milestones
- Material milestone-scope changes (dropping or moving items) require a PR with an explicit
  explanation — same bar as material changes to `docs/PRD.md`

---

## Coding Standards

App-level coding standards are in `docs/standards/`. Each file is a self-contained rule with
rationale, examples, and enforcement notes. Existing standards:

| File | Applies to | Rule |
|---|---|---|
| [`docs/standards/fetch-cache-semantics.md`](docs/standards/fetch-cache-semantics.md) | `apps/web` Server Components | All `fetch()` calls must specify `{ cache: 'no-store' }` or `{ next: { revalidate: N } }` explicitly |
| [`docs/standards/error-fallback-test-coverage.md`](docs/standards/error-fallback-test-coverage.md) | all packages and apps | Error-swallowing fallbacks (`.catch(() => default)`, `?? default`, try/catch returning neutral) require a data-level assertion, a paired success-path test, or a documented structure-only comment |
| [`docs/standards/training-max-precision.md`](docs/standards/training-max-precision.md) | all packages and apps | Directly-known training-max weights are never rounded; formula-derived estimates floor to the nearest plate increment; computed per-workout weights round to the nearest *loadable* plate combination |

When implementing `apps/web`, read the relevant standards before writing any `fetch()` calls.

---

## Testing

Run the full test suite across all workspaces from the repo root, through dev-env's machine-wide
test slot:

```bash
py -3 ~/.claude/scripts/test-slot.py -- npm test
```

The slot holds the run until fewer full suites are running on this machine, then returns
`npm test`'s exit code; with a slot free it starts at once and prints nothing extra. A queued run
prints a `[test-slot]` status line on stderr and can wait tens of minutes, so **run it in the
background** (`run_in_background`). Leave single-workspace and single-file commands (below) and CI
unwrapped: the slot is for whole suites. How it works and its limits: dev-env
[ADR-169](https://github.com/brownm09/dev-env/blob/main/docs/adr/169-machine-wide-test-slot-limit.md)
([#1674](https://github.com/merickvaughn/lifting-logbook/issues/1674)).

**A mobile-only diff runs the mobile workspaces' tests and the typecheck locally, not the full
suite.** A diff is mobile-only when every file `git diff --name-only origin/main...HEAD` lists
(plus any uncommitted file) is under `apps/mobile/`, `packages/view-models/` or
`packages/design-tokens/`. Run, in the background:

```bash
py -3 ~/.claude/scripts/test-slot.py -- npx turbo run test --concurrency=1 --filter=@lifting-logbook/mobile --filter=@lifting-logbook/view-models
npx turbo run typecheck --concurrency=2
```

When `packages/view-models/` changed, add `--filter=@lifting-logbook/web`, since `apps/web` imports
it. When `packages/design-tokens/` changed, also run guard 10 below; the package has no tests of its
own, and the mobile tests load its source. Keep `--concurrency=1`, and keep the win32
`maxWorkers: 4` in the mobile and view-models Jest configs: without them the same test run peaked
at 9.4 GB and took this machine to 99% memory; with them it peaked at 2.6 GB and finished in half
the time ([#3227](https://github.com/merickvaughn/lifting-logbook/issues/3227)). These commands leave Docker stopped: the full suite starts it
for the API database tests (4.7 GB on this machine), and the `docker_test_commands` patterns in
`.claude/hook-config.json` don't match a filtered run. CI still runs the full suite on every PR
([#3217](https://github.com/merickvaughn/lifting-logbook/issues/3217)).

**A diff of Markdown files only** runs what reads them, not the full suite: guards 4, 13 and 17
below when it touches `CLAUDE.md`, `docs/` or `.claude/`, plus each test that
`git grep -l '<file name>' -- apps packages scripts` lists. If that lists an `apps/api` test (one
reads `docs/runbooks/prd-metrics.md`), run the full suite. If it lists nothing, no further local
test is needed.

**Run the full suite locally for any other diff**, including one that touches the root
`package.json`, `package-lock.json`, `turbo.json`, `jest.config.base.js` or `tsconfig.base.json`,
anything under `packages/core`, `packages/types` or `packages/api-client`, or a CI workflow.

Type-checking runs as a separate Turbo task. ts-jest runs **transpile-only** for speed (see
[#651](https://github.com/merickvaughn/lifting-logbook/issues/651)), so a dedicated `tsc --noEmit` gate
owns type-checking for `core` and `web`. It is a **blocking CI gate** (CI runs
`turbo run lint typecheck test`) — run it before opening a PR:

```bash
npm run typecheck
```

**Prerequisites:**
- Run `npm run build` first if you have touched compiled output (e.g., API controllers, shared types in `packages/types`).
- The API DB E2E suite (`apps/api/src/programs/programs.db.e2e.spec.ts`) auto-provisions Postgres via Testcontainers in `apps/api/jest.global-setup.js`. Docker Desktop must be running; no `DATABASE_URL` configuration is required locally. In CI, the existing service container provides `DATABASE_URL` and globalSetup uses it directly.
- **A session doesn't need to start Docker by hand.** dev-env's `pre-tool-use-docker-start.py` hook starts Docker Desktop before any command matching `docker_test_commands` in `.claude/hook-config.json` (API, root, and unfiltered test runs, with or without the `test-slot.py` wrapper), and leaves it stopped for `web`, `core`, `types`, `mobile`, `api-client` and `LIFTING_SKIP_DB_E2E` runs ([dev-env ADR-158](https://github.com/brownm09/dev-env/blob/main/docs/adr/158-docker-lifecycle-outside-the-app-process-tree.md), [#1178](https://github.com/merickvaughn/lifting-logbook/issues/1178)).
- **When Docker is down:** globalSetup hard-fails with a multi-line actionable message naming three recovery options (fix Docker, use `docker-compose.test.yml`, or set `LIFTING_SKIP_DB_E2E=1`, as in `LIFTING_SKIP_DB_E2E=1 npm test -w @lifting-logbook/api` or `LIFTING_SKIP_DB_E2E=1 npx turbo run test --filter=@lifting-logbook/api`; turbo's strict env mode passes it on only because `turbo.json`'s `test` task lists it in `env`, [#1167](https://github.com/merickvaughn/lifting-logbook/issues/1167)). The escape hatch is only valid when the diff under test touches no DB code (no changes under `apps/api/prisma/`, no repository changes); cite [issue #394](https://github.com/merickvaughn/lifting-logbook/issues/394) in the PR body when it is used. See [`docs/testing/e2e-coverage.md`](docs/testing/e2e-coverage.md) for the full recovery procedure.

Individual workspaces can be verified independently:

```bash
npm test -w @lifting-logbook/core
npm test -w @lifting-logbook/api
npm test -w @lifting-logbook/web
```

### apps/web Playwright E2E (local)

`apps/web` has two test layers. `npm test -w @lifting-logbook/web` runs Jest unit/component tests only. A separate Playwright suite lives in `apps/web/e2e/` and runs in CI's "Playwright E2E" job — it does **not** run as part of `npm test`.

**Run it locally before pushing whenever a change touches `apps/web` and any of the following:**

- UI display strings (headings, button labels, link text)
- `aria-label` values on inputs or regions
- Role names, tab labels, dialog titles
- Any string a Playwright `getByLabel` / `getByRole` / `locator('text=...')` call might match

```bash
# From the repo root — playwright.config.ts auto-starts mock-api + next dev on per-run dynamic ports (#746)
npm run test:e2e -w @lifting-logbook/web
```

Playwright browsers must be installed once (`npx playwright install chromium`; CI uses the `--with-deps` form for its Linux runner — that flag is a no-op on Windows). The config handles all env vars (dummy Clerk keys, `DEV_AUTH_TOKEN`, `API_URL`) so no manual setup is needed. The motivating incident is [#444](https://github.com/merickvaughn/lifting-logbook/issues/444) / PR #438, where an aria-label rename (`Back Squat` → `Squat`) passed Jest but broke the smoke spec and was only caught by CI.

Local runs warm every page before the first test ([`apps/web/e2e/warmup.global-setup.ts`](apps/web/e2e/warmup.global-setup.ts)); `E2E_SKIP_WARMUP=1` skips it for one spec against a warm `.next`. A new page with a dynamic segment needs a value in `SEGMENT_VALUES` in [`apps/web/e2e/warmup-routes.ts`](apps/web/e2e/warmup-routes.ts). Keep every e2e host on `127.0.0.1`, never `localhost`. How the warmup works, and troubleshooting for a webServer that won't start or times out, a click stuck at "visible, enabled and stable", a test that fails in `browserContext.newPage` (Chromium out of memory), `Tearing down "context" exceeded the test timeout` (a disk stall), a step that times out though its target is in the snapshot, `ECONNREFUSED`, and how `--workers=N` gives each worker a mock API of its own: [`docs/runbooks/playwright-e2e.md`](docs/runbooks/playwright-e2e.md) (#698, #1049, #1425, #2373, #2482, #1781, #741, #746).

### Repository guards

Each guard runs in CI (`ci.yml` → `lint-and-test`); run it locally before pushing a change of the kind listed. What each checks and why it exists: [`docs/runbooks/repo-guards.md`](docs/runbooks/repo-guards.md).

| # | Run when you change | Command |
|---|---|---|
| 1 | `apps/web/Dockerfile`, or the root `package.json`'s `turbo` devDependency ([details](docs/runbooks/repo-guards.md#turbo-version-pin-sync-dockerfile--packagejson)) | `node scripts/check-turbo-version-sync.mjs` |
| 2 | An OTLP/Loki endpoint or its wiring: `deploy.yml`, the `*-otel-collector.yaml` values, the Cloud Run collector config. Endpoints live only in `infra/observability/grafana-endpoints.env` ([details](docs/runbooks/repo-guards.md#grafana-otlploki-endpoint-single-source)) | `node scripts/check-grafana-endpoint-sources.mjs` |
| 3 | Either otel-collector config (Cloud Run file or the GKE configmap's `config.yaml`) ([details](docs/runbooks/repo-guards.md#otel-collector-config-sync-cloud-run--gke)) | `node scripts/check-otel-config-sync.mjs` |
| 4 | A board ID in `CLAUDE.md`, `.claude/propose.json` or `.claude/hook-config.json`; always as step 3 of the Backup-and-restore procedure ([details](docs/runbooks/repo-guards.md#board-id-cache-sync-claudemd--claudejson)) | `node scripts/check-board-id-sync.mjs` |
| 5 | `turbo.json`'s `dev` task, which must keep depending on `^build` ([details](docs/runbooks/repo-guards.md#turbo-dev-workspace-library-build-turbojson)) | `node scripts/check-turbo-dev-build-dep.mjs` |
| 6 | `turbo.json`'s `lint`/`build` inputs, a workspace's `lint` script, or a new source directory or root file. Files a custom ESLint rule reads from outside a workspace go into `lint.inputs` by hand ([details](docs/runbooks/repo-guards.md#turbo-lintbuild-inputs-turbojson)) | `node scripts/check-turbo-task-inputs.mjs && node --test scripts/check-turbo-task-inputs.test.mjs` |
| 7 | A theme, an accent, a timer dial phase, or what the dial strokes. A seventh phase touches several records; the list is in the details ([details](docs/runbooks/repo-guards.md#rest-timer-dial-phase-colors-timerdialmodulecss--globalscss)) | `node scripts/check-timer-phase-colors.mjs && node --test scripts/check-timer-phase-colors.test.mjs` |
| 8 | A theme, a macrocycle status, or a `--color-status-*` token ([details](docs/runbooks/repo-guards.md#macrocycle-status-colors-assignstepmodulecss--globalscss)) | `node scripts/check-macrocycle-status-colors.mjs && node --test scripts/check-macrocycle-status-colors.test.mjs` |
| 9 | A `var(--…)` use or a token in `globals.css`. A new token goes in every theme block, or in `:root` if it doesn't vary by theme ([details](docs/runbooks/repo-guards.md#undefined-css-custom-properties-appsweb)) | `node scripts/check-css-custom-properties.mjs && node --test scripts/check-css-custom-properties.test.mjs` |
| 10 | A token in `globals.css` or `packages/design-tokens/src/tokens.ts`, or a new theme. Change both files ([details](docs/runbooks/repo-guards.md#design-tokens-globalscss--packagesdesign-tokens)) | `node scripts/check-design-tokens.mjs && node --test scripts/check-design-tokens.test.mjs` |
| 11 | A route, a DTO, or a `packages/types` type a route takes or returns. Regenerate with `npm run openapi -w @lifting-logbook/api` and commit the file ([details](docs/runbooks/repo-guards.md#openapi-spec-appsapiopenapiv1json)) | `npm run openapi:check -w @lifting-logbook/api` |
| 12 | A theme, a text, surface or accent color token, or a program purpose badge color ([details](docs/runbooks/repo-guards.md#theme-text-contrast-globalscss)) | `node scripts/check-theme-contrast.mjs && node --test scripts/check-theme-contrast.test.mjs` |
| 13 | A `gh` or GraphQL query that reads project board items, in a script, workflow or `CLAUDE.md` snippet ([details](docs/runbooks/repo-guards.md#board-queries-that-truncate-scripts-claudemd-claude-github-docs)) | `node scripts/check-board-enumeration.mjs && node --test scripts/check-board-enumeration.test.mjs` |
| 14 | An `outline` in `apps/web`. A rule that removes one says why on the same line: `/* focus shown by: … */` ([details](docs/runbooks/repo-guards.md#keyboard-focus-ring-appsweb)) | `node scripts/check-focus-outline.mjs && node --test scripts/check-focus-outline.test.mjs` |
| 15 | A `page.tsx` in `apps/web`. It exports a title, `pageTitle` from `@/lib/page-title`, or says `// page title: redirects only` ([details](docs/runbooks/repo-guards.md#page-titles-appsweb)) | `node scripts/check-page-titles.mjs && node --test scripts/check-page-titles.test.mjs` |
| 16 | A workspace library's `tsconfig.json`, or a new library loaded from `dist` ([details](docs/runbooks/repo-guards.md#library-build-info-inside-dist-packagestsconfigjson)) | `node --test scripts/check-library-build-info.test.mjs` |
| 17 | A `docs/spec/` file, or a test's `// spec:` comment. It reports and never blocks ([details](docs/runbooks/repo-guards.md#specification-traceability-docsspec-tests)) | `node scripts/check-spec-traceability.mjs && node --test scripts/check-spec-traceability.test.mjs` |
| 18 | The root `jest` version, or anything in `patches/` ([details](docs/runbooks/repo-guards.md#jest-cache-read-eperm-patch-patches)) | `node --test scripts/check-jest-transform-cache-read.test.mjs` |

### Coverage Requirements

<!-- When #259 ships: remove the "until then" clause from the frontend row below. Tracked as a checklist item on issue #259. -->

| Change type | Required coverage |
|---|---|
| New API endpoint | In-memory E2E test in the same PR |
| New frontend page or interactive feature | Playwright test once #259 is implemented; until then, a written test plan in the PR body |
| `apps/web` UI string / aria-label / role-name change | Run `npm run test:e2e -w @lifting-logbook/web` locally before pushing (see above) |
| Bug fix | Regression test that fails before the fix and passes after |
| Refactor / docs only | None required — existing tests must pass |

**Blocking rule:** A PR that adds an API endpoint or frontend feature without satisfying the above is not mergeable.

### Failure-tracking rule

Every test failure reported in a pre-PR run must be resolved in one of two ways before `gh pr create`:

1. **Fixed in this PR** (default).
2. **Tracked by an open GitHub issue cited in the PR body** by number — prose explanation alone is not sufficient. If the failure does not yet have an issue, file one before opening the PR.

A label of "pre-existing" without an open-issue link is not acceptable. The motivating incident is [#349 / PR #355](https://github.com/merickvaughn/lifting-logbook/pull/355), where four API suite-load failures were carried as "pre-existing" until a one-line `postinstall` hook fixed the entire class — the rule should have forced the investigation up front. The global equivalent of this rule is tracked in [dev-env#281](https://github.com/brownm09/dev-env/issues/281).

### Skewed-test rule

When a PR adds or modifies a `.catch(() => default)`, `?? default`, or `try { … } catch { return neutral }` in a server component or API boundary, the test coverage for that code path must satisfy one of: (a) a data-level assertion the fallback would not produce, (b) a separate test that fails specifically when the upstream fails, or (c) an inline comment that names the swallowed-fallback source line and explains why structure-only is intentional. See [`docs/standards/error-fallback-test-coverage.md`](docs/standards/error-fallback-test-coverage.md) for the full rule and examples.

### Known test-environment traps

- **`TS7016` on `react-dom/server` in `npm run typecheck`** is an incomplete install (`@types/react-dom` missing), not a code defect. Run a full `npm install`, or `rm -rf node_modules && npm ci`, then re-run ([details](docs/runbooks/windows-local-dev.md#typecheck-ts7016-on-react-domserver--incomplete-install-not-a-code-defect), #769, #777).
- **A test that needs another host timezone sets `TZ` in a child process's `env`** (`spawnSync`/`execFileSync`), never by mutating `process.env.TZ` inside Jest, which is a silent no-op here. A new child script requires [`packages/core/tests/support/registerTsRequire.js`](packages/core/tests/support/registerTsRequire.js) ([details and reference tests](docs/runbooks/windows-local-dev.md#jest-silently-ignores-a-mid-process-processenvtz-mutation-on-this-repos-windows-setup), #894, #899, #901, #1031).

### CI, staging and the merge queue

The stories, diagnoses and command detail for each rule are in [`docs/runbooks/ci-and-merge-queue.md`](docs/runbooks/ci-and-merge-queue.md).

- **`Lint & Test` cancelled at its 20-minute limit:** find the stuck step from the job's step statuses (`gh api repos/merickvaughn/lifting-logbook/actions/runs/<run-id>/attempts/<n>/jobs`), not the log, which can end inside output of a task that passed. A stall in a post-job step is a runner fault: re-run the failed job ([details](docs/runbooks/ci-and-merge-queue.md#lint--test-hit-its-20-minute-limit-find-the-stuck-step-before-reading-the-log), #1597).
- **"no checks reported" on a PR:** check `gh pr view <N> --json mergeable,mergeStateStatus`. A `CONFLICTING` PR fires no `pull_request` events; `git fetch origin`, rebase onto `origin/main` and force-push ([details](docs/runbooks/ci-and-merge-queue.md#ci-not-firing--merge-conflict-silences-github-actions), PR #604).
- **Don't use the `update-branch` API here;** it can merge a stale `main`. Update a behind branch by `git fetch origin` and `git merge origin/main` in a worktree, then push ([details](docs/runbooks/ci-and-merge-queue.md#stale-branch-squash-merge-rejection--update-branch-api-silently-uses-a-stale-main), PR #722).
- **The staging environment lock** ([`scripts/staging-env-lock.py`](scripts/staging-env-lock.py)) holds staging from a run's Terraform apply through its integration tests. A `Lock staging` step waiting on another run is expected, not a hang. After "this job doesn't wait", re-run **all** jobs (`gh run rerun <run-id>`), not only the failed ones. Delete a wedged lock by hand only once its holder has finished. "Staging is not running this run's build" on a first attempt means some run skipped the lock: find it ([details, symptoms and the manual release](docs/runbooks/ci-and-merge-queue.md#staging-overwritten-mid-test--the-staging-environment-lock), #1208, #1216, #1217, #1261). A `cancelled` deploy job now points at a cancelled run, such as a newer push to the same PR ([history](docs/runbooks/ci-and-merge-queue.md#staging-deploy-queue-starvation--cross-pr-mutex-preemption), #673).
- **Staging has two databases:** `pull_request` runs reset and migrate `lifting_logbook_pr`; merge-queue runs and `deploy.yml` migrate the shared `lifting_logbook`, so an unmerged PR's migrations first reach the shared database in the merge queue. Staging data after a PR run is not an app bug, and a failed migration from another branch is rolled back automatically ([details, the routing table and recovery](docs/runbooks/ci-and-merge-queue.md#which-database-each-run-migrates), #1540, #1522).
- **`gh pr merge <N> --squash` enqueues the PR in the merge queue** rather than merging it. Neither `gh pr view` nor `gh pr checks` shows the queue; query `repository.mergeQueue(branch: "main")` over GraphQL. `--admin` bypasses the queue; use it sparingly ([details and the query](docs/runbooks/ci-and-merge-queue.md#merge-enqueues-instead-of-landing--github-merge-queue-on-main), #695, #880, ADR-030).
- **A mobile-only merge-queue entry shows `Playwright E2E`, `DB Integration Tests` and `Staging Integration Tests` as Skipped:** that is the fast lane, not a fault. The `Merge queue lane` job in the entry's `CI` run says which lane it took and why; the repository variable `MERGE_QUEUE_FAST_LANE=off` turns it off ([details](docs/runbooks/ci-and-merge-queue.md#mobile-only-merge-queue-entries-skip-playwright-the-db-tests-and-staging-the-fast-lane), #3548).
- **`autoMergeRequest: null`:** first check whether the PR is in the merge queue; during the hand-off to the queue `null` is expected and needs nothing ([details](docs/runbooks/ci-and-merge-queue.md#automergerequest-null-during-a-merge-queue-hand-off-is-expected--not-a-third-silently-cleared-bug), #942). If it isn't queued, a non-required check's cancelled run or a force-push cleared it: confirm every required context passes (`gh api repos/merickvaughn/lifting-logbook/branches/main/protection/required_status_checks --jq .contexts`, `gh pr checks <N>`) and re-run `gh pr merge <N> --squash`. Re-check `autoMergeRequest` after every force-push to an armed branch ([non-required check](docs/runbooks/ci-and-merge-queue.md#auto-merge-silently-cleared--a-non-required-checks-cancelled-run), #906; [force-push](docs/runbooks/ci-and-merge-queue.md#auto-merge-silently-cleared--a-force-push-to-the-armed-branch), #917).

---

## Observability

This repo runs a full OpenTelemetry + Grafana Cloud stack. The Plan-then-optimize → Pass 3
**Observability** dimension defers to this section (per dev-env [ADR-042](https://github.com/brownm09/dev-env/blob/main/docs/adr/042-plan-risk-dimension-audit-and-observability-section.md)).

### Convention

- **Logging** — `nestjs-pino` (Pino), **structured JSON**, standard Pino levels (runtime-configurable). Configured in [`apps/api/src/app.module.ts`](apps/api/src/app.module.ts). Request/response headers are logged **redact-by-default**: a `serializers` allowlist (`LOGGABLE_REQUEST_HEADERS`) keeps only known-safe headers and drops everything else, so a newly-introduced auth-bearing header cannot leak the way `x-clerk-authorization` did (#767). A `redact.paths` denylist (`remove: true`) remains as a defense-in-depth backstop for the highest-risk bearer headers and cookies ([ADR-033](docs/adr/ADR-033-log-header-allowlist.md)). `/health` is excluded from auto-logging to control Grafana Cloud log spend.
- **Tracing & metrics** — OpenTelemetry NodeSDK in [`apps/api/src/otel.ts`](apps/api/src/otel.ts): `OTLPTraceExporter` + `OTLPMetricExporter` (OTLP/HTTP) with `getNodeAutoInstrumentations()` (HTTP/Fastify, `pg`, Node built-ins). Service name defaults to `lifting-logbook-api`. The web app instruments via `@vercel/otel` ([`apps/web/instrumentation.ts`](apps/web/instrumentation.ts)).
- **Backends** — Grafana Cloud via the OTel Collector: traces → **Tempo**, logs → **Loki**, metrics → **Mimir** (see [ADR-018](docs/adr/ADR-018-observability-stack.md)).
- **Log↔trace correlation** — a Pino `mixin()` injects `trace_id` / `span_id` from the active span into every log line, enabling bidirectional Loki↔Tempo navigation in Grafana.
- **Errors** — domain exceptions are mapped to HTTP responses by the global exception filters in `apps/api/src/common/filters/`, which send the `ApiErrorBody` shape with a kebab-case `code` ([ADR-053](docs/adr/ADR-053-api-error-body-and-codes.md)); request/response logging — including error responses, carrying `trace_id`/`span_id` via the `mixin` — is emitted by `nestjs-pino`/`pino-http` auto-logging. Error spans on the failing request are retained by the tail-based sampling policy ([ADR-020](docs/adr/ADR-020-tail-based-sampling-policy.md)).
- **Client-side write errors** — every `apps/web` mutation invoked from a Client Component (the writes re-exported by `apps/web/lib/client-api.ts`) reports its caught error through [`apps/web/lib/log-client-error.ts`](apps/web/lib/log-client-error.ts) (`logClientError('<op>', err, ctx?)`), which (1) emits a consistent, greppable `[client-mutation] <op> failed` line to the browser console — never a bare `console.error` or an empty `catch {}` — and (2) sends a best-effort same-origin beacon to the [`/api/client-errors`](apps/web/app/api/client-errors/route.ts) route handler, which records the error as an OTel span (`client.mutation.error`, status `ERROR`) so it lands in Grafana (Tempo, retained by the [ADR-020](docs/adr/ADR-020-tail-based-sampling-policy.md) tail-sampling `errors` policy). `apps/web` instruments only the server runtime (`@vercel/otel`, [`apps/web/instrumentation.ts`](apps/web/instrumentation.ts)) — there is no browser OTel SDK, so the same-origin beacon → server-span path is how a browser failure reaches Grafana, and `logClientError` is the single seam it attaches at. Implemented in [#798](https://github.com/merickvaughn/lifting-logbook/issues/798); origin [#783](https://github.com/merickvaughn/lifting-logbook/issues/783). Because the sink is public/unauthenticated and each accepted request records a *retained* ERROR span, [#806](https://github.com/merickvaughn/lifting-logbook/issues/806) added a **same-origin abuse guard** to the route handler: the `Origin` verdict is always tagged on the span (`client.origin.check`), and cross-origin browser beacons are dropped **only** when classified against the `CLIENT_ERROR_ALLOWED_ORIGINS` allowlist **and** `CLIENT_ERROR_DROP_CROSS_ORIGIN=true` (observe-only otherwise, so a false-drop can't silently kill the telemetry — validate `same-origin` in staging Tempo before enabling). Scripted/no-`Origin` abuse is out of scope for the app and belongs to an infra-level rate limit; see the [ADR-020](docs/adr/ADR-020-tail-based-sampling-policy.md) #806 addendum. In staging and production the allowlist is **derived at deploy** from each web service's own Cloud Run URL by the `client_error_guard` input of [`.github/actions/deploy-cloud-run-otel-sidecar`](.github/actions/deploy-cloud-run-otel-sidecar/action.yml) (no hard-coded origin, self-correcting if the URL changes), and enforcement is enabled by setting that action's `client_error_drop_cross_origin` input to `true` in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) — staging then prod, only after staging Tempo confirms legit beacons tag `same-origin` ([#809](https://github.com/merickvaughn/lifting-logbook/issues/809)).

### What the Observability audit dimension must verify for this repo

1. **Raw SQL is NOT auto-traced.** `@prisma/instrumentation` is excluded from the OTel SDK due to an SDK v1/v2 incompatibility ([ADR-024](docs/adr/ADR-024-prisma-otel-sdk-override.md)). Prisma Client ORM calls and any `$queryRaw` / `$executeRaw` emit **no spans**. Any new raw-SQL call site must be wrapped in a **manual span** to remain observable. (There are currently zero raw-SQL usages — this is a forward-looking gate.)
2. **LLM adapters apply NO PII scrubbing to prompts.** The macrocycle planning agent (`apps/api/src/adapters/llm/llm-macrocycle-planning.agent.ts`, on the `ILlmClient` port's Anthropic and OpenAI-compatible clients) sends user context to the provider unscrubbed. New LLM call sites must consider prompt-content exposure before sending or logging. The import suggestions ([#1174](https://github.com/merickvaughn/lifting-logbook/issues/1174)) are the exception to copy: `suggestion-payload.ts` builds an allow-listed payload, replaces custom lift and program names with placeholders, sends notes only on the lifter's opt-in, and the service logs and traces counts only. `suggestion-payload.spec.ts` and the client spec (`apps/api/src/adapters/llm/llm-clients.spec.ts`) fail if a field outside the allow-list is sent.
3. **Header redaction is redact-by-default (allowlist), not a denylist.** Request/response headers are filtered to the `LOGGABLE_REQUEST_HEADERS` allowlist in `app.module.ts`; any header not explicitly marked safe is dropped, and `log-header-allowlist.spec.ts` fails CI if a credential-bearing name is added to the allowlist ([ADR-033](docs/adr/ADR-033-log-header-allowlist.md)). The allowlist covers **headers**, not payloads — new API boundaries must still log at appropriate levels and must never log secrets, tokens, or sensitive request/response **bodies**.
4. **Client-side mutations must not swallow errors.** Every write invoked from a Client Component must route its caught error through [`apps/web/lib/log-client-error.ts`](apps/web/lib/log-client-error.ts) (`logClientError`) — never an empty `catch {}`, a bare `console.error`, or an uncaught rejection. Context passed to the helper carries ids/actions only, never secrets, tokens, or request bodies (the api-client throws only `Error(message)`/`ApiClientError`, so the caught error itself is safe to log). See [#783](https://github.com/merickvaughn/lifting-logbook/issues/783).
5. **Users appear in telemetry only as a keyed hash.** An authenticated request's log line carries `user_tag` and its span `enduser.pseudo.id`, both an HMAC of the user id from `apps/api/src/auth/user-tag.ts`. Never log or trace the raw user id; group per user by `user_tag` in Loki, not Tempo, which is tail-sampled ([ADR-033](docs/adr/ADR-033-log-header-allowlist.md) amendment, [#1759](https://github.com/merickvaughn/lifting-logbook/issues/1759)).

### References

[ADR-018](docs/adr/ADR-018-observability-stack.md) (stack), [ADR-019](docs/adr/ADR-019-slo-methodology.md) (SLOs), [ADR-020](docs/adr/ADR-020-tail-based-sampling-policy.md) (tail sampling), [ADR-021](docs/adr/ADR-021-no-test-tracing.md) (no test tracing), [ADR-024](docs/adr/ADR-024-prisma-otel-sdk-override.md) (Prisma SDK override), [ADR-033](docs/adr/ADR-033-log-header-allowlist.md) (log header allowlist); operational runbook: [`docs/runbooks/observability.md`](docs/runbooks/observability.md).

---

## Documentation and Citations

When writing or updating any architectural documentation (ADRs, design docs, READMEs):

- **Every ADR must have a `## References` section.** New ADRs get one on creation. Existing ADRs get one when they receive substantive edits. See `docs/adr-references.md` for the established pattern.
- **Update `docs/adr-references.md`** whenever an ADR's references change — it is the consolidated index.
- **Cite primary sources, not summaries.** Three categories:
  - *Official documentation* — for technology and framework choices (NestJS, Next.js, Prisma, etc.)
  - *Specifications* — for protocol and standard choices (IETF RFCs, OASIS specs, GraphQL spec, OpenID Connect)
  - *Foundational writings* — for architectural patterns (Cockburn's Hexagonal Architecture, Uncle Bob's Clean Architecture, Fowler articles)
- **Regulatory references** (GDPR, HIPAA, SOC 2) must link to the primary regulatory source, not a summary or blog post.
- **When recommending a technology in any response**, include a link to its official documentation in that same response — not just the name.

---

## Engineering Journal

The engineering-journal workflow — per-session **stub** files, the sharded per-session **manifest**
and per-PR **open-PR** companion files, the project *and* meta journal update triggers, and the
end-of-day `/journal-compose` step — is owned in full by the global
[`CLAUDE.md`](https://github.com/brownm09/dev-env/blob/main/claude/CLAUDE.md) **→ Engineering
Journal** section. File formats (the stub template, the manifest / open-PR shard schemas) and the
canonical 11-section compose structure live in that repo's
[`docs/REFERENCE.md` → Engineering Journal Internals](https://github.com/brownm09/dev-env/blob/main/docs/REFERENCE.md#engineering-journal-internals).

**Follow the global workflow as written — do not duplicate or re-derive it here.** This repo's
session hooks already emit the sharded stub / `open-prs/<N>.json` reminders directly after a PR is
opened or merged.

The only lifting-logbook-specific parameter is the **project journal path:**
`sessions/lifting-logbook/` — substitute it wherever the global workflow says `sessions/<project>/`
(the `YYYY-MM-DD_HHMMSS.stub.md` files, the `*.manifest.jsonl` shards, the `open-prs/<N>.json`
shards, and `reports/`).

> Historical note: this section previously documented a single-draft-file-per-day workflow
> (`YYYY-MM-DD_draft.md` hand-edited across sessions, composed at day end). That workflow was
> retired when the global config moved to the sharded stub/manifest system; see
> [#772](https://github.com/merickvaughn/lifting-logbook/issues/772).
