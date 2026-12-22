# Specification catalogue

This folder says what Lifting Logbook must currently do. If the code were thrown away and written
again, these files, with the glossary and domain model for vocabulary, are what it would be written
from. The decision behind it is [ADR-060](../adr/ADR-060-specification-catalogue.md).

## The four files

| # | File | Holds | ID form | State |
|---|---|---|---|---|
| 1 | [`requirements.md`](requirements.md) | What the app must do, and constraints on how | `requirement-N` | Written |
| 2 | `rules.md` | Business rules and invariants, stated precisely enough to test | `rule-N` | To come in [#2647](https://github.com/merickvaughn/lifting-logbook/issues/2647) |
| 3 | `use-cases.md` | What a persona does, step by step, for a job | `use-case-N` | To come in [#2648](https://github.com/merickvaughn/lifting-logbook/issues/2648) |
| 4 | `quality.md` | Measurable performance, availability, offline, privacy and accessibility targets | `quality-N` | To come in [#2649](https://github.com/merickvaughn/lifting-logbook/issues/2649) |

A requirement says what the app does ("the lifter can log a set's weight and reps"). A rule says
exactly how a value is worked out or what must always hold ("a training max read from a lift's
history is never rounded"). A use case strings requirements and rules into the steps of one job. A
quality entry is a number with a way to measure it.

Words are not defined here. The [glossary](../glossary.md) and the
[domain model](../domain-model.md) define them, and the catalogue uses their terms.

## IDs

- `N` counts up from 1 in each file: `requirement-1`, `requirement-2`, and so on.
- **IDs are append-only.** An ID is never reused or renumbered, even when its entry is retired.
  A new entry takes the next unused number, wherever in the file it belongs.
- Entries are grouped under `##` area headings, so the numbers in a file aren't always in order.
  Search for the ID to find an entry.
- Link to an entry by its anchor: `docs/spec/requirements.md#requirement-12`.

## An entry

Every entry has the same shape: a `###` heading that is its ID, one line with its status and
authority, then its statement.

```markdown
### requirement-12

**Status:** accepted · **Authority:** [J1](../PRD.md#jobs-to-be-done); [Workout logging screen](../proposals/2026-04-29-workout-logging-screen.md)

The lifter can log the weight and reps of each set of a lift in a workout.
```

- **Statement.** One to three plain sentences in the present tense, about behaviour a lifter or an
  API client can observe. Not how the code does it.
- **Authority.** Where the entry comes from: a PRD job (`J1` to `J5`) or other PRD section, a
  proposal, an ADR, a standard in [`docs/standards/`](../standards/), or an owner decision. An owner decision is cited by the issue or PR where the owner made it, with its
  date, for example `owner decision, #1871 (2026-12-10)`. Several authorities may be listed.
- **Status.** One of:

  | # | Status | Meaning |
  |---|---|---|
  | 1 | `accepted` | The shipped app must do this |
  | 2 | `proposed` | Agreed, not shipped yet: an accepted proposal's criteria wait here |
  | 3 | `superseded by <id>` | Replaced by another entry, which says what holds now |
  | 4 | `retired` | No longer required, and nothing replaces it |

  Only `accepted` entries describe what the shipped app must do.
- Use cases also name their job, persona, and the requirement and rule IDs they exercise. Quality
  entries also say how they are measured.
- No user data, secrets or production values: only behaviour, rules and targets.

## Changing the catalogue

A PR that changes what the app must do changes the catalogue in the same PR.

- **Add:** write a new entry with the next unused ID in its file, under the area it belongs to.
- **Change what an entry requires:** if the change is a correction or a narrowing the owner agreed,
  edit the statement and add the new authority. If it replaces the requirement with a different
  one, add a new entry and mark the old one `superseded by <new id>`.
- **Retire:** set the status to `retired` and add the authority for retiring it. Keep the heading
  and the statement, so tests and links that cite the ID still find it.
- **A proposal:** when it is accepted, its acceptance criteria become `proposed` entries; when it
  ships, they become `accepted`.

Where an ADR or a proposal and an `accepted` entry disagree about current behaviour, the entry
wins. The ADR gets an amendment, and the proposal is marked superseded; neither is rewritten.

If the code does something an `accepted` entry says it shouldn't, that's a bug: file an issue
rather than editing the entry to match, unless the owner decides the behaviour should change.

## Tests cite entries

A test names the entries it checks in a comment above its `describe`, `it` or `test`:

```ts
// spec: requirement-12, rule-4
it('records the weight and reps of each set', () => {
```

A traceability check ([#2650](https://github.com/merickvaughn/lifting-logbook/issues/2650)) will
list `accepted` entries that no test cites, and citations of IDs that don't exist. It reports and
does not block until it has been calibrated (ADR-060 decision 8).
