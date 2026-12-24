# Specification catalogue

This folder says what Lifting Logbook must currently do. If the code were thrown away and written
again, these files, with the glossary and domain model for vocabulary, are what it would be written
from. The decision behind it is [ADR-060](../adr/ADR-060-specification-catalogue.md).

## The four files

| # | File | Holds | ID form | State |
|---|---|---|---|---|
| 1 | [`requirements.md`](requirements.md) | What the app must do, and constraints on how | `requirement-N` | Written |
| 2 | [`rules.md`](rules.md) | Business rules and invariants, stated precisely enough to test | `rule-N` | Written |
| 3 | [`use-cases.md`](use-cases.md) | What a persona does, step by step, for a job | `use-case-N` | Written |
| 4 | [`quality.md`](quality.md) | Measurable performance, availability, offline, privacy and accessibility targets | `quality-N` | Written |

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
- **"Unused" counts open PRs, not just `main`.** Parallel PRs that each took the next number on
  `main` have landed the same ID twice ([#2916](https://github.com/merickvaughn/lifting-logbook/issues/2916)).
  Before choosing, list the IDs open PRs add, and take the next number above all of them:
  ```bash
  for p in $(gh pr list --state open --limit 100 --json number --jq '.[].number'); do
    gh pr diff "$p" | grep -oE '^\+### (requirement|rule|use-case|quality)-[0-9]+'; done | sort -u
  ```
  When a PR is brought up to date with `main`, check again: if `main` now has its ID, the PR
  renumbers its own entry and the `// spec:` comments citing it before it merges. A duplicate that
  reaches `main` anyway keeps its ID in the PR that merged first; the later entry is renumbered.
  That is the one exception to never renumbering, since its ID was never valid. A number skipped
  because an open PR holds it is fine: the traceability report lists it as missing until that PR
  merges.
- Entries are grouped under `##` area headings, so the numbers in a file aren't always in order.
  Search for the ID to find an entry.
- Link to an entry by its anchor: `docs/spec/requirements.md#requirement-12`.

## An entry

Every entry starts the same way: a `###` heading that is its ID and one line with its status and
authority. A requirement, rule or quality entry then has its statement; a use case has the fields
listed below in place of one.

```markdown
### requirement-37

**Status:** accepted · **Authority:** [J1][jobs]; [Workout logging screen][p-logging]

Working sets are prefilled with the planned weight and reps. The lifter logs each set's weight and
reps, with an optional note.
```

- **Statement.** One to three plain sentences in the present tense. Most entries are behaviour a
  lifter or an API client can observe; an entry may also name a constraint on how the app is built
  (for example, that its alert rules are files in the repository).
  - **One entry is one thing** a single test or check can confirm or refute. Split a statement that
    lists several separately testable behaviours.
  - **Say what a control does, not its label.** "The lifter can end the workout early", not "End
    workout appears". Exact wording belongs in tests.
  - **No precise values.** A formula, threshold or limit is a rule in `rules.md`, and a measurable
    target is in `quality.md`; the entry says what the app does and that a rule decides the detail.
- **Authority.** Where the entry comes from: a PRD job (`J1` to `J5`) or other PRD section, a
  proposal, an ADR, a standard in [`docs/standards/`](../standards/), or an owner decision. An owner
  decision is cited by the issue or PR where the owner made it, with its date, for example
  `owner decision, #1871 (2026-12-10)`. Several authorities may be listed. Links are
  reference-style (`[ADR-051][adr-051]`), with every label defined once at the end of the file.
- **Checked by** (optional). `**Checked by:** review`, added to the status line, marks an
  `accepted` entry that no automated test can confirm: a scope limit, or a constraint such as a
  runbook existing. The traceability check lists these apart from entries no test cites.
- **Status.** One of:

  | # | Status | Meaning |
  |---|---|---|
  | 1 | `accepted` | The shipped app must do this |
  | 2 | `proposed` | Agreed, not shipped yet: an accepted proposal's criteria wait here |
  | 3 | `superseded by <id>` | Replaced by another entry, which says what holds now. The id links to that entry: `superseded by [requirement-232](#requirement-232)` |
  | 4 | `retired` | No longer required, and nothing replaces it |

  Only `accepted` entries describe what the shipped app must do.
- **Code** (rules only). A last line, `Code:`, names the file and symbol that implement the rule,
  so it can be checked against the code, or says it is not built yet for a `proposed` rule. It is
  a pointer, not the authority; a renamed file is fixed as a wording edit.
- A rule found only in the code, with no written source, is `proposed` with the authority
  `none written; found in code` until the owner confirms it; it then becomes `accepted` with that
  decision as its authority. A quality target found only in tests is handled the same way, with
  the authority `none written; found in tests`.
- Use cases (in place of a statement) have a `**Job:** J<n> · **Actor:** <persona>` line, a
  one-line **Goal**, **Preconditions**, numbered **Main steps**, **Alternate and failure paths**
  numbered after the step they branch from (`3a.` branches from step 3), and **Exercises**: links to
  the requirement and rule entries the flow exercises. An `accepted` use case exercises only
  `accepted` entries.
- **Measured by** (quality only). A last line, `**Measured by:**`, names the check, test, query or
  review that measures the target. A target nothing measures yet says `not yet measured` and links
  the issue that will measure it.
- No user data, secrets or production values: only behaviour, rules and targets.

## Changing the catalogue

A PR that changes what the app must do changes the catalogue in the same PR.

- **Add:** write a new entry with the next unused ID in its file, under the area it belongs to.
- **Fix wording:** a correction that leaves what is required unchanged edits the statement in place.
- **Change what an entry requires,** including narrowing it: add a new entry with the new authority
  and mark the old one `superseded by <new id>`, so tests that cite the old ID show up as citing a
  superseded entry.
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
// spec: requirement-37, rule-4
it('records the weight and reps of each set', () => {
```

A repository guard that measures an entry (`scripts/check-*.mjs`) names it the same way, on a
`spec:` line in its header comment.

`node scripts/check-spec-traceability.mjs`
([#2650](https://github.com/merickvaughn/lifting-logbook/issues/2650)) lists the `accepted` entries
that no test cites (apart from those checked by review), citations of IDs that don't exist or of
entries that aren't accepted, and problems in the catalogue's shape. CI runs it; it reports and
does not block until it has been calibrated (ADR-060 decision 8, [#2825](https://github.com/merickvaughn/lifting-logbook/issues/2825)).
What it checks: [`docs/runbooks/repo-guards.md`](../runbooks/repo-guards.md#specification-traceability-docsspec-tests).
