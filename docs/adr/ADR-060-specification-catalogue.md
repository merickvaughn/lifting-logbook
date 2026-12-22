# ADR-060: A Specification Catalogue Is the Source of Truth for What the App Must Do

**Status:** Accepted
**Date:** 2026-12-21
**Issue:** [#2645](https://github.com/merickvaughn/lifting-logbook/issues/2645) (part of [#2644](https://github.com/merickvaughn/lifting-logbook/issues/2644))
**Related:** [PRD](../PRD.md), [domain model](../domain-model.md), [glossary](../glossary.md), [ADR-038](ADR-038-training-time-vocabulary.md) (vocabulary)

---

## Context

Chad Fowler's Phoenix Architecture treats code as something that can be thrown away and generated
again. What must survive is the specification, the evaluations that check any implementation, the
boundaries between parts, and a record linking them. A test of a codebase under that view: if the
code were regenerated, would anything it must do be lost?

Here it would. On 2026-12-21 an inventory of the product documents found:

- The [PRD](../PRD.md) is a Draft with two personas, five jobs (J1-J5, the only requirement IDs in
  the repo), non-goals and success metrics.
- What the app must do is spread over 46 proposals, with about 670 acceptance criteria that have no
  IDs and mostly stay unticked after the proposal ships, and 59 ADRs.
- Business rules are written as rules only in
  [`training-max-precision.md`](../standards/training-max-precision.md); the others are in about ten
  ADRs, [`domain-model.md`](../domain-model.md) §4 and `packages/core`.
- Quality targets are in [ADR-019](ADR-019-slo-methodology.md),
  [`slo.md`](../operations/slo.md), other ADRs and CI guards.
- Tests cite issue numbers and ADRs. None cites a PRD job.

The vocabulary is in good shape: the glossary and the domain model define the terms, and the
domain model's divergences already use append-only IDs (D1, D2, ...) that issues cite.

## Decision

1. **The specification lives in `docs/spec/`, in four files by kind:**

   | # | File | Holds | ID form |
   |---|---|---|---|
   | 1 | `requirements.md` | What the app must do, and constraints on how | `requirement-N` |
   | 2 | `rules.md` | Business rules and invariants, stated precisely enough to test | `rule-N` |
   | 3 | `use-cases.md` | What a persona does, step by step, for a job | `use-case-N` |
   | 4 | `quality.md` | Measurable performance, availability, offline, privacy and accessibility targets | `quality-N` |

   `docs/spec/README.md` explains the scheme.

2. **IDs are append-only, as the domain model's D-numbers are.** `N` counts up from 1 in each
   file. An ID is never reused or renumbered. An entry that stops applying keeps its ID with status
   `retired` or `superseded by <id>`.

3. **Every entry carries:** its ID; a statement; its **authority**, meaning the PRD job, proposal,
   ADR or dated owner decision it comes from; and a **status**: `proposed`, `accepted`,
   `superseded by <id>` or `retired`. Only `accepted` entries describe what the shipped app must do.
   A use case also names its job, persona and the requirement and rule IDs it exercises. A quality
   entry also names how it is measured.

4. **Each document is the authority for one thing:**

   | # | Document | Authority for |
   |---|---|---|
   | 1 | `docs/spec/` | What the app must currently do |
   | 2 | ADRs | Why a decision was made, and what was rejected |
   | 3 | `docs/PRD.md` | Personas, jobs, non-goals, success metrics |
   | 4 | Glossary and domain model | What words mean, and how the model is built |
   | 5 | Proposals | History: what a change set out to do, once its criteria are in the catalogue |

   Where a proposal or ADR and an `accepted` catalogue entry disagree about current behaviour, the
   entry wins: a disagreeing ADR gets an amendment, and a disagreeing proposal is marked
   superseded. Neither is rewritten in place.

5. **A PR that changes required behaviour changes the catalogue in the same PR**: it adds, edits,
   supersedes or retires the entries concerned. A proposal's acceptance criteria become
   `proposed` entries when it is accepted, and `accepted` when it ships.

6. **Definitions get no catalogue IDs.** Terms stay in the glossary and domain model, where they are
   cheap to change. The catalogue uses those terms.

7. **A test cites the entries it checks** with a comment `// spec: requirement-12, rule-4` above the
   `describe` or `it` (or `test`) it applies to. Several IDs may be listed. A test may cite an issue
   number as well.

8. **The traceability check reports and does not block** until it has been calibrated. That check
   lists `accepted` entries no test cites and citations of IDs that don't exist. It is built in
   [#2650](https://github.com/merickvaughn/lifting-logbook/issues/2650). Making it block is a
   separate decision, taken once a known-good corpus (the repo's own tests) and a known-bad corpus
   (a dangling citation, an uncited entry) show it is right.

9. **The catalogue holds no user data, secrets or production values**, only rules and targets.

## Alternatives rejected

| # | Alternative | Why not |
|---|---|---|
| 1 | Keep proposals and ADRs as the specification | No single current view; criteria overlap and supersede each other across files, and nothing has an ID |
| 2 | Number the acceptance criteria inside each proposal | Proposals are per-change history; one requirement's current form would still be spread across several files |
| 3 | Gherkin `.feature` files as the specification | Needs Cucumber beside Jest and Playwright, duplicates the existing tests, and fits rules and quality targets poorly |
| 4 | The Phoenix reference toolchain (clauses with content-hash IDs, a requirement graph) | Still a work in progress upstream, and far more machinery than a one-owner project needs; a markdown catalogue can feed it later |
| 5 | The OpenAPI contract as the specification | Covers only the API boundary, not behaviour, rules or quality; whether to write the contract first is a separate decision |
| 6 | Short initialisms for IDs (a letter or two plus a number) | Harder to read in a test comment, and the repo avoids coined abbreviations; `requirement-12` greps just as well |

## Consequences

- Backfilling the catalogue is one-off work, split by file:
  [#2646](https://github.com/merickvaughn/lifting-logbook/issues/2646) (requirements, which sets the
  layout the others follow), [#2647](https://github.com/merickvaughn/lifting-logbook/issues/2647)
  (rules), [#2648](https://github.com/merickvaughn/lifting-logbook/issues/2648) (use cases) and
  [#2649](https://github.com/merickvaughn/lifting-logbook/issues/2649) (quality).
- Every behaviour change costs one more document edit. The same knowledge is written today in a new
  proposal's criteria; the difference is that it now lands in one current place.
- Proposals' unticked checkboxes stop mattering once their criteria are entries, so nobody needs to
  go back and tick them.
- Rules found only in code during the backfill need the owner's confirmation before they become
  `accepted`, which surfaces behaviour nobody decided on purpose.
- Until the traceability check blocks, a PR can add an entry with no test. The report makes the gap
  visible.
- Renaming an ID after tests cite it means editing those citations; append-only IDs avoid the need.
- The API contract stays generated from code ([ADR-055](ADR-055-generated-openapi-spec.md)); this
  decision doesn't change it.

## Amendments

**2026-12-21, from the review of [PR #2740](https://github.com/merickvaughn/lifting-logbook/pull/2740).**
Building `requirements.md` refined three points. `docs/spec/README.md` is where entries are
maintained, and it holds the detail.

- Decision 3: an authority may also be another PRD section, such as a non-goal, or a standard in
  `docs/standards/`.
- Decision 3: an entry may carry `**Checked by:** review` when no automated test can confirm it
  (a scope limit, or a constraint such as a runbook existing). Decision 8's report lists these
  separately rather than as uncited.
- Decision 5: editing an entry's statement in place is only for wording that leaves what is
  required unchanged. Any change to what is required, narrowing included, is a new entry that
  supersedes the old one.

**2026-12-22, from building `rules.md` ([#2647](https://github.com/merickvaughn/lifting-logbook/issues/2647)).**

- Decision 3: a rule ends with a `Code:` line naming the file and symbol that implement it, or
  saying it isn't built yet. It is a pointer for checking the rule against the code, not its
  authority. Rejected: the code path as the authority, since the code is what a rule judges.
- Decision 3: a rule whose only source is the code is `proposed`, with the authority `none written;
  found in code`, until the owner confirms it; it then becomes `accepted` with that owner decision
  as its authority. This keeps behaviour no one decided from becoming a requirement unseen.

## References

- Fowler, C. [The Phoenix Primitives](https://chadfowler.com/regenerative-software/3mjfruwwuck2d/): the specification, evaluations, boundaries and provenance as what must survive deleting the code.
- Fowler, C. [The Specification Is Not a Document](https://chadfowler.com/regenerative-software/3mtgs36dnq22o/): claims need explicit authority and status, while vocabulary stays cheap to change. Decisions 3 and 6 follow it.
- Fowler, C. [The Generative Stack](https://chadfowler.com/regenerative-software/3miwhqqvwxc2x/): evaluations as the contracts that outlive any implementation. Decisions 7 and 8 follow it.
- [Phoenix reference implementation: architecture](https://tangled.org/chadfowler.com/phoenix/blob/main/docs/ARCHITECTURE.md): its canonical graph of requirements, constraints, invariants and definitions, which the four files mirror. Alternative 4 is adopting this toolchain.
- [Cucumber: Gherkin reference](https://cucumber.io/docs/gherkin/reference/): the format alternative 3 would have used.
