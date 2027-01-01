# Runbooks

Runbooks for known failure modes. Each file follows a fixed template:
**Symptom → Likely causes → Diagnosis → Remediation → Escalation.**
The exceptions are the four reference runbooks moved out of `CLAUDE.md` (Windows local dev, Playwright E2E, repository guards, and CI, staging and the merge queue), which catalog known failures, one section each, and have no Escalation section, and the Android development build runbook, which is a how-to.

For severity levels, escalation paths, and the incident response checklist, see
[`docs/operations/on-call.md`](../operations/on-call.md).

---

## Index

| Runbook | Trigger | Default severity |
|---|---|---|
| [Observability stack](observability.md) | Local dev / Grafana access reference | N/A |
| [Checking the deployed version](checking-deployed-version.md) | Confirming what commit is live in staging/production | N/A |
| [API 5xx surge](api-5xx-surge.md) | `APIHighErrorRate` alert | SEV2 |
| [Database unreachable](database-unreachable.md) | DB connection errors in structured logs | SEV1 |
| [Database restore](database-restore.md) | Data lost or corrupted, the instance lost, or a scheduled export failing; RPO and RTO | SEV1 |
| [Auth provider outage](auth-provider-outage.md) | 401/403 surge + Clerk status incident | SEV2 |
| [Deploy regression rollback](deploy-regression-rollback.md) | Error rate spike correlated with recent deploy | SEV2 |
| [Staging CI flakiness](staging-ci-flakiness.md) | `staging.yml` red runs that pass on re-run; a `Deploy` run's migrate step failing with "migration couldn't run" | SEV3 |
| [Macrocycle rename rollback](macrocycle-rename-rollback.md) | Reverting ADR-038 / PR #1041 after its rename migration ran | SEV2 |
| [Turn the import Assign step off](import-assign-flag.md) | Stopping new assigned imports (`IMPORT_ASSIGN_ENABLED`) in an environment | SEV3 |
| [Windows local development failures](windows-local-dev.md) | Local `npm install`, Jest, typecheck or turbo failures on Windows (torn installs, worker OOM, timeouts, `TS7016`, `TZ` in Jest); the turbo cache all worktrees share, and its weekly prune | N/A |
| [Playwright e2e local runs](playwright-e2e.md) | `npm run test:e2e -w @lifting-logbook/web` failing locally (webServer, stuck clicks, `ECONNREFUSED`, a test that fails in `newPage`, a test that only times out closing its browser, a step that times out though its target is on the page, a page that lost a script or stylesheet) | N/A |
| [Repository guard scripts](repo-guards.md) | A `scripts/check-*.mjs` guard step failing in `ci.yml`; the weekly lift how-to video link issue (`lift-demo-link-check`) | N/A |
| [CI, staging and the merge queue](ci-and-merge-queue.md) | `Lint & Test` time limit, no checks reported, the staging lock and staging's two databases, merge-queue and auto-merge surprises | SEV3 |
| [Renumber lift-override occurrences](renumber-override-occurrences.md) | Once per environment after the #1637 release, to backfill old swaps' numbers and move their logged sets | SEV3 |
| [Move a lifter's history to another catalog lift](move-lift-history.md) | A catalog lift was split in two (#2845: Cable Lateral Raise) and imported history sits under the old id | SEV4 |
| [Repair two training maxes for one lift](repair-duplicate-training-maxes.md) | An account holds a max under two spellings of one lift in a program, from an import before #3303's fix (#3513, #3558) | SEV4 |
| [Import suggestions from an AI model](import-suggestions.md) | Turning suggestions on or off (`IMPORT_SUGGESTIONS_PROVIDER`), a provider outage, or a local Ollama setup | SEV3 |
| [Measuring the PRD success metrics](prd-metrics.md) | Reading the workout log completion rate from production, and how each other PRD success metric is measured | N/A |
| [Android development build](mobile-android-dev-build.md) | Building the mobile app locally and installing it on a phone or emulator; how it is signed and why it isn't built on EAS | N/A |

---

## Runbook template

When adding a new runbook, use this structure:

```markdown
# Runbook: <Title>

**Triggers:** <alert name or log pattern>
**Default severity:** SEV1 / SEV2 / SEV3
**Dashboard:** <Grafana path>

---

## Symptom
<What the on-call engineer sees: alert text, dashboard state, error messages>

## Likely causes
<Ordered by probability — most common first>
1.
2.
3.

## Diagnosis
<Concrete steps: Grafana panels to check, LogQL/TraceQL queries, kubectl commands>

## Remediation
<Ordered action list — stop when the symptom resolves>
1.
2.
3.

## Escalation
<Who to loop in if the runbook does not resolve the issue>
```
