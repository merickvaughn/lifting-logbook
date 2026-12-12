# Proposal: Load Amounts on Lift Modifications

**Status:** `shipped`
**Date:** 2026-12-10
**Issue:** [#2085](https://github.com/merickvaughn/lifting-logbook/issues/2085)

---

## Problem

Some sets are done with equipment that adds load without being the weight on the bar: a weighted
vest on thrusters or squats, chains on a bench press, bands on a deadlift. The app can already
record *that* a set used it, as a [lift modification](../domain-model.md#modifications-change-how-a-lift-is-performed)
([ADR-041](../adr/ADR-041-lift-modification-storage.md)), but not *how much*. The amount can only
live in the modification's name ("Vest 20 lb"), so a heavier vest means a new modification, and
history splits by amount and can't show it as a number. This serves J3 (track progress): an accurate
record of what was done. The lifter's stated goal is accurate history, not progression.

Chains and bands are a known technique, *accommodating* or *variable resistance*: the load rises as
the bar moves up, as chain links leave the floor or a band stretches [1][2]. A vest is a constant
load worn on the body. Neither is one more number to add to the bar weight: a vest loads the legs
through the whole of a thruster but is never pressed by the arms, and chains weigh less at the bottom
of a rep than at the top.

## Proposed Solution

A modification can be marked as **taking an amount**. When it is on for a set, the set records the
amount used, in the lifter's unit, beside the bar weight, which stays as it is. History, the workout
logger and the data export show the amount with the set, for example `135 × 8 · Vest 20 lb`. The
amount is optional on every set, so bands, whose tension isn't one number, can leave it blank.

The amount is a record of what was done. It changes no training max, plan, rep-max estimate, PR or
volume figure: a set's load for all of those stays its `weight`, as today. A lifter who wants a
separate max for vest or chain work already has one, by giving the modification its own max
(`maxMode: own`).

Design choices this proposal makes:

| # | Choice | Why | Rejected |
|---|---|---|---|
| 1 | The amount goes on the set, keyed by modification id, with the modification only saying it takes one | One modification ("Vest") covers every amount, so history stays together, and a set with two (vest and chains) keeps both | A fixed amount on the modification: a new modification per amount, today's problem. A list of load sources on the set, apart from modifications: a second way to say what a set used, and it would duplicate the toggles the logger already has |
| 2 | The amount never adds into `weight` or any calculation | The accurate-history goal needs no arithmetic, and no added figure is correct: a vest isn't pressed, and chains vary through the rep | Adding it to the set's load for maxes and volume, which would overstate a thruster's press and a chained bench's bottom position |
| 3 | The logger prefills the amount from the last set that had the modification on, then from an optional default on the modification | One tap when the vest is the same as last time, as the toggle itself starts from the last logged set | Asking every time with no prefill |
| 4 | On a bodyweight lift, a worn vest is the added load, as now, not a modification amount | Pull-ups and dips already store added load in `weight` (`loggedBodyWeight` holds the body weight), so recording the vest twice would double it | Moving a pull-up's vest into the modification amount, which would change how existing sets read |

## Acceptance Criteria

- [ ] A modification can be created and edited with "takes an amount" on or off, and an optional default amount; an API e2e test creates one and reads both fields back.
- [ ] A set logged with an amount-taking modification on stores the amount per modification id; a repository test (in-memory and Prisma) saves and reads back a set with two modifications, one with an amount and one without.
- [ ] A write naming an amount for a modification that is off for the set, doesn't take an amount, or has a negative amount is a 400; API tests cover each case.
- [ ] A set's response carries each modification's amount beside its `{ id, name }`; checked in the API e2e test above.
- [ ] The workout logger shows an amount field under an amount-taking toggle, prefilled from the last set that had it on, then the default; a web component test covers both prefills and a blank amount.
- [ ] History and the workout page show the amount with the set (for example `Vest 20 lb`); web component tests check the text, and Playwright runs because a display string changes.
- [ ] No training max, plan, rep-max estimate, PR or volume figure changes when an amount is added to an existing set; a core test runs `updateMaxes` and the rep-max estimate over the same sets with and without amounts and gets the same result.
- [ ] Download My Data and lift-record import round-trip the amounts; an import test reads back an export with amounts.
- [ ] `docs/domain-model.md` → Modifications describes the amount, and ADR-041 gets an amendment recording choices 1 and 2.

## Out of Scope

- Splitting a set's load by phase (the squat half of a thruster against the press half).
- Computing the load at any point in a chained or banded rep, or band tension.
- Letting the amount move a training max or count toward volume. A separate max is already available through an own-max modification.
- Logging by time or rounds, and any conditioning goal or phase; a separate proposal covers those.

## Open Questions

1. Should an amount-taking modification with its own max plan from that max regardless of amount, as it would today, or should a change of amount prompt the lifter to reset it?
2. On a bodyweight-component lift (pull-up, chin-up, dip), where a worn vest is already the added
   load (choice 4), should the logger hide the amount field of an amount-taking modification, or
   show it with a note that the vest belongs in the weight, so the vest isn't counted twice?
3. Chains are sold and talked about per side or as a pair. Should the field be labelled for the total hanging from the bar, or leave that to the lifter, with the modification's description saying which?

## References

1. Baker, D. G. & Newton, R. U. (2009). Effect of kinetically altering a repetition via the use of chain resistance on velocity during the bench press. *Journal of Strength and Conditioning Research*, 23(7). https://ro.ecu.edu.au/ecuworks/116
2. A comparison of chain-loaded and plate-loaded bench press training in Division II baseball players (2009), *Journal of Strength and Conditioning Research*, 23(1), 187–195. https://pubmed.ncbi.nlm.nih.gov/19050650/ (abstract only read; authors not checked)
3. [ADR-041: Lift Modifications Are Rows Keyed to a Lift](../adr/ADR-041-lift-modification-storage.md) and the [Lift Modifications proposal](2026-11-05-lift-modifications.md).
