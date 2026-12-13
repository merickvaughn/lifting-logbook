# Proposal: AI Supplement Recommendations — Review My Stack

**Status:** `draft`
**Date:** 2026-12-13
**Issue:** [#2217](https://github.com/merickvaughn/lifting-logbook/issues/2217)

---

## Problem

The Supplements page ([#1372](https://github.com/merickvaughn/lifting-logbook/issues/1372)) records
what the lifter takes, but it can't say whether the stack fits what they're doing now. The owner
used to get that advice from a separate AI chat thread, which never saw their training. The app
already knows the context that chat lacked: the stack, the diet and training phase
([#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560)), strength goals, body weight
and weekly training volume.

The nearest feature today is the tier-3 AI form-fill
([#1381](https://github.com/merickvaughn/lifting-logbook/issues/1381)). It completes the item form for
a name the lifter typed and sends only that name, so it can't suggest anything the lifter hasn't
already thought of.

## Proposed Solution

A **Review my stack** action on the Supplements page asks an AI model for recommendations about the
lifter's whole stack. Each recommendation is a card the lifter accepts or dismisses.

**What it recommends**
- **Stack review:** gaps for the current phase and goals, overlaps, timing changes such as moving
  a stimulant away from a late session, and items to drop.
- **New compounds, from the shared catalog only**
  ([`packages/core/src/catalog/supplements.ts`](../../packages/core/src/catalog/supplements.ts)).
  Each card shows the catalog entry's evidence level, its cautions and its sources.
- **No branded products and no "where to buy".**

**Inputs.** The lifter picks what to send, per run, in a **preview panel** that lists exactly what
will leave the app. Each optional group has a checkbox, and nothing is remembered between runs.
- The stack: generic compound names, doses and slots. The lifter's notes are never sent.
- The current diet and training phase.
- Strength goals, as lift and target only.
- The latest body weight, for per-kg doses such as creatine or protein.
- Weekly training volume, as sets per muscle group.
- An optional goal typed for this run, sent as fenced, untrusted input
  ([OWASP LLM01](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)).

The medications list ([#1382](https://github.com/merickvaughn/lifting-logbook/issues/1382)) is never
sent. [#2114](https://github.com/merickvaughn/lifting-logbook/issues/2114) tracks any opt-in.

**Privacy.** The payload is built from an allow-list, the way
[`suggestion-payload.ts`](../../apps/api/src/import-suggestions/suggestion-payload.ts) and
[`supplement-suggestion-payload.ts`](../../apps/api/src/supplement-suggestions/supplement-suggestion-payload.ts)
do it:
- custom item and lift names become placeholders;
- the user id and email are never sent;
- logs and traces carry counts and outcomes only, never the payload or the reply.

This follows CLAUDE.md → Observability item 2.

**Safety is enforced by the server, not left to the prompt.**
- The reply is validated against a schema.
- Any compound not in the catalog is dropped.
- Any dose above the catalog entry's upper bound is dropped. This needs a new, sourced,
  machine-readable upper bound on catalog entries, because today's `typicalRange` is free text.
  An entry without a bound can be recommended by name, but not with a dose.
- In the browser, the existing stack advisories run against the stack as it would be with the
  recommendation, and any flag they raise shows on the card. The medication-interaction rules from
  [#1382](https://github.com/merickvaughn/lifting-logbook/issues/1382) join them once #1382 lands.
  It is still open as of 2026-12-13, with PR #2106 unmerged. If #1382 hasn't landed when this is
  built, the build either waits for it or files a linked follow-up for the medication flags.
- Every card says it isn't medical advice and to confirm with a pharmacist or doctor.
- Nothing changes until the lifter accepts a card. An accepted card opens the normal item form,
  prefilled, so the change goes through the usual write path and its change log.

**Model and cost.** The recommendations get their own setting, `SUPPLEMENT_RECOMMENDATIONS_PROVIDER`
and `SUPPLEMENT_RECOMMENDATIONS_MODEL`, which is off by default and separate from the import and
form-fill suggestions. They use the existing `ILlmClient` port with `claude-sonnet-5-5`
([Claude models overview](https://platform.claude.com/docs/en/about-claude/models/overview)).
- A run is roughly 4k tokens in and 3k out: about $0.04 at the $2 / $10 per million token list
  price. That's billed to the app's Anthropic API key, not to a Claude subscription.
- Each lifter gets 5 runs a day, counted like the existing suggestion usage.

**Storage.** None. Recommendations exist only on screen. Accepted ones land in the stack and its
change log.

## Acceptance Criteria

- [ ] The payload builder sends only allow-listed fields and only the groups ticked in the preview.
  Notes, medications, user id and raw custom names never appear in it. Check: a payload spec that
  fails if any other field is sent.
- [ ] The typed goal reaches the model only as a fenced untrusted field, and the system prompt holds
  none of the lifter's data. Check: a prompt spec.
- [ ] A reply naming a compound outside the catalog, or a dose above the entry's upper bound, is
  dropped before it reaches the browser. Check: validation spec cases for both.
- [ ] Every catalog entry with an upper bound cites a source in `SUPPLEMENT_SOURCES`. Check:
  `packages/core/tests/core/catalog/supplements.test.ts`.
- [ ] With the provider unset, the endpoint returns an "off" result and the page hides the action.
  Check: an API in-memory e2e test and a web component test.
- [ ] The sixth run in a day returns a `limited` result with a retry time. Check: an API e2e test.
- [ ] The preview panel lists each group that will be sent, with its checkbox. Running without the
  optional groups sends only the stack. Check: a web component test and a Playwright test.
- [ ] A card whose recommendation would set off an advisory shows that flag and the "not medical
  advice" note. Check: a web component test.
- [ ] Once #1382 has landed, a card whose recommendation would set off a medication-interaction rule
  shows that flag too. Check: a web component test, or a linked follow-up issue if #1382 is still
  open when this is built.
- [ ] Accepting a card opens the item form prefilled. Dismissing it, or closing the page, writes
  nothing. Check: a web component test and the API change-log e2e.
- [ ] Logs and spans for a run carry counts, outcome and timing only. Check: a service spec that
  captures the logger.

## Out of Scope

- **Branded products, label lookups and where to buy.** Tier 2 already covers labels for a product
  the lifter names.
- **Compounds not in the catalog.** Growing the catalog is a separate PR, with sources.
- **Sending medications.** Tracked by [#2114](https://github.com/merickvaughn/lifting-logbook/issues/2114).
- **Storing runs or a history of advice.**
- **Scheduled or automatic runs.** The lifter starts every run.
- **Sleep and food-intake data.** The app has neither (see the [PRD](../PRD.md) Non-Goals).
- **Mobile.** Web first.
- **Dosing beyond the catalog's sourced upper bounds, and any diagnosis or treatment claim.**

## Open Questions

- Should the catalog's upper bounds be per day from supplements only, or from all sources (NIH ODS
  publishes both for some nutrients)? This decides which number the dose check compares against.
- Does the volume input need the per-muscle counter from
  [#1013](https://github.com/merickvaughn/lifting-logbook/issues/1013) for the current week only, or
  averaged over the last four weeks?

## References

- [NIH Office of Dietary Supplements fact sheets](https://ods.od.nih.gov/factsheets/list-all/):
  the source for upper limits.
- [AIS Supplement Framework](https://www.ais.gov.au/nutrition/supplements): the source for evidence
  levels.
- [OWASP Top 10 for LLM Applications: LLM01 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/).
- [Claude models overview](https://platform.claude.com/docs/en/about-claude/models/overview).
- [Supplements proposal](2026-11-18-supplements-module.md),
  [ADR-046](../adr/ADR-046-supplement-storage.md),
  [#1381](https://github.com/merickvaughn/lifting-logbook/issues/1381),
  [#1382](https://github.com/merickvaughn/lifting-logbook/issues/1382).
