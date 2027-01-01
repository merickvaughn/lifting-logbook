# Quality

How well Lifting Logbook must do what it does: how available and how fast, what still works
offline, what stays private, and how accessible it is. The scheme (IDs, fields, statuses, how to
change an entry) is in [README.md](README.md); the decision behind it is
[ADR-060](../adr/ADR-060-specification-catalogue.md).

A quality entry is a target that can be measured: a number, a level of a standard, or a check that
passes or fails. What the app does is in [requirements.md](requirements.md) and exactly how a value
is worked out is in [rules.md](rules.md); an entry here links to the requirement it measures, where
there is one.

Each entry ends with a **Measured by** line naming the check, test, query or review that measures
it. A target nothing measures yet says `not yet measured` and links the issue that will measure it.

## Contents

| # | Area |
|---|---|
| 1 | [Availability and speed](#availability-and-speed) |
| 2 | [PRD success metrics](#prd-success-metrics) |
| 3 | [Offline and sync](#offline-and-sync) |
| 4 | [Privacy in telemetry](#privacy-in-telemetry) |
| 5 | [Accessibility](#accessibility) |

---

## Availability and speed

### quality-1

**Status:** accepted · **Authority:** [ADR-019][adr-019]; [Service level objectives][slo]

At least 99.5% of API requests succeed over a rolling 28 days, where a request fails if it gets a
`5xx` response or none at all, and a `4xx` response counts as a success. The exclusions in the
service level objectives document (announced maintenance, outages of the sign-in provider or the
cloud platform) don't count.

**Measured by:** the availability query in [`docs/operations/slo.md`][slo], run against the API's
metrics in Grafana Cloud. The query counts `5xx` responses only: requests that got no response, and
the exclusions, are applied by review of the incident record ([`slo.md`][slo], Exclusions). The
alerts `APIHighErrorRate` and `APIRouteHighErrorRate` in
[`infra/observability/alerts/api.yaml`][alerts] fire on short error spikes; the burn-rate alerts
[ADR-019][adr-019] describes are not built.

### quality-2

**Status:** accepted · **Authority:** [ADR-019][adr-019]; [Service level objectives][slo]

The 95th percentile of API request durations is under 1 second over a rolling 28 days, timed from
the first byte the server receives to the last byte of the response.

**Measured by:** the latency query in [`docs/operations/slo.md`][slo], run against the API's
metrics in Grafana Cloud; the alert `APIHighP95Latency` in [`infra/observability/alerts/api.yaml`][alerts]
fires when it is exceeded for 5 minutes.

### quality-3

**Status:** accepted · **Authority:** [On-call readiness][p-on-call]; [On-call guide][on-call] · **Checked by:** review

An incident is acknowledged within 15 minutes at severity 1, within 30 minutes at severity 2, and by
the next business day at severity 3. The severities are defined in the on-call guide.

**Measured by:** review of the incident record, and of the postmortem the [on-call guide][on-call]
requires at severities 1 and 2.

## PRD success metrics

The PRD's [success metrics][metrics] say what "v1.0 is working" means. The mobile availability
metric is [quality-9](#quality-9), under offline.

### quality-4

**Status:** accepted · **Authority:** [PRD success metric: time to log a workout][metrics]; [J1][jobs]

The median time to log a workout is 2 minutes or less.

**Measured by:** not measured, by the owner's decision in [#2652][i-2652]. The logger saves each set
while the lifter trains, so the time from a workout's first save to its last is the workout, not
the logging, and no number separates the two. Logging friction is judged by the usability test each
change to the logger carries.

### quality-5

**Status:** accepted · **Authority:** [PRD success metric: workout log completion rate][metrics]

At least 90% of planned sessions are logged within 24 hours of the day they are planned for.

**Measured by:** the query [`workout-log-completion-rate.sql`][q-completion], run against the
production database as [`prd-metrics.md`][rb-prd-metrics] says. It compares each planned workout's
day with when its first set was saved, which sets record since [#2652][i-2652].
[`workout-log-completion-rate.db.e2e.spec.ts`][t-completion] checks the query, in `apps/api`. A
workout counts on the day it fell due, which it keeps once that day has passed, so a macrocycle
re-dated or resized after a miss still counts the miss ([#2840][i-2840]).

### quality-6

**Status:** accepted · **Authority:** [PRD success metric: data loss incidents][metrics] · **Checked by:** review

No lifter loses data they saved: zero data-loss incidents in any 30 days.

**Measured by:** review of the incident records and postmortems in the [on-call guide][on-call]'s
template. No log query finds a data-loss incident on its own, and [#2652][i-2652] kept none.
A set whose Log fails for want of a connection is kept on the device and resent rather than lost
([requirement-251][req-251]).

### quality-7

**Status:** accepted · **Authority:** [PRD success metric: training max updated correctly][metrics]

After each session, the recorded training max agrees with the program's rules in 100% of the cases
the rules cover. The rules are the [Progression][rules-progression] area of `rules.md`.

**Measured by:** the tests in [`packages/core/tests/core/services/maxes/`][tests-maxes], which
`npm test` runs in CI.

## Offline and sync

### quality-8

**Status:** accepted · **Authority:** [ADR-051][adr-051] (decision 3 and Amendments 1 to 3); [J5][jobs]

A write sent again after its response was lost takes effect once. In the replay tests, a create,
edit or delete repeated with the same idempotency key changes the stored data exactly once and
returns the first response. This measures [requirement-14][req-14].

**Measured by:** [`lift-record-idempotency.e2e.spec.ts`][t-record-idem],
[`lift-override-idempotency.e2e.spec.ts`][t-override-idem],
[`focus.e2e.spec.ts`][t-focus-e2e], [`focus.db.e2e.spec.ts`][t-focus-db] and
[`idempotency-key.repository.db.e2e.spec.ts`][t-idem-repo], in `apps/api`.

### quality-9

**Status:** proposed · **Authority:** [PRD success metric: mobile availability][metrics]; [ADR-051][adr-051] (decision 7)

With no connection, the mobile app opens and a whole planned workout can be logged; when the
connection returns, every set reaches the server exactly once. This measures
[requirement-202][req-202].

**Measured by:** not yet measured. The device's queue isn't built ([#2809][i-2809], after
[#1696][i-1696], [#1698][i-1698] and [#1699][i-1699]); it will be measured by a test on a device
or emulator with the network turned off.

## Privacy in telemetry

### quality-10

**Status:** accepted · **Authority:** [ADR-033][adr-033]

No credential-bearing header appears in an API log line: the request and response headers that are logged are an
allowlist, and the allowlist names no header that carries a credential. This measures
[requirement-207][req-207] for headers; request and response bodies are not covered.

**Measured by:** [`log-header-allowlist.spec.ts`][t-header-allowlist] and
[`otel-log-redaction.spec.ts`][t-log-redaction] in `apps/api`, which fail if a credential-bearing
header can be logged.

### quality-11

**Status:** accepted · **Authority:** [ADR-033][adr-033] (amendment); [#1759][i-1759]

A user appears in logs and traces only as a keyed hash of their id, never as the raw id. This
measures [requirement-207][req-207].

**Measured by:** [`user-tag.spec.ts`][t-user-tag] in `apps/api`, which checks that the hash doesn't
contain the id and is what a request's log line and span carry. It doesn't scan every log line for
a raw id.

### quality-12

**Status:** accepted · **Authority:** [#1174][i-1174]; [`CLAUDE.md` Observability rule 2][claude-observability]

An import suggestion request sends a model provider only the fields on its allowlist, with custom
lift and program names replaced by placeholders, and the lifter's notes only if they chose to send
them.

**Measured by:** [`suggestion-payload.spec.ts`][t-suggestion-payload] and
[`llm-clients.spec.ts`][t-llm-clients] in `apps/api`, which fail if a field outside the allowlist is
sent.

## Accessibility

The standard is [WCAG 2.2][wcag22]. Each entry below is one success criterion with a check of its
own, and names the criterion's level; [quality-13](#quality-13) is a level as a whole.

### quality-13

**Status:** proposed · **Authority:** none written; found in tests (the axe scans' tags)

The web app meets WCAG 2.2 level AA.

**Measured by:** an axe scan with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and
`wcag22aa`, which finds the automatically checkable failures only. It runs in the Playwright specs
[`equipment.spec.ts`][t-equipment], [`equipment-swaps.spec.ts`][t-equipment-swaps],
[`equipment-add-lift.spec.ts`][t-equipment-add-lift] and [`physique.spec.ts`][t-physique], on six
pages: equipment settings, onboarding, a workout's detail page, a macrocycle's program page, the
manage-lifts pick page and the physique page. Not yet measured on the other pages
([#2810][i-2810]). Entries 14 to 20 measure single criteria.

### quality-14

**Status:** accepted · **Authority:** [ADR-057][adr-057]; [#1318][i-1318]

In every theme, text has a contrast ratio of at least 4.5:1 against each background it is painted
on ([WCAG 2.2 success criterion 1.4.3][wcag-1-4-3], level AA).

**Measured by:** [`scripts/check-theme-contrast.mjs`][g-contrast] (repository guard 12), in CI, for
each text and background token pair the guard lists in every theme. It doesn't see a combination
made outside those tokens.

### quality-15

**Status:** accepted · **Authority:** [ADR-057][adr-057]; [#1946][i-1946]

In every theme, marks that aren't text (focus rings, selected edges, progress fills, dots and
strokes) have a contrast ratio of at least 3:1 against the page
([WCAG 2.2 success criterion 1.4.11][wcag-1-4-11], level AA).

**Measured by:** [`scripts/check-theme-contrast.mjs`][g-contrast] (repository guard 12), in CI, for
each mark token pair the guard lists in every theme.

### quality-16

**Status:** accepted · **Authority:** [#2231][i-2231]; [#2280][i-2280]

Every control a keyboard can reach shows where focus is
([WCAG 2.2 success criterion 2.4.7][wcag-2-4-7], level AA): no style removes a focus outline without
something else showing focus.

**Measured by:** [`scripts/check-focus-outline.mjs`][g-focus] (repository guard 14), in CI. It checks
that each removed outline says what shows focus instead, not that the reason holds, and it doesn't
see a ring hidden by `outline-color` or overflow.

### quality-17

**Status:** accepted · **Authority:** [#2692][i-2692]

A control reached with the keyboard is not hidden under the sticky header
([WCAG 2.2 success criterion 2.4.11][wcag-2-4-11], level AA), at phone, in-between and desktop
widths.

**Measured by:** the Playwright spec [`app-header-focus.spec.ts`][t-header-focus], on a workout
page and the supplements page; other pages aren't checked.

### quality-18

**Status:** accepted · **Authority:** [#2523][i-2523]

Every page has a browser title of its own ([WCAG 2.2 success criterion 2.4.2][wcag-2-4-2], level A).

**Measured by:** [`scripts/check-page-titles.mjs`][g-titles] (repository guard 15), in CI, which
checks every page sets one, and the Playwright spec [`page-titles.spec.ts`][t-page-titles], which
reads each page's title in the browser.

### quality-19

**Status:** accepted · **Authority:** [PR #2327][pr-2327]; [#2573][i-2573]

A keyboard user can skip the header to the page's main content
([WCAG 2.2 success criterion 2.4.1][wcag-2-4-1], level A).

**Measured by:** the Playwright spec [`skip-link.spec.ts`][t-skip-link], which follows the skip
link on the history and new non-cycle workout pages at desktop and phone sizes, and runs axe's
`skip-link` and `region` rules on the focus page.

### quality-20

**Status:** accepted · **Authority:** [requirement-197][req-197]; [J5][jobs]

At 320 CSS pixels wide, no page scrolls sideways ([WCAG 2.2 success criterion 1.4.10][wcag-1-4-10],
level AA).

**Measured by:** the Playwright specs [`details-narrow.spec.ts`][t-details-narrow],
[`finish-workout.spec.ts`][t-finish-workout] and [`non-cycle-workout.spec.ts`][t-non-cycle], for
their pages ([`import-assign.spec.ts`][t-import-assign] checks the import's Assign step at 375 px). Not yet measured on the other pages
([#2810][i-2810]); the import's Map columns step is known to fail ([#2723][i-2723]).

### quality-21

**Status:** accepted · **Authority:** [#3320][i-3320] (2026-12-31)

On Android, changing the system font size while the mobile app is open keeps the open screen and
what it holds, and redraws it at the new size ([WCAG 2.2 success criterion 1.4.4][wcag-1-4-4],
level AA). Changing the display size still restarts the app. If the font size changes while the
on-screen keyboard is open, the screen and its input are kept, but text lines keep their old height
until the next font-size change made with the keyboard closed ([#3545][i-3545]).

**Measured by:** [`font-scale-config-change.test.ts`][t-font-scale], which checks the config plugin
puts `fontScale` in the main activity's `android:configChanges`, and an emulator check recorded on
the pull request.

### quality-22

**Status:** accepted · **Authority:** [#3137][i-3137]

On the phone, the field being typed in stays in sight above the on-screen keyboard, including when
focus moves from one field to another while the keyboard is open
([WCAG 2.2 success criterion 2.4.11][wcag-2-4-11], level AA, applied to the keyboard rather than a
header).

**Measured by:** the Jest test [`keyboardReveal.test.tsx`][t-keyboard-reveal], which checks that a
field focused with the keyboard open asks its scroll area to reveal it, in a `Screen` and in the
timer's settings. The emulator is checked by hand, once per fix, on the Add form's Note field and
the last weigh-in field (#3137); no end-to-end test runs on a device.

[adr-019]: ../adr/ADR-019-slo-methodology.md
[adr-033]: ../adr/ADR-033-log-header-allowlist.md
[adr-051]: ../adr/ADR-051-offline-logging-and-sync.md
[adr-057]: ../adr/ADR-057-color-mode-as-dark-theme-variants.md
[alerts]: ../../infra/observability/alerts/api.yaml
[g-contrast]: ../../scripts/check-theme-contrast.mjs
[g-focus]: ../../scripts/check-focus-outline.mjs
[g-titles]: ../../scripts/check-page-titles.mjs
[claude-observability]: ../../CLAUDE.md#observability
[i-1174]: https://github.com/merickvaughn/lifting-logbook/issues/1174
[i-1318]: https://github.com/merickvaughn/lifting-logbook/issues/1318
[i-1696]: https://github.com/merickvaughn/lifting-logbook/issues/1696
[i-1698]: https://github.com/merickvaughn/lifting-logbook/issues/1698
[i-1699]: https://github.com/merickvaughn/lifting-logbook/issues/1699
[i-1759]: https://github.com/merickvaughn/lifting-logbook/issues/1759
[i-1946]: https://github.com/merickvaughn/lifting-logbook/issues/1946
[i-2231]: https://github.com/merickvaughn/lifting-logbook/issues/2231
[i-2280]: https://github.com/merickvaughn/lifting-logbook/issues/2280
[i-2523]: https://github.com/merickvaughn/lifting-logbook/issues/2523
[i-2573]: https://github.com/merickvaughn/lifting-logbook/issues/2573
[i-2652]: https://github.com/merickvaughn/lifting-logbook/issues/2652
[i-2692]: https://github.com/merickvaughn/lifting-logbook/issues/2692
[i-2723]: https://github.com/merickvaughn/lifting-logbook/issues/2723
[i-2809]: https://github.com/merickvaughn/lifting-logbook/issues/2809
[i-2810]: https://github.com/merickvaughn/lifting-logbook/issues/2810
[i-2840]: https://github.com/merickvaughn/lifting-logbook/issues/2840
[i-3137]: https://github.com/merickvaughn/lifting-logbook/issues/3137
[i-3320]: https://github.com/merickvaughn/lifting-logbook/issues/3320
[i-3545]: https://github.com/merickvaughn/lifting-logbook/issues/3545
[jobs]: ../PRD.md#jobs-to-be-done
[metrics]: ../PRD.md#success-metrics
[on-call]: ../operations/on-call.md
[p-on-call]: ../proposals/2026-05-08-on-call-readiness.md
[pr-2327]: https://github.com/merickvaughn/lifting-logbook/pull/2327
[q-completion]: ../../apps/api/metrics/workout-log-completion-rate.sql
[rb-prd-metrics]: ../runbooks/prd-metrics.md
[req-14]: requirements.md#requirement-14
[req-197]: requirements.md#requirement-197
[req-202]: requirements.md#requirement-202
[req-207]: requirements.md#requirement-207
[req-251]: requirements.md#requirement-251
[rules-progression]: rules.md#progression
[slo]: ../operations/slo.md
[t-details-narrow]: ../../apps/web/e2e/details-narrow.spec.ts
[t-completion]: ../../apps/api/src/metrics/workout-log-completion-rate.db.e2e.spec.ts
[t-equipment]: ../../apps/web/e2e/equipment.spec.ts
[t-font-scale]: ../../apps/mobile/font-scale-config-change.test.ts
[t-equipment-add-lift]: ../../apps/web/e2e/equipment-add-lift.spec.ts
[t-equipment-swaps]: ../../apps/web/e2e/equipment-swaps.spec.ts
[t-focus-db]: ../../apps/api/src/focus/focus.db.e2e.spec.ts
[t-focus-e2e]: ../../apps/api/src/focus/focus.e2e.spec.ts
[t-finish-workout]: ../../apps/web/e2e/finish-workout.spec.ts
[t-header-focus]: ../../apps/web/e2e/app-header-focus.spec.ts
[t-header-allowlist]: ../../apps/api/src/log-header-allowlist.spec.ts
[t-idem-repo]: ../../apps/api/src/adapters/prisma/idempotency-key.repository.db.e2e.spec.ts
[t-import-assign]: ../../apps/web/e2e/import-assign.spec.ts
[t-keyboard-reveal]: ../../apps/mobile/keyboardReveal.test.tsx
[t-llm-clients]: ../../apps/api/src/adapters/llm/llm-clients.spec.ts
[t-log-redaction]: ../../apps/api/src/otel-log-redaction.spec.ts
[t-non-cycle]: ../../apps/web/e2e/non-cycle-workout.spec.ts
[t-override-idem]: ../../apps/api/src/programs/lift-override-idempotency.e2e.spec.ts
[t-page-titles]: ../../apps/web/e2e/page-titles.spec.ts
[t-physique]: ../../apps/web/e2e/physique.spec.ts
[t-record-idem]: ../../apps/api/src/programs/lift-record-idempotency.e2e.spec.ts
[t-skip-link]: ../../apps/web/e2e/skip-link.spec.ts
[t-suggestion-payload]: ../../apps/api/src/import-suggestions/suggestion-payload.spec.ts
[t-user-tag]: ../../apps/api/src/auth/user-tag.spec.ts
[tests-maxes]: ../../packages/core/tests/core/services/maxes/
[wcag-1-4-10]: https://www.w3.org/TR/WCAG22/#reflow
[wcag-1-4-11]: https://www.w3.org/TR/WCAG22/#non-text-contrast
[wcag-1-4-3]: https://www.w3.org/TR/WCAG22/#contrast-minimum
[wcag-1-4-4]: https://www.w3.org/TR/WCAG22/#resize-text
[wcag-2-4-1]: https://www.w3.org/TR/WCAG22/#bypass-blocks
[wcag-2-4-11]: https://www.w3.org/TR/WCAG22/#focus-not-obscured-minimum
[wcag-2-4-2]: https://www.w3.org/TR/WCAG22/#page-titled
[wcag-2-4-7]: https://www.w3.org/TR/WCAG22/#focus-visible
[wcag22]: https://www.w3.org/TR/WCAG22/
