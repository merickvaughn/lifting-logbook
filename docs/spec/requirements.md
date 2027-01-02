# Requirements

What Lifting Logbook must do, and the constraints on how. The scheme (IDs, fields, statuses, how
to change an entry) is in [README.md](README.md); the decision behind it is
[ADR-060](../adr/ADR-060-specification-catalogue.md).

Precise values (formulas, rounding, thresholds, limits) are business rules and belong in
[`rules.md`](rules.md); measurable targets belong in [`quality.md`](quality.md).
An entry here says what the app does and, where a rule decides the detail, says so.

## Contents

| # | Area |
|---|---|
| 1 | [Accounts and sign-in](#accounts-and-sign-in) |
| 2 | [Data isolation](#data-isolation) |
| 3 | [API contract](#api-contract) |
| 4 | [Programs and macrocycles](#programs-and-macrocycles) |
| 5 | [Macrocycle dashboard](#macrocycle-dashboard) |
| 6 | [Workout schedule](#workout-schedule) |
| 7 | [Workout logging](#workout-logging) |
| 8 | [Grouped and staged sets](#grouped-and-staged-sets) |
| 9 | [Timed groups](#timed-groups) |
| 10 | [Workout timer](#workout-timer) |
| 11 | [Training maxes](#training-maxes) |
| 12 | [Onboarding](#onboarding) |
| 13 | [Strength goals](#strength-goals) |
| 14 | [Lifts](#lifts) |
| 15 | [Weekly sets per muscle group](#weekly-sets-per-muscle-group) |
| 16 | [Focus work](#focus-work) |
| 17 | [Diet and training phases](#diet-and-training-phases) |
| 18 | [Supplements](#supplements) |
| 19 | [Body weight and measurements](#body-weight-and-measurements) |
| 20 | [Physique](#physique) |
| 21 | [History](#history) |
| 22 | [Import](#import) |
| 23 | [Export, backups and clearing data](#export-backups-and-clearing-data) |
| 24 | [Settings](#settings) |
| 25 | [Mobile and sync](#mobile-and-sync) |
| 26 | [Operations](#operations) |
| 27 | [Scope limits](#scope-limits) |
| 28 | [Navigation](#navigation) |
| 29 | [Program compliance](#program-compliance) |

---

## Accounts and sign-in

### requirement-1

**Status:** accepted · **Authority:** [ADR-005][adr-005]; [J5][jobs]

A person signs in through the hosted sign-in page. A signed-out visitor to any signed-in screen is
sent to sign in.

### requirement-2

**Status:** accepted · **Authority:** [ADR-005][adr-005]; [ADR-032][adr-032]

Every API route except the health, readiness and version probes requires a lifter's bearer token,
which the API verifies. A request with a missing or invalid token is refused. The one exception is
the internal supplement sheet mirror, which accepts only a Google-signed service token
([ADR-047][adr-047]).

### requirement-3

**Status:** accepted · **Authority:** [ADR-032][adr-032]

The API accepts browser calls only from an explicit list of allowed origins.

### requirement-4

**Status:** superseded by [requirement-316](#requirement-316) · **Authority:**
[PRD non-goal: commercial SaaS][non-goals]; superseded by owner decision, [#3225][i-3225]
(2026-12-28)

Accounts exist for a known, small set of users. The app has no self-serve signup, billing or
subscriptions.

### requirement-316

**Status:** accepted · **Authority:** [PRD non-goal: commercial SaaS][non-goals]; owner decision,
[#3225][i-3225] (2026-12-28)

Anyone may make an account, on the web app or in the mobile app ([use-case-25](use-cases.md#use-case-25)).
The app has no billing or subscriptions.

### requirement-352

**Status:** accepted · **Authority:** [#3133][i-3133] (2027-01-01)

When the mobile app can't finish loading the lifter's sign-in, such as when it is opened with no
connection, it says within 10 seconds of launch that it can't connect and offers Retry, rather
than showing a spinner with no end. While the message shows, it also tries again by itself every 10
seconds, so it opens the signed-in screens once the connection is back, with or without a tap.

## Data isolation

### requirement-5

**Status:** accepted · **Authority:** [ADR-010][adr-010]

A signed-in user can read and change only their own data. Another user's rows are invisible to
every read and write, including a request that names one by its id.

### requirement-6

**Status:** accepted · **Authority:** [ADR-010][adr-010]

If the database cannot tell which user a request belongs to, a read returns no rows and a write is
refused.

### requirement-7

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decision 1); client-supplied ids are [#1696][i-1696]

A write that supplies an identifier already used by another user's row is refused without
revealing anything about that row.

## API contract

### requirement-8

**Status:** accepted · **Authority:** [ADR-006][adr-006]

The API is REST over HTTP with JSON bodies. It offers no GraphQL endpoint.

### requirement-9

**Status:** accepted · **Authority:** [ADR-052][adr-052]

Every route a client uses is served under the `/v1` path prefix. The health, readiness and version
probes are served without a prefix. Until [#1709][i-1709] lands, the other routes are also still
served without the prefix.

### requirement-10

**Status:** accepted · **Authority:** [ADR-053][adr-053]

A failed request returns one error body shape, with a human-readable message and a kebab-case error
code from a fixed list.

### requirement-11

**Status:** accepted · **Authority:** [ADR-055][adr-055]

The API publishes an OpenAPI description of every route, and the committed description always
matches what the code generates.

### requirement-12

**Status:** accepted · **Authority:** [ADR-056][adr-056]

The web client checks the API's responses on the logging path (lift records, the workout, training
maxes and their history) against a shared schema. A read that doesn't match fails; a write that
doesn't match is reported and its body still used.

### requirement-218

**Status:** proposed · **Authority:** [ADR-056][adr-056] (decision 8); [#1754][i-1754]

The web and mobile clients check every API response they use against a shared schema, not only the
logging path's.

### requirement-13

**Status:** accepted · **Authority:** [ADR-054][adr-054]

The API limits request volume per signed-in user, and per client address for requests without a
user. An over-limit request gets a rate-limited error body.

### requirement-14

**Status:** accepted · **Authority:** [ADR-051][adr-051] (decision 3)

Creating, changing or deleting a logged set, changing a lift in a workout, and creating a focus
block each accept an `Idempotency-Key`. Sent again with a key the API has already answered, the
write returns the first response without running again; the same key with different content is
refused.

## Programs and macrocycles

### requirement-15

**Status:** accepted · **Authority:** [PRD overview: program support][prd-overview]; [J2][jobs]

The lifter can browse the built-in program catalogue and choose a program. Choosing a program keeps
the lifter's history and training maxes.

### requirement-16

**Status:** accepted · **Authority:** owner decision, [PR #255][pr-255] (2026-05-15); [ADR-048][adr-048] (the program's length)

The lifter can create, edit and delete their own program in an editor, as rows of day, lift, week,
sets, reps and load, and can set the program's length.

### requirement-258

**Status:** accepted · **Authority:** owner decision, [#2843][i-2843] (2026-12-23)

The program editor names each row by the lift it stores: a catalog lift by its catalog name, however
the row spells it (an abbreviation from an imported sheet, an alias or an id), and a custom lift by
its name. Saving keeps each row's stored spelling.

### requirement-256

**Status:** accepted · **Authority:** owner decision, [#2858][i-2858] (2026-12-23)

The program editor shows each row's back-off percentage for each week, as stored, and the lifter can
change it there. A lift added in the editor starts with the default, which the lifter can see. A
value the app would refuse ([rule-83](rules.md#rule-83)) can't be saved, and the field says why.

### requirement-276

**Status:** accepted · **Authority:** owner decision, [#2909][i-2909] (2026-12-25)

The program editor says what each of a row's less familiar fields means (Group, Activation, and for each week
Sets and Reps, AMRAP, Increment, Warmup %, Load %, Back-off %, Holds Max, Last set and its stage
fields) next to that row, in words a phone
shows, and each field is tied to its meaning so a screen reader reads it with the field.

### requirement-17

**Status:** accepted · **Authority:** [Initial training max discovery][p-discovery]

Each program week is a training, test or deload week, and the current macrocycle reports the type
of its current week.

### requirement-18

**Status:** accepted · **Authority:** [Initial training max discovery][p-discovery]

A deload week never moves a training max. A test week sets the training max from the lifter's
attempt instead of adding the usual increment.

### requirement-19

**Status:** accepted · **Authority:** [ADR-042][adr-042]; [Import macrocycle assignment][p-macro-import]

The lifter can start a macrocycle of their program. Each macrocycle keeps a stable id, a program's
macrocycles are numbered in date order, and history lists them.

### requirement-20

**Status:** accepted · **Authority:** owner decision, [#1550][i-1550] (2026-12-01); owner decision, [PR #2334][pr-2334] (2026-12-14)

The lifter can start the next macrocycle, on the same or another program, and sees the training
maxes it will start from before starting it.

### requirement-235

**Status:** accepted · **Authority:** owner decision, [#2675][i-2675] (2026-12-21); [ADR-048][adr-048] (Amendment 1)

Starting the next macrocycle, the lifter can choose how long it runs, with the program's own length
as the default: whole mesocycles for a program built from them, weeks for a repeating one, at most
52 weeks. The choice applies to that macrocycle only.

This entry was first published as a second requirement-232, an ID [ADR-049][adr-049]'s alternative
names entry already held; it took the next free ID.

### requirement-236

**Status:** accepted · **Authority:** owner decision, [#2726][i-2726] (2026-12-22); [ADR-048][adr-048] (Amendment 2)

From the dashboard of the macrocycle in progress, the lifter can lengthen or shorten it, within the
bounds of [requirement-235](#requirement-235). Logged workouts keep their numbers. When a shorter
length would leave logged workouts past its end, the lifter chooses to keep them as extra, outside
the schedule, or to move them onto the last days not yet logged, or to shorten less, and the app
names the shortest length that holds them. The lifter also chooses how the schedule follows: every
workout keeps its date and the end is extended or trimmed (the default), or every workout not yet
logged is re-dated from today across the new length.

### requirement-21

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 23)

The lifter can log a workout that belongs to no program. It appears in history, changes no
program, and cannot be dated in the future.

### requirement-237

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

The lifter keeps one list of proposed additions, apart from any program's plan. Each entry names a
lift, catalog or custom, and may name a custom program and a day in it, and carry a note.

### requirement-242

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

The lifter can add, edit and remove proposed additions from the program editor, and each change is
kept without saving the program.

### requirement-238

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

Promoting a proposed addition in the program editor adds its lift to a day as a planned row in
every week and, once the program is saved, removes the entry.

### requirement-239

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

The lifter can move a planned row out of a program into proposed additions: once the program is
saved, the row is gone from every week and an entry names its lift, the program and the day.

### requirement-240

**Status:** superseded by [requirement-268](#requirement-268) · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

A program's details on the Browse view list the proposed additions that name that program.

### requirement-268

**Status:** accepted · **Authority:** [#2854][i-2854] (2026-12-24): the Browse view lists only built-in programs, and an entry can name only a custom program, so the list goes where custom programs are listed

Each custom program in the program editor's list of the lifter's programs (My Programs → Edit
Custom) lists, read-only, the proposed additions that name it.

### requirement-282

**Status:** superseded by [requirement-311](#requirement-311) · **Authority:** owner decision, [#2881][i-2881] (2026-12-27): "Add, edit, remove too"

The mobile app has a Proposed additions screen, opened from the More tab, that lists the lifter's proposed
additions under the custom program each names, then those naming no program, and adds, edits and
removes entries, each kept at once. Promoting an entry and moving a row out of a program are done
on the web until the phone's program editor gains them, piece 4 of [#3150][i-3150] ([#3127][i-3127]).

### requirement-311

**Status:** accepted · **Authority:** owner decision, [#2881][i-2881] (2026-12-27): "Add, edit, remove too"; owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3327][i-3327]

The mobile app has a Proposed additions screen, opened from the More tab, that lists the lifter's proposed
additions under the custom program each names, then those naming no program, and adds, edits and
removes entries, each kept at once. The phone's program editor lists them too, the open program's
first: Promote adds an entry's lift to a day the lifter picks, and Move to proposed additions takes a
lift out of every week. Both wait for the program's save, then the entry leaves the list or the
moved lift joins it naming its day, with the web editor's rules; each can be undone before the save,
and a list update that fails after the save is offered again while the save stands.

### requirement-241

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

Proposed additions change no workout, plan, training max, weekly set count or suggestion.

### requirement-243

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

Deleting a program keeps the proposed additions that named it, with no program and no day.

### requirement-253

**Status:** accepted · **Authority:** [#2853][i-2853] (2026-12-23), from its review: a list of ideas, not a log

A lifter can keep up to 100 proposed additions, and a day named on one must be a day its program
has.

## Macrocycle dashboard

### requirement-22

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]; [ADR-038][adr-038]

The macrocycle page opens the active macrocycle's dashboard. A macrocycle number other than the
current one shows a not-found page.

### requirement-23

**Status:** accepted · **Authority:** owner decision, [#1550][i-1550] (2026-12-01)

With no current macrocycle, a lifter with no training maxes is sent to onboarding, and a lifter
with training maxes is offered to start the next macrocycle.

### requirement-24

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]; [J3][jobs]

The dashboard lists every week of the macrocycle with its workouts, grouped under mesocycle
headings when the program has more than one.

### requirement-219

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]

On the dashboard the current week is open and the others are closed, and any week can be opened or
closed.

### requirement-261

**Status:** accepted · **Authority:** owner decision, [#2926][i-2926] (2026-12-24)

When no workout of the macrocycle is upcoming, the dashboard opens the first week that holds a
missed workout, so the next workout that can still be logged shows on arrival.

### requirement-220

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]; [J3][jobs]

The dashboard shows how many of the macrocycle's workouts are completed, out of its total.

### requirement-25

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]; [J3][jobs]

Each workout shows whether it is completed, upcoming, missed or skipped. A missed workout changes no
training max and can still be opened and logged.

### requirement-26

**Status:** accepted · **Authority:** [J2][jobs]; [Cycle dashboard screen][p-dashboard]

Before a session, each workout shows its planned sets with weights worked out from the lifter's
training maxes.

### requirement-27

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]

Selecting a workout opens its detail page, from which the lifter can start logging it, change its
lifts and, where the workout has one, start its timed run.

### requirement-255

**Status:** accepted · **Authority:** owner decision, [#2871][i-2871] (2026-12-23)

From the dashboard, the lifter can start logging any upcoming or missed workout without opening its
detail page first. A completed or skipped workout offers no way to start it there.

### requirement-265

**Status:** accepted · **Authority:** owner decision, [#2934][i-2934] (2026-12-24)

On the dashboard, a workout's links to start it and to open its details come before its planned
sets, so the lifter reaches them without scrolling past the sets, at desktop and phone size.

### requirement-276

**Status:** accepted · **Authority:** owner decision, [#3057][i-3057] (2026-12-25)

At the top of the dashboard, under its heading, an Up next card names the next workout to log, with
its day, date and lifts and links to start it and to open its details, so the lifter starts it from
the first screen at desktop and phone size. The next workout is the first upcoming one or, with none
upcoming, the first missed one. With neither, the card is not shown. When the workout falls on the
lifter's today, the card says "Today" before its date, and it names a lift on two slots once.

## Workout schedule

### requirement-28

**Status:** accepted · **Authority:** [Workout scheduling override][p-schedule]; [ADR-037][adr-037]

The lifter can set no schedule, fixed training days, or rotating weekly patterns. The schedule
gives the program's workouts dates without changing their numbers.

### requirement-29

**Status:** accepted · **Authority:** [Workout scheduling override][p-schedule]

Each workout in a macrocycle has a scheduled date, shown on the dashboard and on the workout.

### requirement-30

**Status:** accepted · **Authority:** [Workout scheduling override][p-schedule]; [ADR-037][adr-037]

Saving a schedule re-dates the current macrocycle's remaining workouts, unless the lifter clears
the option to do so.

### requirement-31

**Status:** accepted · **Authority:** owner decision, [PR #185][pr-185] (2026-05-06); owner decision, [PR #277][pr-277] (2026-05-17)

The lifter can reschedule a workout, skip it with a reason, and undo the skip.

### requirement-32

**Status:** accepted · **Authority:** [Workout scheduling override][p-schedule] (phase 4)

The lifter can change the date a workout is logged on, and every view then shows the logged date.

## Workout logging

### requirement-33

**Status:** accepted · **Authority:** [J1][jobs]; [Workout logging screen][p-logging]

The logger shows one lift at a time with a marker per lift, and an overview of the whole workout.
The lifter can jump to any lift from either.

### requirement-34

**Status:** accepted · **Authority:** [J4][jobs]; [Workout logging screen][p-logging]; [Body weight history][p-body-weight]

When a workout has a lift with a body-weight component and no weigh-in is recorded for the
workout's date, the logger asks for body weight before showing the lifts, and saves it as that
date's weigh-in.

### requirement-259

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; [Body weight history][p-body-weight]

The workout's body-weight prompt ([requirement-34](#requirement-34)) names the date the weigh-in is
saved for, so a past workout's prompt doesn't read as today's.

### requirement-260

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; [Body weight history][p-body-weight]

Once the body-weight prompt has saved, the logger's Body weight row shows that weight and says it is
saved, so the lifter isn't left to press Save again.

### requirement-266

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; [Body weight history][p-body-weight]

The body-weight prompt offers the workout's date, so the lifter can change it before saving; the
weigh-in is then saved for the new date, and the workout moves to it as the logger's Date row moves
it.

### requirement-269

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; [#2971][i-2971] (2026-12-24)

Before anything in a workout is logged, a date changed on its page (the logger's Date row or the
body-weight prompt) moves the workout to that date, so the page shows it, and the prompt asks about
it, when the lifter leaves and comes back. Once a set is logged, the sets carry the date.

### requirement-271

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; [#3004][i-3004] (2026-12-24)

When the date of a workout with nothing logged moves away from a day whose weigh-in the lifter saved
from that workout's body-weight prompt, the page says the weigh-in is still on that day and offers to
move it to the new date (saving it there and deleting the old day's) or keep it where it is. The
offer is announced when it appears, is still made after the page is reloaded or reopened on that
device until the lifter answers, and the lifter's choice is shown on the page. Saving a weight for the
new date answers it: the old day's weigh-in stays, and the offer is withdrawn so it can't overwrite
the weight just saved. The offer comes before the Body weight field. Once the weigh-in is kept, the
page says which days now hold a weigh-in, and lets the lifter delete the old day's there, after a
confirmation. A move never replaces a weigh-in the new date already has: when the new date has
one, the weigh-in is kept on its day, and the page says both days hold one and offers the same
delete. Nothing is moved while the workout's own date change hasn't
been saved, and a weigh-in edited or deleted since the prompt saved it is offered as it now is, or
not at all.

### requirement-272

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; [#2940][i-2940] (2026-12-25)

A workout with nothing logged opens at its planned date, even when that date is past. When the date
shown is before today, the logger's Date row and the body-weight prompt name it ("This workout
is dated Mon, Jan 6, 2025", whether it is the planned date or one the lifter typed) and offer to
move the workout to today in one action; doing so moves it as any date change does
(requirement-269). A workout dated today or later, a completed workout, and one with a set logged
offer nothing.

### requirement-35

**Status:** accepted · **Authority:** [J4][jobs]; [Body weight history][p-body-weight]

For a lift with a body-weight component, the app shows the added weight to load, worked out from the
weigh-in on the workout's own date, and says body weight is not logged when that date has none.

### requirement-36

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]

Warm-up sets are shown for reference and are not logged.

### requirement-37

**Status:** accepted · **Authority:** [J1][jobs]; [Workout logging screen][p-logging]

Working sets are prefilled with the planned weight and reps. The lifter logs each set's weight and
reps, with an optional note.

### requirement-38

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]

The lifter can reopen a logged set, change it and save it, or delete it.

### requirement-257

**Status:** accepted · **Authority:** owner decision, [#2885][i-2885] (2026-12-23)

A working set can't be logged while an earlier set of its lift is still open, as [rule-321](rules.md#rule-321)
decides. Its row says which set to log first, and its weight, reps and notes can still be typed.

### requirement-273

**Status:** accepted · **Authority:** owner decision, [#2929][i-2929] (2026-12-25)

Pressing a waiting set's Log, or Enter in one of its fields, answers the press: the note saying which
set to log first stands out, and a screen reader is told the set can't be logged yet and which set to
log first. The waiting row offers to go to that set, which moves focus to its reps. The lifter stays
where they are until they choose to go, and nothing is logged.

### requirement-275

**Status:** accepted · **Authority:** [#3013][i-3013] (2026-12-25)

Reloading the workout logger, or coming back to it with Back, opens it on the lift that was shown,
or on the superset holding it, including after sets were logged there. Opening the workout any
other way, such as from the workout list, opens it on its first lift. Two places aren't kept: a
lift the workout has twice reopens on its first occurrence, and a barbell complex reopens on the
lift shown before it.

### requirement-251

**Status:** accepted · **Authority:** owner decision, [#2878][i-2878] (2026-12-23); owner decision, [#2897][i-2897] (2026-12-24); [ADR-051][adr-051] (Amendment 2)

A set is saved when the lifter logs it. When the save can't reach the server (no connection, a
timeout or a server error), the set is kept on the device, shown as logged and not sent yet, and
sent again when the connection returns, from any signed-in page, as first logged and carrying the
same idempotency key each time. A set not sent yet can be edited or deleted on the device; the edit
or delete is sent to the stored set once the set is stored. An edit or a delete of a set already
saved that can't reach the server is kept on the device the same way: an edited set shows as edited
and not sent yet, a deleted one as not logged, and the edit or delete alone is sent to the saved set
when the connection returns ([#2897][i-2897]). Each signed-in user's sets are kept
apart on a shared device, and sent only while that user is signed in. Finishing a workout with sets
not sent yet says so first, and offers no training-max reset for a lift with a set still not sent
when the resets are offered; a send already going is waited for briefly first ([#2898][i-2898]). A
set the server refuses on a resend shows as not saved, and is listed with the server's message
until the lifter discards it. Every signed-in page names each set waiting to send (its lift, set,
what is sent and the workout's date), says for a while once the sets that waited are sent, and
History says how many waiting sets it doesn't list yet ([#2891][i-2891]).

### requirement-274

**Status:** accepted · **Authority:** [#3017][i-3017] (2026-12-25)

An edit or a delete of a saved set kept on the device ([requirement-251](#requirement-251)) still
reaches that set when its macrocycle was renumbered before the change was sent: it is sent to the
set at the macrocycle's new number, and isn't shown as not saved. A kept edit or delete whose set is
no longer there, because its workout moved to another date or the set was deleted elsewhere, shows
as not saved (an edit) or not done (a delete), naming the change and saying why, what to do and
what Discard does, until the lifter discards it. Discard then clears it without showing the set as
logged again.

### requirement-39

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]

A workout whose working sets are all logged opens read-only.

### requirement-40

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]; owner decision, [#2051][i-2051] (2026-12-10)

Once every set is logged, the lifter can finish the workout. Before then, the lifter can end it
early after a confirmation, which leaves the unlogged sets unlogged.

### requirement-41

**Status:** accepted · **Authority:** owner decision, [PR #186][pr-186] (2026-05-06); [ADR-059][adr-059]

The lifter can add, replace or remove lifts in one workout through Manage Lifts, without changing
the program.

### requirement-332

**Status:** accepted · **Authority:** owner request, [#3393][i-3393] (2026-12-30)

On the web logger, logging the last set left to log of the lift or group shown moves the logger
to the next lift or group that still has a set to log, as Next does, looking past the last to the
first, and says so on the status line ("Logged Squat, set 3. Next: Bench Press."). With none left,
it shows the first complex with no round saved, as Next does after the last lift, and with none of
those, it opens the overview and finish view and says that. It stays where it is after a set that isn't
the lift's last, after saving an edit, while the lifter has gone on to another set's field, for a
set kept to send later (so "Not sent yet" stays in sight), and on a group whose time is up until
its last set is logged.

### requirement-346

**Status:** accepted · **Authority:** [#1579][i-1579] (web); [#3330][i-3330] (mobile, 2026-12-31)

The workout logger lets the lifter add a set after a lift's last: **+ Set** on the web, **Add a
set** on a lift's own card on the phone, so a lift with no sets planned can still be logged. The
added set is filled in from the set before it, as logged or else as planned, and opens empty when
there is none. It logs with the max held and no planned weight, so it moves no training max on its
own. Until it is logged it can be taken off again, and a set past the plan that was removed
elsewhere stays on the phone with its values to log again.

### requirement-363

**Status:** accepted · **Authority:** [#3437][i-3437] (mobile, 2027-01-01)

A set added past the plan and not yet logged stays on the device until the workout is finished or
ended: on the web after a reload, and on the phone after the Workout tab is left or the app is
ended. Finishing or ending the workout clears the added sets and keeps only what else the day
recorded, such as the sets a training-max reset answered. The web and the phone keep these under
the same key and in the same form.

## Grouped and staged sets

### requirement-42

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

The lifter can group lifts as a superset (two lifts) or a circuit (three or more), for this workout
only or for every occurrence of the program day. A group shows as one card that runs its rounds in
order, and the lifter can ungroup it.

### requirement-43

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

A program row can name a group, through the program editor or a program file.

### requirement-44

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

The lifter can save named groups in Settings and add a saved group to a workout.

### requirement-45

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

A logged set carries its group, and history says which lifts it was grouped with and in which
round.

### requirement-46

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

The lifter can log a drop set or a rest-pause set as one set with later stages, each with its own
weight and reps, and a program row can plan stages on its last set. A complex's sets cannot have
stages.

## Timed groups

### requirement-47

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]; [Tabata work-rest timing][p-tabata]

A program row can give its group a timing: a time cap, a round every fixed interval, or rounds of
work then rest. Every member of a group carries the same timing. Only work-then-rest timing may be
given to a single lift; the other timings need a group.

### requirement-48

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]

A capped group runs a clock from its first logged set. Sets logged after the cap are marked over
time, the group counts as done when the clock ends, and the lifter can add a round while it runs.

### requirement-49

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]; owner decision, [#2065][i-2065] (2026-12-10)

A capped group's lifts progress by the total reps done inside the cap.

### requirement-50

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]

An interval group is logged round by round.

### requirement-51

**Status:** accepted · **Authority:** [Tabata work-rest timing][p-tabata]

The timer runs each work-then-rest round at the planned lengths, not the lifter's own rest and
preparation settings.

### requirement-52

**Status:** accepted · **Authority:** [Tabata work-rest timing][p-tabata]

After a work-then-rest run, the logger shows one reps entry per round, prefilled from the last
matching workout.

## Workout timer

### requirement-53

**Status:** superseded by [requirement-278](#requirement-278) · **Authority:** [Workout rest timer][p-rest-timer]

The lifter can start a timed workout from the workout detail page. The timer page has a dial and a
settings tab, and the detail page shows a docked small timer.

### requirement-54

**Status:** accepted · **Authority:** [Workout rest timer][p-rest-timer]; [Grouped and staged sets][p-grouped]

The timer runs each set as preparation, set and rest, in planned order, with warm-ups optional and
no rest after the last set. A group's members run back to back with one rest per round.

### requirement-55

**Status:** accepted · **Authority:** [Workout rest timer][p-rest-timer]

The lifter can choose among the timer's duration presets, which include heavier and lighter days,
and edit every duration.

### requirement-56

**Status:** accepted · **Authority:** [Workout rest timer][p-rest-timer]

The timer alerts by beep, by vibration, by both or silently, with an optional countdown before a
set. When a rest runs out, it either starts the next set or keeps counting past zero, as the lifter
chooses.

### requirement-57

**Status:** accepted · **Authority:** [Workout rest timer][p-rest-timer]; [ADR-035][adr-035]

By default the screen stays awake while the timer runs, and the lifter can turn that off. A running
timer survives leaving the page and coming back.

### requirement-58

**Status:** accepted · **Authority:** owner decision, [#2709][i-2709] (2026-12-21)

Each set in the logger has a control that starts the timer at that set, so the lifter can log
actual reps and weight during a timed workout.

### requirement-59

**Status:** accepted · **Authority:** [Workout in progress bar][p-in-progress-bar]

While a timed workout runs, a bar under the navigation of every signed-in page shows the workout's
name and the time left, says when it is paused, and links back to the workout.

### requirement-221

**Status:** accepted · **Authority:** [Workout in progress bar][p-in-progress-bar]

The workout-in-progress bar is hidden on a page that already shows the timer, and disappears when
the run ends.

### requirement-335

**Status:** accepted · **Authority:** owner request, [#3403][i-3403] (2026-12-30)

When the timer says a rest aloud in full, the set it names as up next comes with its weight and
reps, as the screen shows them ("Rest, 2 minutes. Up next: Bench Press, Set 1, 200 lbs for 5").

### requirement-336

**Status:** accepted · **Authority:** owner request, [#3391][i-3391] (2026-12-30: "notify in both web and mobile when a timer finishes while unfocused"; the form chosen 2027-01-01)

When a timer phase ends by its own time while the phone app is in the background, with the timer's
Notification setting on, the phone shows a heads-up notification that the phase ended and names the
phase that starts ("Now: Rest · Bench Press · …"), or says every timed set is done. It has its own
"Timer alerts" channel with no sound or vibration of its own, since the run's vibration and speech
already sound the end. A tap, the notification's own buttons included, shows none, nor does a phase
caught up on long after its end. Coming back to the app clears it, and a later phase end replaces it.

### requirement-337

**Status:** accepted · **Authority:** owner request, [#3396][i-3396] (2026-12-30: "Allow voice to be chosen; default to male."; mobile speech in this stream)

The timer says each phase aloud on the web and on the phone, in the same words and under the same
Say the phase aloud setting. The lifter chooses the voice from the device's voices in the app's
language, separately on the web and on the phone. With no voice chosen, or one the device lacks, a
voice known by name to be male is used where the device has one, else the device's default voice.

### requirement-278

**Status:** accepted · **Authority:** owner decisions on [#3067][i-3067] (2026-12-27)

The timer runs on the same screen as the logger, so the lifter logs each set without leaving the
timer. The lifter can start a timed workout from the dashboard's Up next card, the workout detail
page or the logger. The logger shows a docked timer: a bar along the bottom on a phone, and a column
beside the sets with the dial, progress and session queue on a wide screen. The dock expands to a
sheet with the dial, the controls, the session queue, the progress and estimate, and a settings tab.
The old timer page's address opens the logger.

### requirement-331

**Status:** accepted · **Authority:** owner request, [#3392][i-3392] (2026-12-30)

When a set's own time runs out, or End set ends it, the logger puts the focus in that set's reps
field with its text selected, so the lifter can type the count at once. It leaves the focus where
it is while the lifter is typing in another field. While the timer sheet is open it moves nothing
behind it, and puts the focus in that reps field when the sheet closes. It moves nothing when the
lifter's Log ends the set, when a run is read back on load, when the lifter comes back to the lift
later, or when the timer goes back (which also drops reps waiting for the sheet to close).

### requirement-333

**Status:** accepted · **Authority:** owner request, [#3394][i-3394] (2026-12-30)

When the timed run ends, the logger asks "Finish the workout now, or later?" with Finish now and
Later. Finish now finishes the workout as Finish workout does, or, with sets still unlogged, goes
through End workout's confirmation. Later, or Escape, leaves the workout open with only the timer
ended. End timer, on the bar or the sheet, asks at once; behind the open sheet the question waits
until it closes. A run that runs out ends on its last set's own time, when that set's reps are due
(requirement-331), so it asks once the lifter logs a set or saves a complex round, or at once if
every set is already logged. It doesn't ask on a read-only workout, or with nothing logged, where End workout isn't
offered either.

### requirement-334

**Status:** accepted · **Authority:** owner request and decisions, [#3395][i-3395] (2026-12-30)

A workout of the current macrocycle that has logged sets but isn't finished (no Finish workout or
End workout) is reminded about. On the web, when the timed run ends with the workout unfinished
while the page is away (hidden, or its window not focused), the tab shows a notification saying
how many sets are left, or that only Finish workout is, if notifications are allowed; it opens the
workout and is closed when the workout is finished. Every signed-in page shows a banner for the
latest such workout, linking to it, until it is finished or dismissed for that workout; not on that
workout's own pages, nor while the workout-in-progress bar shows it. A skipped workout is never
reminded about. Settings → Reminders has a switch, on by default, and the times the phone reminds
at, the next morning (08:00) and the evening before the next scheduled workout (19:00); they are
kept with the timer settings, so both apps use the same ones. On the phone ([#3440][i-3440]),
when the app leaves the front with the Workout tab's workout started and not finished, local
notifications are scheduled for the next morning at the morning time and, when the macrocycle has
scheduled dates, for the evening before the next workout at the evening time; they say how many
sets are left, open the Workout tab when tapped, and are cancelled when the workout is finished
on the phone or reminders are turned off. None are scheduled with reminders off.

## Training maxes

### requirement-60

**Status:** accepted · **Authority:** [J2][jobs]; [Training max management][p-tm]

The lifter can see each lift's training max with its unit and the date it was last updated, edit
any of them in place, and save all edits at once. A lift with no training max can be given one.

### requirement-61

**Status:** accepted · **Authority:** [Training max management][p-tm]

A training max that is not a positive number is refused, and nothing is saved.

### requirement-62

**Status:** accepted · **Authority:** [Training max management][p-tm]

When a training max is stored in a unit other than the lifter's preferred one, the app also shows
it converted, and saves it in its stored unit.

### requirement-63

**Status:** accepted · **Authority:** [ADR-017][adr-017]; [Smart file import][p-smart-import]

The training maxes page shows each lift's training max history, and the training-max imports the
lifter can undo.

### requirement-64

**Status:** accepted · **Authority:** owner decision, [PR #1185][pr-1185] (2026-11-07)

A rep max calculator takes a weight and reps and shows an estimated one-rep max and the weight for
each rep count in a range a rule sets ([rule-15](rules.md#rule-15)). It saves nothing.

### requirement-65

**Status:** accepted · **Authority:** [J2][jobs]; [PRD success metric: training max updated correctly][metrics]; [Lift progression types][p-progression]

After a session, each lift's training max moves by the lift's progression and the week's type, as
the rules for that progression say.

### requirement-66

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]

The API lists lifts that have logged sets but no training max, each with an estimate when one can
be made. The lifter can stop being asked about a lift, and can ask again later.

### requirement-67

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]

The training maxes page lists lifts without a training max. Each can be set up, or hidden so the app
stops asking; hidden lifts are listed and can be asked about again.

### requirement-68

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]

Finishing a workout that included lifts with no training max offers to set them up. A failure to
look them up never stops the lifter leaving the workout.

### requirement-69

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]

An import's result lists the lifts it wrote sets for that still have no training max, except those
the lifter said not to ask about.

### requirement-70

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]

A suggested training max is never saved until the lifter confirms it.

### requirement-71

**Status:** proposed · **Authority:** [Missing training max setup][p-missing-tm]

Where progression meets a lift with no training max, the lifter sees a screen that offers to set
one up.

## Onboarding

### requirement-72

**Status:** accepted · **Authority:** [Onboarding program-first lift seeding][p-seeding]; [Available equipment][p-equipment]

A new lifter is taken through choosing how to enter maxes, their equipment (when offered),
choosing a program, entering lifts and confirming training maxes.

### requirement-73

**Status:** accepted · **Authority:** [Initial training max discovery][p-discovery]; [Onboarding any-lift max estimation][p-any-lift]

The lifter enters maxes by estimating from a recent set, testing a max, typing a one-rep max,
typing training maxes, or importing a file.

### requirement-74

**Status:** accepted · **Authority:** [Onboarding program-first lift seeding][p-seeding]; [Onboarding any-lift max estimation][p-any-lift]

The lifts step starts with the chosen program's lifts when it is empty, and keeps the lifter's
edits when they go back and choose again. The lifter can add any catalogue or custom lift and remove
any row. Importing a file replaces the seeded rows.

### requirement-75

**Status:** accepted · **Authority:** [Onboarding program-first lift seeding][p-seeding]

The lifter continues from the lifts step only with at least one row, each with a weight above zero
and, for methods that use a set, reps above zero.

### requirement-76

**Status:** accepted · **Authority:** [Onboarding any-lift max estimation][p-any-lift]

Confirming shows the training max for each lift, saves them for the chosen program and starts the
first macrocycle. If saving the maxes fails after the macrocycle starts, the lifter still reaches
it and can set maxes in Settings.

### requirement-77

**Status:** accepted · **Authority:** [Onboarding any-lift max estimation][p-any-lift]

Estimating from a set explains the formula and advises keeping the set's reps under the limit a
rule sets ([rule-18](rules.md#rule-18)).

## Strength goals

### requirement-78

**Status:** accepted · **Authority:** [Strength goal tracking][p-goals]

The lifter can set, change and remove a goal per lift: an absolute weight, or a multiple of body
weight.

### requirement-79

**Status:** accepted · **Authority:** [Strength goal tracking][p-goals]

A body-weight goal uses the lifter's latest weigh-in. The goals page can record a weigh-in for
today.

### requirement-80

**Status:** accepted · **Authority:** [Strength goal tracking][p-goals]; [J3][jobs]

Each goal shows progress as the training max as a percentage of the goal.

## Lifts

### requirement-81

**Status:** accepted · **Authority:** [Lift library exercise tagging][p-tagging]; [Lift movement profiles][p-profiles]; [Strength quality focus][p-qualities]

The app has a built-in catalogue of lifts. Each has a name, a role (compound or accessory), default
primary and secondary muscles, a movement profile and the strength qualities it trains.

### requirement-82

**Status:** accepted · **Authority:** [Stable lift ids migration][p-stable-ids]

A catalogue lift's id never changes once released.

### requirement-83

**Status:** accepted · **Authority:** [Lift library exercise tagging][p-tagging]

Built-in programs name catalogue lifts, and a lift id the app doesn't know is refused.

### requirement-84

**Status:** accepted · **Authority:** [Stable lift ids migration][p-stable-ids]

A lift written another way (an abbreviation, an alias, another spelling) resolves to the right
lift wherever the lifter types or imports one. API responses give both a lift's id and its display
name.

### requirement-85

**Status:** superseded by [requirement-232](#requirement-232) · **Authority:** [ADR-049][adr-049]; [Lift modifications][p-modifications]

The lifter can add their own alternative names for a lift. An alternative name that already
resolves to a lift is refused.

### requirement-232

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decision 4)

When an import names a lift in the lifter's own spelling, the lifter can choose to remember that
spelling as an alternative name for the lift they matched it to; later imports then resolve it.
A spelling that already resolves to a lift is not saved, and never fails the import
([rule-106](rules.md#rule-106)).

### requirement-233

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decision 5)

The lifter can list their alternative names and remove one. Removing one changes no stored set or
row.

### requirement-86

**Status:** accepted · **Authority:** [Custom lifts][p-custom-lifts]; [Lift movement profiles][p-profiles]

The lifter can create, list, rename and delete their own lifts, each with a movement profile they
can edit.

### requirement-87

**Status:** accepted · **Authority:** [Stable lift ids migration][p-stable-ids]

Renaming a custom lift keeps its history, training max and settings. Deleting one that has history
archives it: it still shows in history but leaves the lift pickers.

### requirement-88

**Status:** accepted · **Authority:** [ADR-036][adr-036] (Amendment 5)

A new custom lift, or a rename, that uses a catalogue lift's name, id or alias is refused.

### requirement-89

**Status:** accepted · **Authority:** [Weekly sets per muscle group][p-weekly-sets]; [ADR-036][adr-036]

The lifter can override a lift's primary and secondary muscles. The lift editor shows the muscles
in effect, where they come from, and a reset.

### requirement-90

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [ADR-043][adr-043]

The lifter sets each lift's progression in Settings: linear, double, gated on a set of as many reps
as possible, a percentage wave, or manual. A default progression and rep range apply to lifts with
none of their own.

### requirement-91

**Status:** accepted · **Authority:** [Lift progression types][p-progression]

The API refuses an unknown progression type, or a rep range whose low end is above its high end.

### requirement-92

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]; [ADR-041][adr-041]

The lifter can define named modifications of a lift (such as wide grip), each with a description
and a choice: it moves no training max, the lift's training max, or a training max of its own.
Deleting a modification that is in use archives it.

### requirement-93

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]

A logged set records which modifications were on. The app refuses a modification that isn't the
lifter's or isn't for that set's lift, and two modifications with their own training max on one
set.

### requirement-94

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]

The logger shows a toggle for each active modification of a lift, and an Add button. A toggle
changes only sets not yet logged; turning on a modification with its own training max turns off
another and re-plans the warm-ups and unlogged sets.

### requirement-95

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]

A logged set shows its modifications by name in the logger and in lift history.

### requirement-96

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]

A program row can say which modifications start on.

### requirement-97

**Status:** accepted · **Authority:** [Modification load amounts][p-load-amounts]

A modification can take an amount (such as a vest's weight), with an optional default. A set
records an amount per modification; an amount for a modification that is off or takes none, or a
negative amount, is refused.

### requirement-98

**Status:** accepted · **Authority:** [Modification load amounts][p-load-amounts]

A recorded amount shows beside the modification's name and changes no training max, plan,
estimate, record or volume.

### requirement-99

**Status:** accepted · **Authority:** [Lift how-to video links][p-video-links]

A link beside a lift's name, in the logger, the add-workout form and the lift's page, opens a how-to
video in a new tab: the lifter's own link, else a curated video, else a video search for the lift.

### requirement-100

**Status:** accepted · **Authority:** [Lift how-to video links][p-video-links]

The lifter can set their own link for any lift, and can clear it. A link that isn't an `https`
address with a host, is too long, or holds a character a browser can't use is refused
([rule-113](rules.md#rule-113), [rule-114](rules.md#rule-114)).

### requirement-101

**Status:** accepted · **Authority:** [Lift how-to video links][p-video-links]

The app sends no request to a video site until the lifter follows the link.

### requirement-102

**Status:** accepted · **Authority:** [Available equipment][p-equipment]

The lifter can tick the equipment they own from a fixed checklist in Settings, or say they have
everything. A lifter who has saved no list is treated as owning everything.

### requirement-103

**Status:** accepted · **Authority:** [Available equipment][p-equipment]; [ADR-059][adr-059]

A program lift the lifter can't do with their equipment is marked with what it needs, and lifts
they can do are offered as swaps. Accepting a swap saves it as a standing swap, which leaves alone
any workout that has logged sets or lift changes.

### requirement-104

**Status:** accepted · **Authority:** [Available equipment][p-equipment]

Lift pickers for focus pools and for adding a workout list the lifts the lifter can do first, and
label the others with what they need.

### requirement-105

**Status:** proposed · **Authority:** [Available equipment][p-equipment] (part 5)

The macrocycle planning agent is told the lifter's equipment and plans only lifts they can do.
Shipping the agent on a screen needs [requirement-215](#requirement-215) superseded or narrowed
first.

### requirement-106

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]

The lifter can create, edit and delete a complex: a name and an ordered list of lifts with reps.
Built-in complexes are listed read-only for every lifter, and their names are refused for the
lifter's own.

### requirement-107

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]

A program row can plan a complex. The workout names the lift that limits its weight, or shows the
complex unplanned with an offer to set the missing training max.

### requirement-108

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]

A complex is logged as one card, one tap per round, saving one set per lift per round, each marked
with the complex and round.

### requirement-109

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]

A set done in a complex never moves or estimates a lift's training max.

### requirement-110

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes] (addenda)

A complex can carry interval timing (work, rest and a round cap), which the timer counts.

### requirement-111

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes] (addenda)

A complex can have a training max of its own, which replaces the limiting lift's, and moves only
when the lifter edits it or agrees at Finish workout.

### requirement-112

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes] (addendum)

A complex can be done in a workout outside any program.

## Weekly sets per muscle group

### requirement-113

**Status:** accepted · **Authority:** [Weekly sets per muscle group][p-weekly-sets]

The app shows a program's weekly sets per muscle group in the program details, the program editor,
the current program page and the dashboard's open week.

### requirement-114

**Status:** accepted · **Authority:** [Weekly sets per muscle group][p-weekly-sets]

The dashboard's open week shows planned and done sets. Skipping a workout lowers planned, a lift
change in a workout updates both, and logging raises done.

### requirement-115

**Status:** accepted · **Authority:** [Weekly sets per muscle group][p-weekly-sets]

The lifter can switch the table to movement patterns.

### requirement-116

**Status:** accepted · **Authority:** [Weekly sets per muscle group][p-weekly-sets]

The table shows one column when every week is the same, and lists lifts with no muscles as not
counted.

## Focus work

### requirement-117

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [Physique explorer][p-physique]; [Strength quality focus][p-qualities]

A focus block targets one muscle area or one strength quality.

### requirement-118

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; owner decision, [#2672][i-2672] (2026-12-21)

The lifter sets a focus block's period (a month, a quarter or the macrocycle's length) and how it
lines up with the calendar.

### requirement-222

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The lifter sets a focus block's priority, how its lifts are chosen, and what it does when a planned
lift already trains its area.

### requirement-223

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The lifter sets a focus block's progression and its timer.

### requirement-224

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; owner decision, [#2234][i-2234] (2026-12-13)

The lifter sets what a deload week does to a focus block and what happens when the block ends.

### requirement-225

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A focus block's status (queued, active or ended) comes from its dates.

### requirement-119

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; owner decision, [#2702][i-2702] (2026-12-21); [Strength quality focus][p-qualities]

The lifter can add any lift to a block's pool. A new quality block starts with lifts that train
that quality, and a same-area block that follows another starts with a copy of its pool.

### requirement-120

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; owner decision, [#2540][i-2540] (2026-12-19)

Each pool lift has a rule for when it is included, and can follow a catalogue program's progression
style instead of the block's.

### requirement-121

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The lifter can change which pool lifts run on a given day from the workout's detail page.

### requirement-122

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

When a planned lift already trains a block's area, the workout names that lift and applies the
block's choice: swap, reduce, skip, or do it anyway.

### requirement-123

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

Under double progression a focus lift shows last session's reps. Under progression by rate of
perceived exertion it shows the target as reps in reserve.

### requirement-124

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The lifter sets extra sets and focus minutes per day. When a day's focus work comes to more than
those, an advice card offers to trim it or keep everything; a trim applies to that day only, can be
undone, and is remembered.

### requirement-125

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

On the focus page the lifter adds, orders, cancels and renews blocks and sees what is next. A block
set to prompt for renewal asks when it is near its end.

### requirement-126

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The workout's detail page shows a summary of the day's focus work.

### requirement-226

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The lifter can place focus work before, after or among the program lifts, and reorder it by drag or
by keyboard.

### requirement-227

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

Focus rows that were skipped or trimmed still show on the workout, each with its reason.

### requirement-228

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

If the focus plan can't load, the workout's planned lifts still show, with a notice.

### requirement-127

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

The calendar shows the program and focus blocks over time, with a marker for today. An ended block's
card shows its sessions, sets, volume and personal records.

### requirement-128

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A block set to roll over gets its successor, starting the day after it ends, without duplicates.

### requirement-129

**Status:** accepted · **Authority:** [Strength quality focus][p-qualities]

A training phase that calls for strength or power suggests a matching focus block a number of
days before the phase starts. The lifter can change that number in Settings; otherwise a default
applies. The lifter can dismiss it, and a block is
never created without the lifter confirming it.

## Diet and training phases

### requirement-130

**Status:** accepted · **Authority:** owner decision, [PR #1909][pr-1909] and [PR #1929][pr-1929] (2026-12-09)

The lifter records diet phases and training phases, each with a start date and an optional end
date. Two phases of one kind never overlap, and starting a new one ends an open one the day before.

### requirement-131

**Status:** accepted · **Authority:** owner decision, [PR #1934][pr-1934] (2026-12-09)

The phases in force on a date show on the workout's detail page, in lift history and on the
calendar.

## Supplements

### requirement-132

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The lifter sets day types (such as lift day and rest day), each with an optional session time.

### requirement-133

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The supplements page shows today's stack by when to take it, around the workout and through the
day, with a protein total and a list of pending items the lifter can start with one tap.

### requirement-134

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

An item has one or more doses, each with a time slot, amount, servings and the day types it applies
to.

### requirement-135

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The lifter can combine items into a mix, choosing where the mix goes, and split a mix back. A mix
names its parts.

### requirement-136

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The page shows advisories, never errors, for these five cases: a stimulant late in the day, a
daily caffeine total over its limit, a daily potassium total over its limit, an adaptogen at night,
and a dose with no amount. The limits and the cutoff time are business rules
([rule-310](rules.md#rule-310) to [rule-313](rules.md#rule-313)).

### requirement-137

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

An item's detail shows how to take it, where to buy it, its facts and its overlaps with other
items.

### requirement-229

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

An item's detail shows why athletes take it, how strong the evidence is, its cautions and its
sources.

### requirement-138

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The lifter edits an item in a form whose autofill writes only fields the lifter hasn't typed in.
The lifter can select several items to move, combine, mark active or pending, or remove, and can
replace an item with a suggested overlap. Removed items can be restored.

### requirement-139

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The app keeps a log of stack changes and answers what the lifter was taking on any date, linked
from lift history.

### requirement-140

**Status:** accepted · **Authority:** [Supplements module][p-supplements]; owner decision, [#1381][i-1381] (2026-11-18)

Typing an item's name offers matches from a shared catalogue and from product labels in the
National Institutes of Health's Dietary Supplement Label Database.

### requirement-141

**Status:** accepted · **Authority:** [Supplements module][p-supplements]; owner decision, [#1381][i-1381] (2026-11-18)

The lifter can ask a language model to suggest an item's details from its name. The result is saved
unverified, and counts toward no total or advisory until the lifter confirms it.

### requirement-142

**Status:** accepted · **Authority:** [Supplements module][p-supplements]; [ADR-040][adr-040]

The lifter can import a stack from a Google Sheets link or a file.

### requirement-143

**Status:** accepted · **Authority:** [Supplements module][p-supplements]; [ADR-047][adr-047]

Once the lifter links a Google Sheet, the stack is copied to it one way. A failure to copy never
blocks a change to the stack.

### requirement-144

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

The lifter can export the stack as text, and sees a preview before copying it.

## Body weight and measurements

### requirement-145

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

Weigh-ins belong to the lifter, one per date, whatever program is running. An API client can list
weigh-ins for a date range, record or replace a date's weigh-in, delete one, and read the latest by
date.

### requirement-146

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]; [Body measurement tracking][p-measurements]

History has a weight chart and a list of weigh-ins, newest first, in the lifter's unit, where the
lifter adds, edits and deletes weigh-ins. The calendar shows body weight over time.

### requirement-263

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

After saving a weigh-in on History, the status line names the weight and date saved and the weight
it replaced, so saving the same date again with another weight says something new.

### requirement-270

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]; [#2953][i-2953] (2026-12-24)

Editing a weigh-in on History selects its weight, so typing replaces it, and a saved edit is marked
Saved on its own row as well as in the status line.

### requirement-147

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

The lifter can have the app find weigh-ins written in the notes of body-weight lift sets. It lists
what it found, leaves conflicting and already-recorded dates unticked, and saves only what the
lifter ticks.

### requirement-252

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]; [#2861][i-2861]

When the weigh-ins couldn't be read, History says so rather than showing an empty or partial list
as the lifter's whole history. A weigh-in saved meanwhile reads the list again, and until a read
works the list says it shows only the weigh-ins saved since.

### requirement-148

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]; [Physique explorer][p-physique]

The lifter can record body weight, height, arm span, body fat, circumferences and lengths of the
body and limbs, and skinfolds, from a fixed list of kinds.

### requirement-149

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

The form to record measurements is dated, every field is optional, and every field says how to
take the measurement.

### requirement-150

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

A limb can be recorded as one value or as left and right values. On one date a limb has one form or
the other, never both.

### requirement-151

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

Chest, natural waist, pant waist and hips can be entered around or flat. A flat entry is saved as
the circumference, and the form shows what will be saved.

### requirement-152

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

A table shows each measurement's latest value with its date, and can show the four flat kinds as
flat widths. A chart draws a chosen measurement, with one line per side.

### requirement-153

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

An API client can list measurements by date range and kind.

### requirement-230

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

An API client can record several measurement values for a date without touching that date's other
values, and can delete one value.

### requirement-231

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

A measurement value out of bounds, in a unit that doesn't fit its kind, or breaking the
one-form-per-limb rule is refused.

### requirement-154

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

A weigh-in recorded as a measurement is the same weigh-in the body weight endpoints show.

### requirement-155

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

With every skinfold site its formula needs recorded on one date, the app works out body fat from
them ([rule-286](rules.md#rule-286)).

### requirement-156

**Status:** proposed · **Authority:** [Weight projection][p-projection]

History shows a weight projection for a horizon the lifter picks, up to a maximum
([rule-303](rules.md#rule-303)): the projected weight with its range and weekly rate, a chart, and
the split between fat and lean mass. With too little history it shows how much more is needed.

### requirement-157

**Status:** proposed · **Authority:** [Weight projection][p-projection]

Once activity-tracker data exists, the lifter can ask what the projection would be at a daily
calorie intake they enter.

### requirement-158

**Status:** proposed · **Authority:** [Weight projection][p-projection]

The app stores daily energy burned, activity sessions and a dated calorie target, and the mobile app
syncs them from Android Health Connect.

### requirement-159

**Status:** proposed · **Authority:** [Weight projection][p-projection]

The data download ([requirement-187](#requirement-187)) also includes daily energy, activity
sessions and calorie targets.

## Physique

### requirement-160

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

The physique page flags areas that look out of balance by four checks: left against right,
proportion to frame, ratio between areas, and change over time. Each finding gives the numbers, the
reference it was checked against, and that reference's source.

### requirement-161

**Status:** accepted · **Authority:** [Physique explorer][p-physique]; owner decision, [#2350][i-2350] (2026-12-14)

The lifter can change every check's thresholds and windows, or turn a check off. The frame check is
off by default for every area.

### requirement-162

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

The app asks the lifter's age once, when a method needs it, and keeps it with the physique
settings.

### requirement-163

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

The page shows a front and back body map, shading each area by its largest finding, usable by
keyboard and labelled in text. Every area also appears in a list.

### requirement-164

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

When there are too few measurements for a check, no finding appears and the page lists the
measurements needed.

### requirement-165

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

A finding for a focus area offers to start a focus block, opening the focus page filled in, with
nothing saved until the lifter saves. A finding for an area that already has a current or queued
block links to that block instead.

### requirement-166

**Status:** superseded by [requirement-234](#requirement-234) · **Authority:** [Physique explorer][p-physique]

The page says its findings are proportion conventions, not a health assessment, and suggests
checking with a professional when left and right differ by more than the asymmetry threshold, a
business rule.

### requirement-234

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

The page says its findings are proportion conventions, not a health assessment, and suggests
checking with a professional when left and right differ by more than a fixed threshold, a business
rule ([rule-293](rules.md#rule-293)). That threshold is not the lifter's own left-right setting.

### requirement-167

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

The mobile app has a physique page.

### requirement-246

**Status:** superseded by [requirement-268](#requirement-268) · **Authority:** owner decision, [#2842][i-2842] (2026-12-23)

The physique page, on web and mobile, always links to the weigh-in form, beside its link to the
body measurement form, whether or not a weigh-in is missing.

### requirement-268

**Status:** accepted · **Authority:** owner decision, [#2842][i-2842] (2026-12-23); [#2882][i-2882] (2026-12-24)

The physique page always offers a weigh-in, whether or not one is missing. On the web it links to
the weigh-in form, beside its link to the body measurement form. On mobile it records today's
weigh-in in the app, with no second sign-in, in its first section, above the findings.

### requirement-284

**Status:** accepted · **Authority:** [#2998][i-2998] (2026-12-27)

The mobile app's Today tab records today's weigh-in from its Latest weigh-in card, in the lifter's
weight unit, and then shows the saved weigh-in as the latest. Until the app knows the lifter's unit,
the card offers no weigh-in field, and says so with a Retry when that read fails.

### requirement-287

**Status:** accepted · **Authority:** [#3001][i-3001] (2026-12-27)

The mobile app's weigh-in form records a weigh-in for today or for an earlier day, which the lifter
reaches by stepping back a day at a time, with no second sign-in. It never records a day after
today. For the day shown it says what is already recorded, which a save replaces, or, for an
earlier day, that nothing is. A weight typed but not saved is cleared when the day changes, so it is
never saved to another day.

### requirement-294

**Status:** accepted · **Authority:** [#3195][i-3195] (2026-12-28)

The mobile app's Today tab opens with the dashboard's Up next card ([requirement-276](#requirement-276)),
whose Start Logging opens the Workout tab. The card names the workout the Workout tab opens: the one
under way, partly logged and not ended, when there is one, else the dashboard's next workout. Below
the weigh-in, the tab lists the current macrocycle's weeks as the web dashboard does, from the same
rules: its progress, its mesocycles, and each week's workouts with their day, date, status and
planned sets, the current or first missed week open. With no macrocycle under way it offers to
choose a program, and with every workout logged or skipped it says so.

### requirement-279

**Status:** accepted · **Authority:** [#2997][i-2997] (2026-12-27)

A web page the mobile app opens in the phone's browser for its signed-in user (the physique page's
measurement form, Physique settings, and a focus block's lifts) opens signed in as that
user, with no second sign-in. When the app can't get a sign-in for the browser, it opens the page
anyway, and the page asks the lifter to sign in.

### requirement-326

**Status:** accepted · **Authority:** [#3321][i-3321] (2026-12-30)

When the phone's browser is already signed in to an account other than the app's, a web page the
mobile app opens ([requirement-279](#requirement-279)) asks which account to use: continue as the
browser's account, named by its email address, or switch to the account signed in to the app. It
never switches the browser to another account without that choice. A browser signed in to the
app's own account goes straight to the page. If switching fails, the page asks the lifter to sign
in rather than staying in the other account.

### requirement-168

**Status:** accepted · **Authority:** [Physique explorer][p-physique]

Measurements, age and physique settings are never sent to a language model.

### requirement-245

**Status:** accepted · **Authority:** [Maintenance body-weight range][p-maintenance-range]; owner decision, [#2867][i-2867] (2026-12-23)

The lifter can set, change and clear one maintenance body-weight range, a bottom and a top in lb or
kg, on the physique settings. A bottom that isn't below the top, or an edge outside the weigh-in
bounds, is refused.

### requirement-254

**Status:** proposed · **Authority:** [Maintenance body-weight range][p-maintenance-range]; owner decision, [#2867][i-2867] (2026-12-23)

The body-weight chart shades the maintenance range, in the lifter's unit, when one is set.

### requirement-247

**Status:** proposed · **Authority:** [Maintenance body-weight range][p-maintenance-range]; owner decision, [#2867][i-2867] (2026-12-23)

When the trend weight is above or below the maintenance range, the physique page and the
body-weight chart say so and by how much. A single weigh-in past an edge, with the trend inside,
flags nothing, and nothing is flagged without a weigh-in in the last 14 days.

### requirement-248

**Status:** proposed · **Authority:** [Maintenance body-weight range][p-maintenance-range]; owner decision, [#2867][i-2867] (2026-12-23)

A trend above the range suggests starting a Cut, and below it a Bulk, unless that diet phase is
already active. The lifter can dismiss the suggestion; it returns only after the trend has come
back inside the range and left it again.

### requirement-249

**Status:** proposed · **Authority:** [Maintenance body-weight range][p-maintenance-range]; owner decision, [#2867][i-2867] (2026-12-23)

The weight projection says when the projected trend enters or leaves the maintenance range.

### requirement-250

**Status:** accepted · **Authority:** [Maintenance body-weight range][p-maintenance-range]; owner decision, [#2867][i-2867] (2026-12-23)

The data export carries the maintenance range.

## History

### requirement-169

**Status:** accepted · **Authority:** [J3][jobs]; [ADR-017][adr-017]; [Import macrocycle assignment][p-macro-import]

History shows logged sets by lift, a timeline of training max changes, the program's macrocycles
with the imports that can be undone, and measurements.

### requirement-267

**Status:** accepted · **Authority:** owner decision, [#2975][i-2975] (2026-12-24)

History shows a set of a lift with a body-weight component as its total load, body weight included,
with the added load as a note, and works out its percentage of training max and its record from the
total. Editing such a set from History takes the total.

## Import

### requirement-170

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]; [Download my data export][p-export]

The lifter brings a CSV file in from one import page, and the app works out what the file holds:
lift records, training maxes, strength goals, a program, complexes, custom lifts, groups, day groups
or equipment.

### requirement-171

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

The app shows what it decided a file is, how sure it is, why, and what else it could be. When it
isn't sure, the lifter picks the destination or skips the file; the app never routes it alone.

### requirement-172

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

The lifter can map a file's columns to the fields the app expects, and override the app's guesses.

### requirement-173

**Status:** accepted · **Authority:** [ADR-040][adr-040]

The lifter can import from a Google Sheets link instead of a file, choosing which tabs.

### requirement-174

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]; [Stable lift ids migration][p-stable-ids]

Before anything is saved, the lifter sees a preview of what the import would add, change and skip,
with before and after values for changes. A row that repeats an earlier row in the file shows as
skipped.

### requirement-175

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]; [Import macrocycle assignment][p-macro-import]; [Lift modifications][p-modifications]

The lifter can review lift rows before saving: leave rows out, point a lift name at the lift they
mean, or map it to a new modification of a lift, and the app remembers that spelling.

### requirement-176

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]; [Stable lift ids migration][p-stable-ids]

Importing the same file twice creates no duplicates, even when it spells a lift several ways.

### requirement-177

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

The app refuses a file over its size or row limit, and says so.

### requirement-178

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]

The lifter can run an import as a dry run, which reports what saving would do without saving.

### requirement-179

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

The lifter can see their imports and undo one, including training-max imports. An undo leaves alone
any row edited since the import.

### requirement-180

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]

The lifter chooses which program an import goes into.

### requirement-181

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]

Importing lift records, the lifter sees the sets grouped into macrocycles and can accept or change
the grouping before saving, including sending sets that belong to no program to workouts outside
any program.

### requirement-182

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]

The lifter can continue an imported run of a program as the current macrocycle.

### requirement-183

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]

While macrocycles are being renumbered or an import is running, the app refuses a conflicting
request with a conflict error rather than writing to the wrong macrocycle.

### requirement-184

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]; owner decision, [#1174][i-1174] (2026-11-06)

The lifter can ask a language model for suggestions on grouping an import. The app sends it only a
reduced summary with the lifter's own names masked, and the lifter can ignore what it suggests.

### requirement-185

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]

The lifter can have an import replace existing data (all of it, only imported data, or a date
range), and sees what would be removed before confirming.

### requirement-264

**Status:** accepted · **Authority:** [#1492][i-1492]

Importing lift records, the lifter can set the program of every macrocycle at Assign at once, and
the status of every macrocycle except a run continued as the current macrocycle, which stays in
progress. Collapsed macrocycles are included, and each one can still be changed afterwards.

## Export, backups and clearing data

### requirement-186

**Status:** accepted · **Authority:** [Download my data export][p-export]; [J5][jobs]

The lifter can download all their data from Settings as one zip: a CSV per kind of data and one
JSON file with everything, its schema version and the time of export. Another program's data goes
in its own folder.

### requirement-187

**Status:** accepted · **Authority:** [Download my data export][p-export]; [Modification load amounts][p-load-amounts]; [Lift how-to video links][p-video-links]; [Available equipment][p-equipment]; [Body weight history][p-body-weight]; [Body measurement tracking][p-measurements]

The download includes the lifter's modification amounts, own video links, equipment, weigh-ins and
other measurements. Once it ships, [requirement-159](#requirement-159) adds tracker data.

### requirement-188

**Status:** accepted · **Authority:** [Download my data export][p-export]

Each exported CSV can be imported again and is recognised as the right kind. An account with no data
still gets a valid zip. Only the signed-in user's own data is exported.

### requirement-189

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 22)

The lifter can download lift records alone, in parts that each fit one import.

### requirement-190

**Status:** accepted · **Authority:** owner decision, [#1188][i-1188] (2026-11-07)

A second download while one is still being prepared is refused with a message to wait.

### requirement-191

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]; [ADR-044][adr-044]

Before an import overwrites data or the lifter clears data, the app saves a backup of what it
removes, and the lifter can restore, download or delete it until it expires. If the backup fails,
nothing is removed. Expired backups are deleted automatically.

### requirement-192

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import]; [ADR-044][adr-044]

The lifter can clear their training data, after seeing counts of what will go.

### requirement-244

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

The data export's full bundle includes the lifter's proposed additions. No CSV holds them, since no
import reads them.

## Settings

### requirement-193

**Status:** accepted · **Authority:** [Training max management][p-tm]; [Body measurement tracking][p-measurements]

The lifter chooses pounds or kilograms. Lengths follow the weight unit unless the lifter picks a
length unit, and changing either changes only what is shown.

### requirement-194

**Status:** accepted · **Authority:** [ADR-057][adr-057]

The lifter chooses a theme and a light or dark mode.

### requirement-195

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]; [J2][jobs]

A workout weight worked out from a training max is one the lifter can load. A weight the lifter
types is kept as typed. The rounding rules are [rule-1](rules.md#rule-1) to
[rule-8](rules.md#rule-8).

### requirement-196

**Status:** accepted · **Authority:** [ADR-038][adr-038]

A glossary page defines the training vocabulary, and help links in the app open the matching entry.

## Mobile and sync

### requirement-197

**Status:** accepted · **Authority:** [J5][jobs]

The lifter's data is kept on the server under their account, so the same logs show on any device
they sign in from. The web app's pages are usable in a phone's browser; the measure is
[quality-20](quality.md#quality-20).

### requirement-198

**Status:** accepted · **Authority:** [ADR-050][adr-050]

The mobile app signs in with the same accounts as the web app, keeps the session in the device's
secure storage, and sends it with every API call.

### requirement-199

**Status:** accepted · **Authority:** [ADR-050][adr-050]

The mobile app follows the device's light or dark setting and takes its colours from the same
design tokens as the web app.

### requirement-200

**Status:** accepted · **Authority:** [ADR-051][adr-051]; [J5][jobs]

Sending the same logged set again, with the same lift, date, set and values, returns the stored set
instead of creating a second one. The same set with different values is refused as a conflict.

### requirement-217

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decision 1); [#1696][i-1696]

A client can create a logged set with an identifier it made itself, so a set logged offline keeps
its identity when it is sent.

### requirement-201

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decisions 2 and 4)

A client can ask for every logged set changed or deleted since a point it last read, in pages. A
point too old to answer gets a response telling the client to start over.

### requirement-202

**Status:** proposed · **Authority:** [J5][jobs]; [PRD success metric: mobile availability][metrics]; [ADR-051][adr-051]

The mobile app lets the lifter log a workout while offline and sends it when the connection
returns, with no manual export.

### requirement-203

**Status:** accepted · **Authority:** [ADR-050][adr-050]

The mobile app's screens take their data from the same view-model functions as the web app.

### requirement-281

**Status:** accepted · **Authority:** owner decision, [#3128][i-3128] (2026-12-27); [ADR-050][adr-050] (#3128 amendment)

Signed in, the mobile app shows five bottom tabs, in this order: Today, Workout, History, Physique
and More. More lists the app's other places (Programs, Calendar, Supplements, Import, Settings and
Glossary), each opening over the tabs with a header that goes back, and Sign out. Each screen has
the web page's path. A place the app doesn't have yet says so, names the work that will build it,
and opens the same page on the web.

### requirement-283

**Status:** accepted · **Authority:** owner decisions, [#3117][i-3117] (2026-12-26 and 2026-12-27); [ADR-050][adr-050] (#3117 amendment)

On an Android phone with a production build of the mobile app installed, a
`https://liftinglogbook.com/physique` link opens the app's Physique page instead of the browser; a
lifter who is signed out signs in first and then lands on that page. No
other `liftinglogbook.com` path opens the app, so the app's own links to web pages still open the
browser, and a staging build claims no link.

### requirement-285

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27): full feature parity with the web app; [#3151][i-3151]

The mobile app's Programs screen, opened from More, lists the built-in programs as the web's
Browse Programs does: filtered by experience level and goal, "coming soon" programs hidden until
the lifter shows them, grouped by level when every level is shown, and an empty list saying why.
Each program shows its details, and the lifter can switch to an available one after confirming;
the screen then says the switch went through and, when the lifter has a workout schedule, the
schedule the workouts were spread by.

### requirement-357

**Status:** accepted · **Authority:** [#3476][i-3476] (2027-01-01)

A program switch's confirmation, on web and mobile, says that a workout started and not finished
in the current program stays unfinished there, to be finished after switching back. After a switch
on the phone, the Today tab ([requirement-294](#requirement-294)) reads the new program's
macrocycle, at once when it is shown and otherwise on coming back to it. Until that read succeeds
it shows no workout of the old program: a failed read says so and offers to read again.

### requirement-329

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full feature parity with the web app); [#3150][i-3150], [#3377][i-3377], [#3376][i-3376]

The mobile app has a Focus work screen, opened from Programs, that sets up focus blocks as the
web's Focus work page does: the running blocks by priority, which the lifter can raise and lower;
adding a block; each block's area, period, start, selection, overlap, deload, progression, timer and
what happens when it ends, saved as each changes; its lift pool, edited in the app as on the web:
adding and removing lifts, and each lift's include, sit-out rule and substitute, overlap swap, style
and prescription, a substitute or swap from outside the pool joining it as "Only in its place";
removing a block after a confirmation; the renewal prompt for a block about to end (renew it, queue
another area, or let it end); the block a coming training phase suggests, added or turned down for
good; Up next; the daily focus guide; and this week's focus work. A Physique finding's Start and
Open focus block buttons, and Settings → Phases' linked block, open this screen in the app, filled
in with the area or on that block. A change that didn't save says so, and the screen then shows what
was saved.

### requirement-286

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (mobile parity); [#3148][i-3148]

The mobile app's History tab shows, in the app, the web History page's Lift History, TM Timeline
and Macrocycles views, with the same values: each set's weight × reps, training max at the time,
% of that max, PR badge, context, tags, notes and phase tag, searchable and filterable by lift;
each lift's training maxes newest first; and the program's macrocycles newest first. With more
than one program, the lifter chooses which to show.

### requirement-288

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27); [#3108][i-3108], [#3109][i-3109], [#3121][i-3121]

The mobile Workout tab opens at the first set still to log, and names its lift on every set row. A
logged set can be edited or removed, removal after a confirmation. Once every set is logged the
lifter can finish the workout; with some sets logged and others not, they can end it after a
confirmation that says how many are left. Either marks the workout ended, as the web's Finish and
End workout do, and the tab then shows the next workout.

### requirement-359

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3543][i-3543]

Finish workout and End workout on the mobile Workout tab ask the web's Finish questions before the
next workout shows, in the web's order. First, for each lift whose working sets changed today and
each complex with its own max whose rounds did, whether its training max follows what was lifted:
its max now and the proposed one, with No, keep and Yes, set. Either answer holds the sets so the
end of the macrocycle doesn't read them again, and Yes writes the max. Nothing is asked in a test
or deload week, for a row that holds the max, or for a lift's second occurrence. Then, for each
lift the workout logged that plans from a training max and has none, a weight to set one up, with
Don't ask again; a read that fails or takes over 5 seconds asks nothing. Not now leaves the rest
unanswered. The end mark is sent when Finish starts, as on the web.

### requirement-289

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity)

The mobile app's Settings, opened from More, lists every settings section the web app has, in the
web's order and with the same one-line descriptions, from one list both apps share. A section the
app has opens its screen; a section it doesn't have yet says it is on the web before the tap and
opens that section's web page signed in.

### requirement-290

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity)

The mobile app's Settings → Complexes & Groups works as the web's does: the lifter can create,
edit and delete their own complexes and saved supersets and circuits, see built-in complexes
read-only and copy one to edit, and choose lifts from the catalog and their own lifts. The rules
for what can be saved are the web's, from code both apps share.

### requirement-304

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3107][i-3107]

On the mobile Workout tab a lift's modifications can be turned on and off for its next sets, as
on the web: a row's start-on modifications and the lift's last logged set's start on, one that
takes an amount opens at its last or default amount, one with its own max re-plans the lift from
that max and says so, and a new one can be added by name. Any set can take drops or rest-pauses,
and a row's planned last-set stages open on its last set. A set logs with its modifications,
amounts and stages, shows them once logged, and its Edit changes them.

### requirement-291

**Status:** accepted · **Authority:** [#3163][i-3163] (2026-12-27); [#3127][i-3127]

The mobile app has Settings → Training Maxes, at `/settings/training-maxes`, with what the web page
has, read and saved the same way: the lifts without a training max (set up, hide from prompts, ask
again), the active program's maxes saved in each max's stored unit, unrounded, the training-max
imports with an Undo asked before it runs, the max history with its filters and PR and goal-met
marks, and the rep-max calculator, which saves nothing.

### requirement-292

**Status:** accepted · **Authority:** [#3165][i-3165] (2026-12-27); [#3127][i-3127]

The mobile app has Settings → Strength Goals, at `/settings/strength-goals`, with what the web page
has, read and saved the same way: the latest body weight, with Record new weight saving today's
weight in the lifter's unit, unrounded; a card per lift with a training max, whose goal is a ratio of
body weight or a target weight, saved and removed under the lift spelling the goal is stored by, with
the same progress, hints and error messages as the web; and the goals no card reaches, each with
Remove.

### requirement-293

**Status:** accepted · **Authority:** [#3110][i-3110], under mobile parity [#3127][i-3127] (2026-12-27); [#3374][i-3374] (2026-12-30); [#3082][i-3082] (2026-12-31); [ADR-050][adr-050] decision 6

The mobile app's Workout tab runs the workout timer for the workout it shows, with the web timer's
phases, lengths, words and controls, and a dial in the web's phase colours. A work set logs from the
timer as from the tab, and a set logged either way moves the timer on to that set's rest. Start
begins at the first set still to log. A run is kept on the phone, so it carries on when the app
closes and opens again, and the screen stays on while it runs. The timer's settings open in its
sheet, with the web's duration and behaviour settings: the preset, set and rest durations, when a
rest ends, between lifts, setup, activation, lift change, per-lift overrides, deload and accessory
defaults, the alert, keeping the screen awake and skipping warm-up timers. A change saves on the
phone and to the account at once, and applies to the phase running now. Its alerts vibrate; on
Android they also sound ([requirement-361](#requirement-361)), and each phase is said aloud
([requirement-337](#requirement-337)). On Android a run also shows an ongoing notification
([requirement-350](#requirement-350)).

### requirement-350

**Status:** accepted · **Authority:** [#3082][i-3082] and [#3068][i-3068], under mobile parity [#3127][i-3127] (2026-12-31)

On Android, while the mobile app's workout timer runs, an ongoing notification shows the phase, when
it ends, a live countdown, and the lift and set, in the web notification's words. It carries Pause or
Resume and Skip, and +30s on a rest or lift change; a button acts on the run as of the tap, and
Pause or Resume acts only from the state it names. It stays until the run ends, the Notification
setting is turned off or the timer's screen closes, and comes back if swiped away. While it shows,
the run keeps moving on and vibrating with the app in the background and the screen off. Android's
notification permission is asked at the first Start or when the setting is turned on, never on
opening a screen; refused, the timer still keeps going and vibrating in the background, and the
setting says it is blocked, with a way to Android's settings.

### requirement-361

**Status:** accepted · **Authority:** [#3082][i-3082], under mobile parity [#3127][i-3127] (2027-01-01)

On Android, the mobile app's workout timer plays the web's sounds: the start chime on Start, each
phase's countdown ticks and end sound, and the workout's done sound, built from the same tones and
envelope as the web's. They play with the app in the background and the screen off while the
notification's service runs, at the timer's volume, and only when the Alert setting is Both or Beep.
The timer's settings have the web's Sounds settings: the volume with a preview, how sounds meet music
(mix, lower or pause it), and each phase's countdown, tick sound and end sound, and the done sound;
choosing a sound plays it. As on the web, a phase's end sound plays before the next phase is said
aloud ([requirement-337](#requirement-337)), and with Keep the beep off the voice takes its place.
Where the phone can't play sounds, the settings say so and link to the web.

### requirement-300

**Status:** accepted · **Authority:** [#3166][i-3166] (2026-12-29); [#3127][i-3127]

The mobile app has Settings → Phases, at `/settings/phases`, with what the web page has, read and
saved the same way and in the same words: the diet phases and the training phases, each newest
first with Add, Edit and Delete (asked first); a refused overlap naming the phase in the way; the
note when an add ends an open phase; the focus block a saved training phase suggests, created only
on Start; the note on focus blocks a change leaves planned; and the focus-block suggestion lead
time.

### requirement-301

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3233][i-3233]

The mobile app's Settings > Data downloads the whole logbook as one zip and a filtered set of sets
as CSV parts, with the web's file names, filters and failure messages, and hands each file to the
phone's share sheet so the lifter saves it or sends it. When the phone can't share, it says so.
What the screen doesn't have yet is one tap away on the web page, signed in.

### requirement-302

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3234][i-3234]

The mobile app's Settings > Data clears training data and lists its backups as the web page does,
in the web's words: Clear reads the counts first and shows what it would clear before asking, an
empty logbook says there's nothing to clear, and a refusal because the counts changed shows the
current ones to confirm again. Each backup says when it was made, what it holds and until when it
is kept, with Restore (not for an import's overwrite backup), Download sets (each part handed to
the share sheet under the web's `backup-` file name) and Delete, asked first.

### requirement-303

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3235][i-3235]

The mobile app's Settings > Data links a Google Sheet that mirrors the lifter's supplements, in the
web's words, and isn't shown when the API has no Google client. Link opens the web's
`/settings/data/google-sheet/start` signed in as the app's user, which sends the browser to Google;
when the lifter comes back to the app it reads the link again and says the sheet is linked. Open
your sheet, Sync now, Create a new sheet and Unlink run from the app, a 409 from them shows the
link's real state, and an Unlink Google didn't confirm names Google's permissions page.

### requirement-308

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3241][i-3241]

A built-in program's details in the mobile app's Programs screen show its weekly working sets as
the web's "Sets per week" does: per muscle group or per movement pattern, chosen by the lifter;
weeks with the same counts sharing a column labelled by its week list; the lifts no row counts
listed apart; counted with the lifter's own muscle settings and custom lifts; and a line saying so
when either fails to load, in which case the sets are counted without it.

### requirement-309

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3240][i-3240]

The mobile app's Workout tab offers a non-cycle workout, and History's link on a non-cycle set opens
that workout in the app, at the web's paths (`/non-cycle/new`, `/non-cycle/N`). The lifter picks a
date (today by default, no later than today), a lift from the lift picker, a weight and reps; the
first set saved starts the workout and fixes its date, and later sets go into it, each lift's sets
numbered from 1. A plain set can be edited or deleted, and the workout deleted, each delete after a
confirmation. Saving changes no training max. A set in a complex or group, or with drop or
rest-pause stages, shows without Edit and is changed on the web.

### requirement-310

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity)

The mobile app's Programs screen lists the lifter's own programs (My Programs), marks the active one,
and opens a program editor on the phone to start a new program, copy a built-in one, or edit one;
a program can be deleted after a confirm. The editor sets the name, description, macrocycle length,
workout days and each lift's sets, reps, increment, load and back-off percentages, AMRAP and holds-max
for each of the three weeks, and saves with the same checks and messages as the web editor ([#3251][i-3251]).
Fields it doesn't edit yet are kept unchanged through a save.

### requirement-312

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3265][i-3265]

On the mobile app's non-cycle workout screen, Finish workout waits for any set being saved, then
reads the active program's training maxes and asks, for each lift whose sets went past its max,
whether the max follows them: Yes holds the lift's sets and writes the proposed max, No holds the
sets only, and Not now leaves them unheld; each way out goes to History, as does a workout with
nothing to ask or no active program. An answer saves all or nothing: if a hold or the max write
fails, the holds it made are released unless the max reads back as written, and the question stays
to answer again. Add to your macrocycle offers the current macrocycle's workouts with nothing logged,
suggesting the one dated the workout's day (else the last before it, else the first), says when the
macrocycle starts after this workout, and moves the workout after a confirmation.

### requirement-313

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3267][i-3267]

In the mobile app's History, a logged set in a macrocycle that wasn't imported has Edit, which opens
its weight, reps and notes with the web's rules: a weight a complex round or group fixes is locked
and says why, a bodyweight set's total can't go below the logged body weight, reps are a whole
number of 1 or more, and only what changed is sent. Delete asks first. One save or delete runs at a
time, and an edit survives its row leaving the screen. A set in an imported macrocycle, or a
non-cycle set, has no Edit here. Each import that added a macrocycle, or added none, has Undo
import, asked first, which says what it did and reads the history again; when the imports can't be
read, History says Undo isn't available.

### requirement-314

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3284][i-3284]

In the mobile app's History, Measurements lists the lifter's weigh-ins newest first in their weight
unit, under a chart of body weight over time once there are two or more. The chart follows the
web's: the weight axis spans at least 10 lbs or 5 kg, its labels carry the unit and the first and
last dates, every weigh-in at one weight is labelled once, and a line under it reads one weigh-in,
the newest until a tap or Earlier and Later picks another. Each weigh-in has Edit, which saves a
weight above 0 in the lifter's unit and saves nothing when it is unchanged, and Delete, which asks
first. A refused save shows the API's reason. When the weigh-ins can't be read, Measurements says so
and offers Retry.

### requirement-317

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3353][i-3353]

In the mobile app's History, Measurements shows, under the weigh-ins, a chart of one body
measurement at a time over time, as the web's does: a choice of the measurements the lifter has
recorded, and body fat once the API calculates it; for body fat a choice of method, starting on the
newest reading's, a calculated method's readings read from the API; one line per side, each with its
own pattern and a legend naming it. The value axis spans at least a least span for the unit shown,
its labels carry the unit and the first and last dates, every reading at one value is labelled
once, and a line under the chart reads one date's value on each side, the newest until a tap or
Earlier and Later picks another. The values follow by date, newest first, so readings on one date,
which draw no chart, still show. Recording is on Physique, which an empty Measurements names. When
the measurements can't be read, it says so and offers Retry.

### requirement-339

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3367][i-3367]

In the mobile app's History, Measurements with weigh-ins listed offers, at the top, a Jump to body
measurements button that scrolls past the weigh-ins to the body measurements. The body measurements
say where to record new ones, Physique, whether or not any are recorded, and offer a button that
opens it with its measurements form open and in view. Physique's message for a save of measurements
is cleared once the lifter leaves its tab. Each recorded value in the body measurements' values by date has its own Delete, named by
its side on a date with sides, which asks to confirm first and then deletes that one value, as the
web's does; a calculated body-fat method's readings have none. A failed delete says so and keeps the
value.

### requirement-295

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27); [#3201][i-3201]

The mobile app's Glossary, opened from More, shows in the app every section and term of the web's
glossary page, with each term's other names, meaning, kinds and meanings elsewhere. A link that
names a term opens the Glossary at that term, marked, with a screen reader's focus on it.

### requirement-296

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3305][i-3305]

The mobile app has More → Supplements, at `/supplements`, showing what the web page shows for the
chosen day type, in its words and order: the counts line, the day-type switcher, Supplemental
protein, Workout by slot, Every day by time of day, Not scheduled, Pending (collapsed, with its
count) and "Not medical advice." Tapping an item opens its details at `/supplements/<id>` for that
day type, with the web panel's content; a store link opens only when it has a web host,
and any other link is shown as text. What the screens don't change yet is one tap away on the web
page, signed in.

### requirement-297

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3306][i-3306]

On the phone, Supplements adds, edits, replaces and removes items as the web page does. Each card's
Add button (to this day, daily, pending) opens a form screen with the web form's fields, its preset
and its checks and messages. Typing a name fills, in place, the fields the lifter hasn't typed in:
first from the shared catalog, then on an add from a product label, then from an AI suggestion the
lifter asks for, which saves unverified. An add offers to replace the active items it overlaps,
moving them to Pending or removing them. An item's details open Edit and Replace with… in that
form, and Confirm (an unverified item), Keep (the suggested store search) and Split into N items (a
mix) save there, each with the web's failure message. Remove asks for a second tap. Every write
sends the lifter's date; a save goes back to the list, which reads the stack again and says what
the save did; and a failed write or lookup logs a `[supplements] <operation> failed` line.

### requirement-298

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3307][i-3307]

On the phone, Supplements has Edit days, Import and Export, as the web page does. Edit days adds,
renames and removes day types and sets each one's session time and the caffeine cutoff, with the
web dialog's checks and messages; a time is typed as 24-hour `HH:MM`, and one that isn't is named
before anything is sent. Export picks the web's columns, remembered on the phone, shows the web's
preview, and hands the web's CSV file (same name and contents) to the share sheet, or shares the
list for a spreadsheet or as text; a phone that can't share files says so. Import reads a Google
Sheet, a CSV file chosen on the phone or a pasted copy, shows the web's review rows, choices,
conflicts and messages, and saves with the web's request. Each write sends the lifter's date and
goes back to the list, which says what it did. An import that gets no answer says it may have saved
and to check before importing again, and the list reads the stack again.

### requirement-299

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3306][i-3306]

On the phone, Supplements has Edit stack and History, as the web page does. Edit stack makes each
row a tick box, opens Pending, offers Select all on each card and Start on a pending row, and keeps
a bar of what's ticked above the list with Move to…, Combine into mix…, Mark active, Mark pending,
Remove (asked for a second tap) and Clear. Move and Combine ask what the web's dialogs ask, with
their checks and messages; a failed write keeps the selection and says so. History shows the stack
at the end of a chosen day and every change newest first, a page at a time, with Restore on a
removal that can still be undone; `/supplements?history=YYYY-MM-DD` opens it at that day. Every
write sends the lifter's date, the list reads the stack again and says what the write did, and a
failure logs a `[supplements] <operation> failed` line.

### requirement-315

**Status:** superseded by [requirement-325](#requirement-325) · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3281][i-3281]; [#3276][i-3276]

The mobile app's More → Import picks a CSV on the phone and the program to import it into, then
runs the web wizard's steps with the same requests and messages: what the file holds, its columns,
Review (leave a row out, pick or create a row's lift, map unknown lift names, edit a training max),
Preview, and Done, which shows what was written and has Undo, asked first. The first step says an
import's lift history can be undone later from History → Macrocycles and its training maxes from
Settings → Training Maxes, and links to both. A file that needs macrocycles
assigned, and a Google Sheet, are finished on the web page for now.

### requirement-325

**Status:** superseded by [requirement-338](#requirement-338) · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3290][i-3290]

The mobile app's More → Import picks a CSV on the phone and the program to import it into, then
runs the web wizard's steps with the same requests and messages: what the file holds, its columns,
Review (leave a row out, pick or create a row's lift, map unknown lift names, edit a training max),
Assign for a lift-history file that needs grouping into macrocycles, Preview, and Done, which shows
what was written and has Undo, asked first. Assign loads the grouping the web's does and lets the
lifter change each macrocycle's program, status, lifts and boundaries, file lone workouts, continue
the last run, replace stored history once its counts are confirmed, and answer the AI suggestions
question, sending nothing before a yes; a refused grouping or changed counts show the web's notices.
The first step says an import's lift history can be undone later from History → Macrocycles and its
training maxes from Settings → Training Maxes, and links to both. A Google Sheet is finished on the
web page for now.

### requirement-338

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3291][i-3291]

The mobile app's More → Import picks a CSV on the phone, or reads a Google Sheet from its link, and
the program to import it into, then runs the web wizard's steps with the same requests and
messages: what the file holds, its columns, Review (leave a row out, pick or create a row's lift,
map unknown lift names, edit a training max), Assign for a lift-history file that needs grouping
into macrocycles, Preview, and Done, which shows what was written and has Undo, asked first. Assign
loads the grouping the web's does and lets the lifter change each macrocycle's program, status,
lifts and boundaries, file lone workouts, continue the last run, replace stored history once its
counts are confirmed, and answer the AI suggestions question, sending nothing before a yes; a
refused grouping or changed counts show the web's notices. A Google Sheet lists its importable tabs
with what each was detected as, checks the web's defaults, previews each checked tab, and imports
the checked tabs one at a time in the listed order; Done names the tab and offers the next, and
keeps an Undo, asked first, for each tab imported earlier. The first step says an import's lift
history can be undone later from History → Macrocycles and its training maxes from Settings →
Training Maxes, and links to both.

### requirement-318

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity)

The mobile app's Settings has Units, Weight Rounding and Appearance in the app, with the web's
rules: the weight and length units save together, the length unit following the weight unit until
the lifter picks one; the mid-thigh distance is entered in the length unit, within the web's range;
the rounding increment is one of the web's; and the color mode (Auto, Light or Dark) applies at
once and is kept on that phone only.

### requirement-319

**Status:** superseded by [requirement-362](#requirement-362) · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3107][i-3107]

On the mobile Workout tab a superset or circuit is one card, as on the web: a group the program's
rows or a program day plan, or lifts paired for the workout on the web by the group their logged
sets carry. The card names the group and where it comes from, says an interval or work/rest
group's timing, shows each lift's modifications and warm-ups, then the sets round by round, and a
set logged on it carries the group. A complex is a card of its own: its lifts and reps, its
planned rounds and the max they come from, one weight in lbs, rounds added with each lift's reps
to change, saved as one set per lift per round, and a logged round removed after a confirm. A
saved round lets the workout be ended early, as on the web. A group with a time cap, and a group
with any lift the phone sends to the web, are still logged on the web, and their cards say so.
Finishing on the phone doesn't offer the web's reset of a complex's own training max (#1594),
since training-max changes after a workout are on the web for now.

### requirement-362

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3107][i-3107], [#3543][i-3543]

On the mobile Workout tab a superset or circuit is one card, as on the web: a group the program's
rows or a program day plan, or lifts paired for the workout on the web by the group their logged
sets carry. The card names the group and where it comes from, says an interval or work/rest
group's timing, shows each lift's modifications and warm-ups, then the sets round by round, and a
set logged on it carries the group. A complex is a card of its own: its lifts and reps, its
planned rounds and the max they come from, one weight in lbs, rounds added with each lift's reps
to change, saved as one set per lift per round, and a logged round removed after a confirm. A
saved round lets the workout be ended early, as on the web. A group with a time cap, and a group
with any lift the phone sends to the web, are still logged on the web, and their cards say so.
Finishing on the phone offers the web's reset of a complex's own training max
([requirement-359](#requirement-359)).

### requirement-327

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity)

The mobile app's Settings has Schedule, Progression and Equipment in the app, with the web's
rules: the schedule is none, fixed days or up to eight rotating weeks, each with at least one day,
and saving can re-date the workouts left in the current macrocycle from the lifter's local day; the
default progression is checked as the web checks it, and clearing it leaves each lift's catalog
default; and the equipment is "I have everything" (no saved list) or the ticked items in the
checklist's order, after which the app says how many lifts in the current program the list can't
do.
### requirement-328

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity)

The mobile app's Settings has Physique and Lift Aliases in the app, with the web's rules: one Save
sends the Physique settings whole and the age and maintenance range only when they changed, a bad
value is refused with the web's message naming its field and nothing is sent, changing the range's
unit converts the typed edges and switching back restores them exactly, and Restore defaults sends
no settings; Lift Aliases lists each remembered import spelling with the lift it means and removes
one, keeping it when the remove fails.

### requirement-340

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3420][i-3420]

The mobile app has a workout detail screen for any workout of the current macrocycle, opened by
Details on the Today tab's Up next card and on each macrocycle grid card. It shows what the web's
workout detail page shows from the same reads and plan: the workout's day (saying when it was
rescheduled), week and program day, the diet and training phases that day, its status and a skipped
workout's reason; a summary of its lifts and its sets planned, or logged against planned; and each
planned lift with its training max, activation, warm-up and working sets, a logged working set
marked Logged. It offers Manage Lifts, and Start or Continue Logging for the Workout tab's workout
while it can still be logged. A lift's history opens on the web until the app has its own lift
page.

### requirement-364

**Status:** proposed · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3438][i-3438]

The mobile app's workout detail screen also lists the day's focus work, with an active focus block,
as the web's workout detail page lists it: the planned and focus sets and time against the daily
focus guide, then the planned lifts and each focus block's lifts in the day's placement (before,
after or mixed in), with each block's notes and each focus lift's sets, hint and notes; when the
focus work can't be read, it says so and lists the planned lifts. The day's focus choices are changed
on the web. The screen reschedules a workout to a typed day, moves a logged workout into a workout
with nothing logged after a confirmation that says where that workout belongs now, and asks Combine
or Leave for a lift the workout lists twice, saving the answer, each with the web's words.

### requirement-342

**Status:** superseded by [requirement-358](#requirement-358) · **Authority:** usability task test findings, [#3169][i-3169]

When the mobile Workout tab plans a lift at 0 because it has no training max (not a bodyweight
lift, every working set at 0), it says which lifts have none and that their weights show 0, with a
field to set each one's max there. Saving it reads the workout again, so its sets plan from the new
max.

### requirement-358

**Status:** accepted · **Authority:** owner decision, [#3544][i-3544] (2027-01-01)

When the mobile Workout tab plans a lift at 0 because it has no training max (not a bodyweight
lift, every working set at 0), it says which lifts have none and that their weights show 0, and asks
what the lifter lifts for the reps of the set the lift plans heaviest. It saves as the lift's
training max that weight divided by the share of the max that set is planned at (its load
percentage, or the whole max), to the hundredth, and says the max it saved. Saving reads the
workout again, so that set plans at the weight entered, to the row's increment.

### requirement-343

**Status:** accepted · **Authority:** usability task test findings, [#3169][i-3169]

The mobile Workout tab names the active program in a "Program:" line under its date, as History
names it. A custom program whose name can't be read is left unnamed rather than shown by its id.

### requirement-344

**Status:** accepted · **Authority:** usability task test findings, [#3169][i-3169]

When the workout the mobile Workout tab shows isn't today's, it says why in a line under its date:
an upcoming one that nothing is due today and the day it is planned for, a missed one the day it
was due, and one under way the day it was started.

### requirement-345

**Status:** accepted · **Authority:** usability task test findings, [#3169][i-3169]

A lift the day plans more than once (such as 5/3/1 Boring But Big's 5×10 after the main sets) is
named "<lift>, block 2" (3, …) on the mobile Workout tab from its second slot on: in its card title,
its set labels and its buttons.

## Operations

### requirement-204

**Status:** accepted · **Authority:** [Grafana Cloud observability stack][p-observability]; [ADR-018][adr-018]

The API emits a trace for each HTTP request, and the web server's traces carry their identity
through to the API.

### requirement-205

**Status:** accepted · **Authority:** [Grafana Cloud observability stack][p-observability]; [ADR-018][adr-018]

Every API log line is structured JSON carrying the active trace and span ids.

### requirement-206

**Status:** accepted · **Authority:** [Grafana Cloud observability stack][p-observability]; [ADR-018][adr-018]; [ADR-020][adr-020]

Telemetry leaves the service through an OpenTelemetry collector to Grafana Cloud, whose
configuration is kept in the repository. Every error trace, and every trace slower than the latency
threshold in the sampling policy ([ADR-020][adr-020]), is kept.

### requirement-207

**Status:** accepted · **Authority:** [ADR-033][adr-033]

Logs and telemetry never carry a credential or a user's raw id. The allowlist of loggable headers
and the keyed hash that stands in for a user are in [ADR-033][adr-033] and `CLAUDE.md`'s
Observability section.

### requirement-208

**Status:** accepted · **Authority:** [On-call readiness][p-on-call]; [ADR-045][adr-045] · **Checked by:** review

The API dashboard and alert rules are files in the repository. Alerts fire when the error rate,
overall or on one route, or the latency crosses the threshold set in its rule file, and when
traffic stops. Each alert links to its runbook.

### requirement-209

**Status:** accepted · **Authority:** [On-call readiness][p-on-call] · **Checked by:** review

Runbooks exist for a surge of API errors, an unreachable database, an outage of the sign-in
provider, and rolling back a bad deploy.

### requirement-210

**Status:** accepted · **Authority:** owner decision, [#798][i-798] (2026-07-11); [ADR-020][adr-020]

An error from a write in the browser reaches the telemetry backend through a route on the web app's
own origin.

## Scope limits

### requirement-211

**Status:** accepted · **Authority:** [PRD non-goal: nutrition tracking][non-goals] · **Checked by:** review

The app doesn't log food, meals, calories eaten or macronutrients. It may store an optional daily
calorie target for the weight projection
([requirement-158](#requirement-158)).

### requirement-212

**Status:** accepted · **Authority:** [PRD non-goal: social and community features][non-goals] · **Checked by:** review

The app has no social features: no sharing, following or leaderboards.

### requirement-213

**Status:** accepted · **Authority:** [PRD non-goal: wearable data][non-goals] · **Checked by:** review

The app doesn't store heart rate, sleep, heart rate variability or recovery data. It may store
daily energy burned, steps and activity sessions from an activity tracker
([requirement-158](#requirement-158)).

### requirement-214

**Status:** accepted · **Authority:** [PRD non-goal: video or form coaching][non-goals] · **Checked by:** review

The app doesn't upload, store or play video, or analyse form. It may link to a video elsewhere.

### requirement-215

**Status:** accepted · **Authority:** [PRD non-goal: automated programming generation][non-goals] · **Checked by:** review

No screen generates a program for the lifter: the lifter chooses or writes the program, and the app
applies its math. The macrocycle planning agent ([ADR-016][adr-016]) exists behind the API, but no
screen calls it; giving it one ([requirement-105](#requirement-105)) supersedes or narrows this
entry.

### requirement-216

**Status:** accepted · **Authority:** [PRD non-goal: deload and missed-session recovery][non-goals] · **Checked by:** review

The app doesn't add deload weeks or reset training maxes on its own after missed sessions. Deloads
come only from the program or the lifter's own choices.

## Navigation

### requirement-262

**Status:** accepted · **Authority:** owner decision, [#2927][i-2927] (2026-12-24)

At phone width, where the section links are hidden behind the menu, the closed header names the
section the lifter is in, without making the header taller, and the menu control's accessible name
includes it.

## Program compliance

### requirement-320

**Status:** accepted · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

Skipping a workout, on web and mobile, asks for a reason from a fixed list: Injury, Excessive
fatigue, Illness, Travel, Schedule conflict or Other, with the optional note kept. A skip saved
before the list has no reason, and its text reads as the note.

### requirement-321

**Status:** accepted · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

Settings, on web and mobile, has one compliance goal per lifter: a whole percent from 1 to 100,
90% until the lifter changes it.

### requirement-322

**Status:** accepted · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

The web dashboard and the mobile Today tab show one line of compliance ([rule-331](rules.md#rule-331)): the
percentage, the goal, and whether it meets the goal. With nothing due in the window, the line is
not shown.

### requirement-323

**Status:** accepted · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

History, on web and mobile, shows compliance against the goal, the number of missed workouts and
how many of them were legitimate ([rule-332](rules.md#rule-332)), and the count of each skip reason across
all the lifter's programs.

### requirement-324

**Status:** accepted · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

History flags each legitimate skip reason that recurs ([rule-333](rules.md#rule-333)) with a note: Excessive
fatigue and Illness point at nutrition and recovery, and Injury and Excessive fatigue point at the
programming's intensity and volume.

### requirement-353

**Status:** accepted · **Authority:** [#3492][i-3492], from the usability test of PR #3490 (2027-01-01)

History, on web and mobile, says the compliance window covers all the lifter's programs, and lists
each missed workout in it, newest first, by date, program, macrocycle and workout number, and
whether it was skipped and why. A missed workout in the active program's current macrocycle opens
that workout; the others are listed without a link, since the workout pages show only that
macrocycle.

### requirement-330

**Status:** accepted · **Authority:** [#3198][i-3198] (2026-12-30)

The mobile app's Today tab shows, under each open week of the macrocycle grid
([requirement-294](#requirement-294)), the week's working sets, Planned and Done, per muscle group and
per movement pattern, counted by the web dashboard's rules with the lifter's muscle settings and custom
lifts. When either read fails, the counts go on without it and the tab says what they miss. Above the
grid it lists the web dashboard's quick links, in the web's order: each opens the app's own screen
where there is one, else the web page, and says "On the web" before the tap.

### requirement-341

**Status:** accepted · **Authority:** [#3322][i-3322] (2026-12-30)

On Get Started's lifts step ([requirement-74](#requirement-74)), on web and mobile, removing a lift
shows "Removed <lift>." with an Undo, kept until the next change; Undo puts the lift back in its
place with its entries. A weight above 1,000 lb, or reps above 30 for a method that takes reps,
shows a note on that lift asking the lifter to check it, and doesn't stop them going on.

### requirement-347

**Status:** accepted · **Authority:** [#3449][i-3449] (2026-12-31)

The mobile app's Today tab shows the macrocycle in progress's length and last workout, and a Change
length screen changes it as the web dashboard does ([requirement-236](#requirement-236)): the same
limits and words, a check of each new length before Save, the schedule choice when a schedule is saved,
and Keep or Move for workouts logged past a shorter end, with Shorten less when Move has no room. A save
refused because what is logged past the end changed checks the length again.

### requirement-348

**Status:** accepted · **Authority:** [#3450][i-3450] (2026-12-31)

The mobile app starts the next macrocycle where the web does ([requirement-20](#requirement-20),
[requirement-23](#requirement-23), [requirement-235](#requirement-235)): from the Today tab while a
macrocycle is in progress, and when none is and the lifter has training maxes. A Review screen shows
the program, length, training maxes and start date with training days, each changed in its own step,
with the web form's rules and words, and starts it with the request the web form sends. A switch to
another program asks first, and a start refused because the macrocycle changed elsewhere says so.

### requirement-349

**Status:** accepted · **Authority:** [#3451][i-3451] (2026-12-31)

The mobile app's next-macrocycle Review also shows the training phase on the start date, the focus
blocks during the macrocycle and the strength goals for the program's lifts, each changed in its own
step as on the web: a training phase begun on the start date, a new focus block that can run for the
macrocycle, and the goals of the lifts the program starts with a max. Each saves when it is made, not
at Start, and a save whose answer is lost is read back before it is called a failure or sent again.

### requirement-354

**Status:** accepted · **Authority:** [#3422][i-3422] (2027-01-01)

The mobile app shows the macrocycle in progress's plan and program as the web does, opened from the
Today tab. The plan shows the start date, estimated completion and weeks, then each mesocycle, or
week for a repeating program, with its type and whether it is completed, in progress or upcoming.
The program shows its name (never a custom program's id), a way into its editor, its length,
frequency, current week type and sets, its lifts with what the saved equipment can't do
([requirement-103](#requirement-103)), its weekly working sets, and focus work. Choosing a swap and
importing historical lift records open the web.

### requirement-355

**Status:** accepted · **Authority:** [#3522][i-3522] (2027-01-01)

The mobile app shows a lift's detail as the web's lift page under a workout does, opened from the
workout screen's History button: the lift's name (a custom lift's name, never its id) and how-to
link, its current training max, its training-max history newest first with each record marked, and
its logged sets newest first, which the lifter can narrow by a lightest weight and by date. A lift
that isn't in the logbook says so.

### requirement-356

**Status:** accepted · **Authority:** [#3542][i-3542] (2027-01-01)

The mobile app's More → Calendar shows what the web's calendar does ([requirement-127](#requirement-127)),
placed by the same rules: the current macrocycle's phases, the diet and training phases, a line
through the weigh-ins and a lane per focus block series, over seven months from the month before
today, with the months and a Today line. Tapping a bar shows its card: a program phase's dates and
weeks; a phase's dates, with a way to Settings → Phases; and a focus block's dates and status, with a
running block's settings, a way to edit it in Focus work and, when it is about to end, the offer to
renew it or queue another area, a queued block's removal, and an ended block's summary. A row whose
read fails says so, and the rest still show.

### requirement-360

**Status:** accepted · **Authority:** [#3523][i-3523] (2027-01-01)

The mobile app edits a lift's settings as the web's lift editor does, opened from Manage Lifts'
Edit: its primary and secondary muscles, with where they come from; its substitutions, found by any
of a catalog lift's spellings; whether it is foundational; its progression; and the lifter's own
how-to link. Save Changes sends the web's request, clearing the link stored under the lift's other
names when the link changed, and goes back to Manage Lifts saying whose settings were saved; Reset
sets the defaults. Each of the lift's modifications is edited and saved on its own, as on the web.
A lift the workout doesn't plan, or a complex, has no editor.

### requirement-366

**Status:** accepted · **Authority:** [#3411][i-3411] (2027-01-01)

When a save on Focus work fails, on the web and on the phone, the message names what didn't save:
each block's area and the settings changed, its priority, its removal, a new block, or the daily
focus guide. When the re-read after the failure no longer lists a block, the message says that
block no longer exists instead. One shared function in `packages/view-models` builds the wording.

### requirement-367

**Status:** accepted · **Authority:** [#3446][i-3446] (2027-01-01)

Focus work's This week list plans each workout with the focus blocks running on that workout's own
date: a block that ends mid-week leaves the later workouts, and a block queued to start mid-week
joins only the workouts on or after its start. A workout's own screen still plans today's blocks,
and the preview never stores a rolled-over block.

### requirement-368

**Status:** accepted · **Authority:** [#3516][i-3516] (2027-01-01)

Focus work's This week list shows its workouts in date order on the web and the phone, and a day
whose focus sets are fewer than its lifts' own says why: an overlap's Reduce and the planned lifts
that caused it, a deload week, or lifts trimmed for the daily guide.

### requirement-369

**Status:** accepted · **Authority:** [#3517][i-3517] (2027-01-01)

The phone reaches Focus work from More. Each lift in a block's pool is closed to its name and a
one-line summary until opened, so the pool's Add a lift and the block's Done are in reach, and a lift
added on this visit opens. A pool change's confirmation shows under the pool's heading. Its terms
are in words: a block's priority as "Priority 1", secondary muscles as "(secondary)", the progression
"% of training max", what the chosen progression (RPE included) does, what Prompt me and Auto-roll
do, the wave's rounding note, and the program by its name, as Workout shows it. The web shares the
words both show.

## Proposals reviewed with nothing current

Every proposal with status `shipped` or `accepted` is cited above, except these.

| # | Proposal | Why nothing is current |
|---|---|---|
| 1 | [Onboarding guide](../proposals/2026-05-08-onboarding-guide.md) | A guide for developers joining the project (`docs/onboarding.md`); it describes no app behaviour |

Phase 5 of [Workout scheduling override][p-schedule] (a workouts-per-week override in the program
editor) was never built, and the proposal contradicts itself about it, so it gives no entry; the
rest of that proposal does.

<!-- Sources -->

[jobs]: ../PRD.md#jobs-to-be-done
[non-goals]: ../PRD.md#non-goals
[metrics]: ../PRD.md#success-metrics
[prd-overview]: ../PRD.md#overview
[s-precision]: ../standards/training-max-precision.md

[p-tagging]: ../proposals/2026-04-13-lift-library-exercise-tagging.md
[p-dashboard]: ../proposals/2026-04-29-cycle-dashboard-screen.md
[p-goals]: ../proposals/2026-04-29-strength-goal-tracking.md
[p-tm]: ../proposals/2026-04-29-training-max-management.md
[p-logging]: ../proposals/2026-04-29-workout-logging-screen.md
[p-discovery]: ../proposals/2026-04-30-initial-training-max-discovery.md
[p-observability]: ../proposals/2026-05-08-grafana-cloud-observability-stack.md
[p-on-call]: ../proposals/2026-05-08-on-call-readiness.md
[p-schedule]: ../proposals/2026-05-17-workout-scheduling-override.md
[p-custom-lifts]: ../proposals/2026-06-03-custom-lifts.md
[p-profiles]: ../proposals/2026-06-03-lift-movement-profiles.md
[p-any-lift]: ../proposals/2026-06-03-onboarding-any-lift-max-estimation.md
[p-smart-import]: ../proposals/2026-06-09-smart-file-import.md
[p-seeding]: ../proposals/2026-06-28-onboarding-program-first-lift-seeding.md
[p-export]: ../proposals/2026-08-26-download-my-data-export.md
[p-rest-timer]: ../proposals/2026-08-28-workout-rest-timer.md
[p-weekly-sets]: ../proposals/2026-09-25-weekly-sets-per-muscle-group.md
[p-focus]: ../proposals/2026-10-24-focus-work-accessory-blocks.md
[p-modifications]: ../proposals/2026-11-05-lift-modifications.md
[p-stable-ids]: ../proposals/2026-11-05-stable-lift-ids-migration.md
[p-macro-import]: ../proposals/2026-11-06-import-macrocycle-assignment.md
[p-progression]: ../proposals/2026-11-10-lift-progression-types.md
[p-missing-tm]: ../proposals/2026-11-12-missing-training-max-setup.md
[p-supplements]: ../proposals/2026-11-18-supplements-module.md
[p-complexes]: ../proposals/2026-11-27-barbell-complexes.md
[p-compliance]: ../proposals/2026-12-30-program-compliance-tracking.md
[p-body-weight]: ../proposals/2026-12-03-body-weight-history.md
[p-grouped]: ../proposals/2026-12-06-grouped-and-staged-sets.md
[p-measurements]: ../proposals/2026-12-08-body-measurement-tracking.md
[p-load-amounts]: ../proposals/2026-12-10-modification-load-amounts.md
[p-timed-groups]: ../proposals/2026-12-10-timed-groups.md
[p-projection]: ../proposals/2026-12-10-weight-projection.md
[p-in-progress-bar]: ../proposals/2026-12-10-workout-in-progress-bar.md
[p-tabata]: ../proposals/2026-12-11-tabata-work-rest-timing.md
[p-equipment]: ../proposals/2026-12-13-available-equipment.md
[p-video-links]: ../proposals/2026-12-13-lift-how-to-video-links.md
[p-physique]: ../proposals/2026-12-13-physique-explorer.md
[p-qualities]: ../proposals/2026-12-13-strength-quality-focus.md
[p-proposed-additions]: ../proposals/2026-12-23-proposed-additions.md
[p-maintenance-range]: ../proposals/2026-12-23-maintenance-weight-range.md

[adr-005]: ../adr/ADR-005-authentication-strategy.md
[adr-006]: ../adr/ADR-006-rest-and-graphql-dual-transport.md
[adr-010]: ../adr/ADR-010-multi-tenancy-data-isolation.md
[adr-016]: ../adr/ADR-016-cycle-planning-agent.md
[adr-017]: ../adr/ADR-017-training-max-history-table.md
[adr-018]: ../adr/ADR-018-observability-stack.md
[adr-020]: ../adr/ADR-020-tail-based-sampling-policy.md
[adr-032]: ../adr/ADR-032-cloud-run-api-public-invoker.md
[adr-033]: ../adr/ADR-033-log-header-allowlist.md
[adr-035]: ../adr/ADR-035-client-side-rest-timer-state.md
[adr-036]: ../adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md
[adr-037]: ../adr/ADR-037-schedule-dates-program-days.md
[adr-038]: ../adr/ADR-038-training-time-vocabulary.md
[adr-040]: ../adr/ADR-040-google-sheets-link-import.md
[adr-041]: ../adr/ADR-041-lift-modification-storage.md
[adr-042]: ../adr/ADR-042-macrocycle-table-and-numbering.md
[adr-043]: ../adr/ADR-043-lift-progression-resolution-and-storage.md
[adr-044]: ../adr/ADR-044-data-snapshots-and-expiry-job.md
[adr-045]: ../adr/ADR-045-monitoring-source-of-truth.md
[adr-047]: ../adr/ADR-047-supplement-sheet-mirror.md
[adr-048]: ../adr/ADR-048-custom-program-length-on-spec-rows.md
[adr-049]: ../adr/ADR-049-per-lifter-lift-aliases.md
[adr-050]: ../adr/ADR-050-mobile-client-architecture.md
[adr-051]: ../adr/ADR-051-offline-logging-and-sync.md
[adr-052]: ../adr/ADR-052-api-route-versioning.md
[adr-053]: ../adr/ADR-053-api-error-body-and-codes.md
[adr-054]: ../adr/ADR-054-api-rate-limiting.md
[adr-055]: ../adr/ADR-055-generated-openapi-spec.md
[adr-056]: ../adr/ADR-056-api-response-validation.md
[adr-057]: ../adr/ADR-057-color-mode-as-dark-theme-variants.md
[adr-059]: ../adr/ADR-059-standing-equipment-swaps.md

[i-798]: https://github.com/merickvaughn/lifting-logbook/issues/798
[i-1174]: https://github.com/merickvaughn/lifting-logbook/issues/1174
[i-1188]: https://github.com/merickvaughn/lifting-logbook/issues/1188
[i-1381]: https://github.com/merickvaughn/lifting-logbook/issues/1381
[i-1492]: https://github.com/merickvaughn/lifting-logbook/issues/1492
[i-1550]: https://github.com/merickvaughn/lifting-logbook/issues/1550
[i-2675]: https://github.com/merickvaughn/lifting-logbook/issues/2675
[i-2726]: https://github.com/merickvaughn/lifting-logbook/issues/2726
[i-1696]: https://github.com/merickvaughn/lifting-logbook/issues/1696
[i-1709]: https://github.com/merickvaughn/lifting-logbook/issues/1709
[i-1754]: https://github.com/merickvaughn/lifting-logbook/issues/1754
[i-2051]: https://github.com/merickvaughn/lifting-logbook/issues/2051
[i-2065]: https://github.com/merickvaughn/lifting-logbook/issues/2065
[i-2234]: https://github.com/merickvaughn/lifting-logbook/issues/2234
[i-2350]: https://github.com/merickvaughn/lifting-logbook/issues/2350
[i-2540]: https://github.com/merickvaughn/lifting-logbook/issues/2540
[i-2672]: https://github.com/merickvaughn/lifting-logbook/issues/2672
[i-2702]: https://github.com/merickvaughn/lifting-logbook/issues/2702
[i-2709]: https://github.com/merickvaughn/lifting-logbook/issues/2709
[i-2843]: https://github.com/merickvaughn/lifting-logbook/issues/2843
[i-2842]: https://github.com/merickvaughn/lifting-logbook/issues/2842
[i-2846]: https://github.com/merickvaughn/lifting-logbook/issues/2846
[i-2853]: https://github.com/merickvaughn/lifting-logbook/issues/2853
[i-2854]: https://github.com/merickvaughn/lifting-logbook/issues/2854
[i-2858]: https://github.com/merickvaughn/lifting-logbook/issues/2858
[i-2909]: https://github.com/merickvaughn/lifting-logbook/issues/2909
[i-2867]: https://github.com/merickvaughn/lifting-logbook/issues/2867
[i-2861]: https://github.com/merickvaughn/lifting-logbook/issues/2861
[i-2871]: https://github.com/merickvaughn/lifting-logbook/issues/2871
[i-2934]: https://github.com/merickvaughn/lifting-logbook/issues/2934
[i-2885]: https://github.com/merickvaughn/lifting-logbook/issues/2885
[i-2882]: https://github.com/merickvaughn/lifting-logbook/issues/2882
[i-2997]: https://github.com/merickvaughn/lifting-logbook/issues/2997
[i-3321]: https://github.com/merickvaughn/lifting-logbook/issues/3321
[i-2998]: https://github.com/merickvaughn/lifting-logbook/issues/2998
[i-3001]: https://github.com/merickvaughn/lifting-logbook/issues/3001
[i-3195]: https://github.com/merickvaughn/lifting-logbook/issues/3195
[i-3128]: https://github.com/merickvaughn/lifting-logbook/issues/3128
[i-3117]: https://github.com/merickvaughn/lifting-logbook/issues/3117
[i-3148]: https://github.com/merickvaughn/lifting-logbook/issues/3148
[i-2878]: https://github.com/merickvaughn/lifting-logbook/issues/2878
[i-2897]: https://github.com/merickvaughn/lifting-logbook/issues/2897
[i-2898]: https://github.com/merickvaughn/lifting-logbook/issues/2898
[i-2891]: https://github.com/merickvaughn/lifting-logbook/issues/2891
[i-2926]: https://github.com/merickvaughn/lifting-logbook/issues/2926
[i-2975]: https://github.com/merickvaughn/lifting-logbook/issues/2975
[i-2927]: https://github.com/merickvaughn/lifting-logbook/issues/2927
[i-3057]: https://github.com/merickvaughn/lifting-logbook/issues/3057
[pr-185]: https://github.com/merickvaughn/lifting-logbook/pull/185
[pr-186]: https://github.com/merickvaughn/lifting-logbook/pull/186
[pr-255]: https://github.com/merickvaughn/lifting-logbook/pull/255
[pr-277]: https://github.com/merickvaughn/lifting-logbook/pull/277
[pr-1185]: https://github.com/merickvaughn/lifting-logbook/pull/1185
[pr-1909]: https://github.com/merickvaughn/lifting-logbook/pull/1909
[pr-1929]: https://github.com/merickvaughn/lifting-logbook/pull/1929
[pr-1934]: https://github.com/merickvaughn/lifting-logbook/pull/1934
[pr-2334]: https://github.com/merickvaughn/lifting-logbook/pull/2334
[i-2953]: https://github.com/merickvaughn/lifting-logbook/issues/2953
[i-2971]: https://github.com/merickvaughn/lifting-logbook/issues/2971
[i-3004]: https://github.com/merickvaughn/lifting-logbook/issues/3004
[i-3017]: https://github.com/merickvaughn/lifting-logbook/issues/3017
[i-2940]: https://github.com/merickvaughn/lifting-logbook/issues/2940
[i-2929]: https://github.com/merickvaughn/lifting-logbook/issues/2929
[i-3013]: https://github.com/merickvaughn/lifting-logbook/issues/3013
[i-2881]: https://github.com/merickvaughn/lifting-logbook/issues/2881
[i-3127]: https://github.com/merickvaughn/lifting-logbook/issues/3127
[i-3150]: https://github.com/merickvaughn/lifting-logbook/issues/3150
[i-3327]: https://github.com/merickvaughn/lifting-logbook/issues/3327
[i-3233]: https://github.com/merickvaughn/lifting-logbook/issues/3233
[i-3234]: https://github.com/merickvaughn/lifting-logbook/issues/3234
[i-3235]: https://github.com/merickvaughn/lifting-logbook/issues/3235
[i-3163]: https://github.com/merickvaughn/lifting-logbook/issues/3163
[i-3165]: https://github.com/merickvaughn/lifting-logbook/issues/3165
[i-3108]: https://github.com/merickvaughn/lifting-logbook/issues/3108
[i-3109]: https://github.com/merickvaughn/lifting-logbook/issues/3109
[i-3121]: https://github.com/merickvaughn/lifting-logbook/issues/3121
[i-3107]: https://github.com/merickvaughn/lifting-logbook/issues/3107
[i-3151]: https://github.com/merickvaughn/lifting-logbook/issues/3151
[i-3068]: https://github.com/merickvaughn/lifting-logbook/issues/3068
[i-3082]: https://github.com/merickvaughn/lifting-logbook/issues/3082
[i-3110]: https://github.com/merickvaughn/lifting-logbook/issues/3110
[i-3374]: https://github.com/merickvaughn/lifting-logbook/issues/3374
[i-3201]: https://github.com/merickvaughn/lifting-logbook/issues/3201
[i-3166]: https://github.com/merickvaughn/lifting-logbook/issues/3166
[i-3241]: https://github.com/merickvaughn/lifting-logbook/issues/3241
[i-3067]: https://github.com/merickvaughn/lifting-logbook/issues/3067
[i-3240]: https://github.com/merickvaughn/lifting-logbook/issues/3240
[i-3251]: https://github.com/merickvaughn/lifting-logbook/issues/3251
[i-3265]: https://github.com/merickvaughn/lifting-logbook/issues/3265
[i-3267]: https://github.com/merickvaughn/lifting-logbook/issues/3267
[i-3284]: https://github.com/merickvaughn/lifting-logbook/issues/3284
[i-3353]: https://github.com/merickvaughn/lifting-logbook/issues/3353
[i-3225]: https://github.com/merickvaughn/lifting-logbook/issues/3225
[i-3281]: https://github.com/merickvaughn/lifting-logbook/issues/3281
[i-3290]: https://github.com/merickvaughn/lifting-logbook/issues/3290
[i-3291]: https://github.com/merickvaughn/lifting-logbook/issues/3291
[i-3276]: https://github.com/merickvaughn/lifting-logbook/issues/3276
[i-3305]: https://github.com/merickvaughn/lifting-logbook/issues/3305
[i-3306]: https://github.com/merickvaughn/lifting-logbook/issues/3306
[i-3307]: https://github.com/merickvaughn/lifting-logbook/issues/3307
[i-3339]: https://github.com/merickvaughn/lifting-logbook/issues/3339
[i-3492]: https://github.com/merickvaughn/lifting-logbook/issues/3492
[i-3376]: https://github.com/merickvaughn/lifting-logbook/issues/3376
[i-3377]: https://github.com/merickvaughn/lifting-logbook/issues/3377
[i-3392]: https://github.com/merickvaughn/lifting-logbook/issues/3392
[i-3394]: https://github.com/merickvaughn/lifting-logbook/issues/3394
[i-3403]: https://github.com/merickvaughn/lifting-logbook/issues/3403
[i-3391]: https://github.com/merickvaughn/lifting-logbook/issues/3391
[i-3396]: https://github.com/merickvaughn/lifting-logbook/issues/3396
[i-3198]: https://github.com/merickvaughn/lifting-logbook/issues/3198
[i-3322]: https://github.com/merickvaughn/lifting-logbook/issues/3322
[i-3367]: https://github.com/merickvaughn/lifting-logbook/issues/3367
[i-3393]: https://github.com/merickvaughn/lifting-logbook/issues/3393
[i-3395]: https://github.com/merickvaughn/lifting-logbook/issues/3395
[i-3440]: https://github.com/merickvaughn/lifting-logbook/issues/3440
[i-3449]: https://github.com/merickvaughn/lifting-logbook/issues/3449
[i-3450]: https://github.com/merickvaughn/lifting-logbook/issues/3450
[i-3451]: https://github.com/merickvaughn/lifting-logbook/issues/3451
[i-3422]: https://github.com/merickvaughn/lifting-logbook/issues/3422
[i-3522]: https://github.com/merickvaughn/lifting-logbook/issues/3522
[i-3523]: https://github.com/merickvaughn/lifting-logbook/issues/3523
[i-3420]: https://github.com/merickvaughn/lifting-logbook/issues/3420
[i-3438]: https://github.com/merickvaughn/lifting-logbook/issues/3438
[i-1579]: https://github.com/merickvaughn/lifting-logbook/issues/1579
[i-3330]: https://github.com/merickvaughn/lifting-logbook/issues/3330
[i-3169]: https://github.com/merickvaughn/lifting-logbook/issues/3169
[i-3544]: https://github.com/merickvaughn/lifting-logbook/issues/3544
[i-3476]: https://github.com/merickvaughn/lifting-logbook/issues/3476
[i-3543]: https://github.com/merickvaughn/lifting-logbook/issues/3543
[i-3437]: https://github.com/merickvaughn/lifting-logbook/issues/3437
[i-3133]: https://github.com/merickvaughn/lifting-logbook/issues/3133
[i-3542]: https://github.com/merickvaughn/lifting-logbook/issues/3542
[i-3411]: https://github.com/merickvaughn/lifting-logbook/issues/3411
[i-3446]: https://github.com/merickvaughn/lifting-logbook/issues/3446
[i-3516]: https://github.com/merickvaughn/lifting-logbook/issues/3516
[i-3517]: https://github.com/merickvaughn/lifting-logbook/issues/3517
