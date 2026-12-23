# Product Requirements Document — Lifting Logbook

**Status:** Draft
**Milestone scope:** Anchors v0.2 planning and beyond
**Owner:** brownm09

---

## Overview

Lifting Logbook is a personal strength training tracker. The v1.0 cloud-native version replaces
a Google Apps Script / Google Sheets implementation with a multi-user web and mobile product
built on modern cloud infrastructure.

This PRD is intentionally lightweight. It exists to make milestone trade-offs legible and
prevent scope creep — not to serve as a full product specification.

**Program support:** v1.0 targets Reverse Pyramid Training (RPT) as the primary program, as
that is the most fully implemented in `packages/core`. The application is designed to support
other structured programs (e.g., 5/3/1) in future milestones without requiring architectural
changes.

---

## User Personas

### 1. The Consistent Intermediate Lifter

**Who:** An individual who has been training for 1–5 years and follows a structured program
(e.g., Reverse Pyramid Training). Not a beginner, not an elite competitor.

**Context:** Trains 3–4 times per week. Tracks training maxes, session-to-session progression,
and PR history. Cares about week-over-week trends, not real-time biometrics.

**Why they'd use this:** The spreadsheet they've been maintaining is brittle. They want something
that handles progression math automatically, is accessible from their phone at the gym, and
doesn't require them to maintain formulas manually.

### 2. The Technical Evaluator

**Who:** An engineering leader, hiring committee member, or peer reviewer assessing this project
as a portfolio artifact.

**Context:** Reviews the repository structure, ADRs, infrastructure choices, and code quality
to assess architectural depth and engineering judgment.

**Why they'd engage:** To evaluate the author's fitness for a senior / staff / director-level
engineering role. The product must be credible enough that the technical decisions are
non-trivial — but the evaluator is not the primary end user.

---

## Jobs to Be Done

These are the outcomes the **Consistent Intermediate Lifter** is trying to achieve. The
Technical Evaluator's jobs are served by the ADR corpus and architecture, not the feature set.

| # | Job | Success looks like |
|---|-----|-------------------|
| J1 | Log a completed workout without friction | Workout recorded in under 2 minutes at the gym |
| J2 | Know what weight to use next session | Training max and target weights shown before each session |
| J3 | Track progress within an RPT session or block | Dashboard showing lift trends and whether targets were hit |
| J4 | Know the correct target weight for bodyweight-component exercises | Bodyweight entered at session start; added weight calculated automatically for exercises like weighted chin-ups and dips |
| J5 | Access logs from phone and desktop interchangeably | Session data synced; no manual export required |

---

## Non-Goals

These are explicitly out of scope for v1.0. They may be revisited in future milestones.

- **Nutrition tracking** — no food or macro logging: logging meals, calories eaten or macros is a
  separate product category. The one exception is a single optional daily calorie target, used
  only for the weight projection's "what if" ([#1871](https://github.com/merickvaughn/lifting-logbook/issues/1871))
- **Social / community features** — sharing, leaderboards, following other lifters
- **Wearable data beyond energy and activity** — heart rate, sleep, HRV and recovery data from
  devices stay out of scope. Daily energy burned (active and resting), steps and activity sessions from an
  activity tracker, read through Android Health Connect, are in scope for the weight projection
  ([#1871](https://github.com/merickvaughn/lifting-logbook/issues/1871))
- **Automated programming generation** — the app tracks programs; it does not prescribe them
  from scratch (users configure their program parameters; the app applies the math)
- **Video or form coaching** — no video upload, playback, or AI form analysis
- **Commercial SaaS** — billing, subscriptions, and self-serve signup are not v1.0 concerns;
  the initial deployment supports a known, small set of users
- **Deload / missed-session recovery** — automatic deload weeks and training max resets are
  real RPT and 5/3/1 features but are deferred to a future milestone

---

## Success Metrics

These metrics define what "v1.0 is working" means for the Consistent Intermediate Lifter.
How to run each measurement is in [`docs/runbooks/prd-metrics.md`](runbooks/prd-metrics.md), and the
specification catalogue holds them as [quality-4 to quality-9](spec/quality.md).

| Metric | Target | Measurement |
|--------|--------|-------------|
| Workout log completion rate | ≥ 90% of planned sessions logged within 24 hours | A database query, [`apps/api/metrics/workout-log-completion-rate.sql`](../apps/api/metrics/workout-log-completion-rate.sql): planned workouts from the macrocycle schedule, against when each workout's first set was saved |
| Time-to-log a workout | ≤ 2 minutes median | Not measured. The logger saves each set while the lifter trains, so the time from a workout's first save to its last is the workout, not the logging; no number separates the two. Logging friction is judged by the usability test each change to the logger carries |
| Data loss incidents | 0 in any 30-day period | Review of the incident records the [on-call guide](operations/on-call.md) keeps. No log query finds a data loss on its own |
| Mobile availability | App loads and is usable offline for a queued workout | Not measured yet: the mobile app's offline queue isn't built ([#2809](https://github.com/merickvaughn/lifting-logbook/issues/2809)); then by a test on a device or emulator with the network off |
| Training max updated correctly after each session | 100% match between program rules and recorded max | The automated tests of `packages/core` progression logic, in `packages/core/tests/core/services/maxes/`, which CI runs |

---

## Relationship to Technical Goals

The non-functional goals from `docs/README.md` — demonstrating enterprise-grade patterns,
compliance awareness, and infrastructure portability — are portfolio goals, not user goals.
They inform *how* the product is built, not *what* it does. Feature decisions in v0.2+ should
be anchored to the jobs listed above, with architecture choices justified separately via ADRs.

---

## Document Maintenance

This is a living document. All changes are made via pull request. Two tiers apply:

**Minor** — clarification, added detail, or typo fix with no impact on milestone scope:
- Branch + PR; no special justification required beyond a clear PR description.

**Material** — any change to a persona, job, non-goal, or success metric:
- Branch + PR with explicit statement of: what changed, why, and which milestone is affected.
- A changelog entry must be added below.
- Material changes must land *before* the affected milestone's planning begins, not after.

---

## Changelog

| Date | Classification | Summary |
|------|---------------|---------|
| 2026-04-06 | Initial | Document created |
| 2026-12-10 | Material | Non-Goals: "Nutrition tracking" narrowed to food or macro logging, allowing one optional daily calorie target; "Wearable / sensor integration" narrowed so tracker energy and activity data via Android Health Connect are in scope, while heart rate, sleep and recovery data stay out. Why: the weight projection ([#1871](https://github.com/merickvaughn/lifting-logbook/issues/1871), [proposal](proposals/2026-12-10-weight-projection.md)). Milestone affected: v0.4 — Alpha Release |
| 2026-12-23 | Material | Success Metrics: each metric's Measurement now says how it is measured or why it isn't. The workout log completion rate is a database query against the time each set was first saved, which sets now record; time-to-log a workout is marked not measured, since the logger is used set by set during the workout; mobile availability waits for the offline queue; data loss is by incident review; training max correctness by the `packages/core` tests. Targets are unchanged. Why: none of the five was measured, and the analytics events meant to time a workout were never sent ([#2652](https://github.com/merickvaughn/lifting-logbook/issues/2652)). Milestone affected: v0.4 — Alpha Release |
