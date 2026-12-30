# @lifting-logbook/view-models

Pure functions that turn API responses into what a screen shows, shared by the web app and the
mobile app. [ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) decision 6 created this
package ([#1633](https://github.com/merickvaughn/lifting-logbook/issues/1633)): view-model modules
**move** here from `apps/web` with their tests, one at a time as mobile needs them, and both apps
import them from the package. Mobile never imports from `apps/web`.

Domain rules that don't depend on the API's wire shapes belong in `packages/core`, not here.
React hooks and components stay in each app.

## Entry points

Twenty entries. `@lifting-logbook/view-models`, built from [`src/index.ts`](src/index.ts), re-exports
rows 1 to 7, 14, 16, 18 to 21, 23 and 24 below. `@lifting-logbook/view-models/measurements` re-exports row 15, which only
History's Measurements tab uses, with rows 49 and 50, the weigh-in chart and rules that web and
mobile History share. `@lifting-logbook/view-models/physique` re-exports row 17, which only the
Physique page uses. `@lifting-logbook/view-models/proposedAdditions` is row 20 on its own, for the
mobile Proposed additions screen ([#2881](https://github.com/merickvaughn/lifting-logbook/issues/2881)); web imports it from the main entry. `@lifting-logbook/view-models/logger`, built from [`src/logger.ts`](src/logger.ts),
re-exports what the mobile Workout screen uses: rows 7 and 21 to 24, and `liftSpecsForWorkout` from
row 1 ([#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054)). `@lifting-logbook/view-models/import`, built from [`src/import.ts`](src/import.ts),
re-exports the import wizard's modules, rows 8 to 13. `@lifting-logbook/view-models/history` is row 30,
and `/phases` and `/userPrograms` rows 31 and 32, for the mobile History tab ([#3148](https://github.com/merickvaughn/lifting-logbook/issues/3148));
web imports them from the same subpaths. `/phases` also carries Settings → Phases' editor, and
`@lifting-logbook/view-models/phaseFocus` is row 18 on its own, for the mobile Settings → Phases
screen ([#3166](https://github.com/merickvaughn/lifting-logbook/issues/3166)); web imports row 18
from the main entry. `@lifting-logbook/view-models/settingsSections` is row 37, the settings
sections both the web settings pages and the mobile Settings hub list ([#3160](https://github.com/merickvaughn/lifting-logbook/issues/3160)), and `@lifting-logbook/view-models/unitSettings` is row 51, the Units form's rules both apps follow ([#3179](https://github.com/merickvaughn/lifting-logbook/issues/3179)). They're kept apart because the package builds
to CommonJS, which bundlers can't tree-shake: in the main entry, the wizard's code shipped with
every page that imports anything from the package, including the workout pages (#991). A new
module that only one screen uses should get its own entry the same way.
`@lifting-logbook/view-models/trainingMaxes`, built from [`src/trainingMaxes.ts`](src/trainingMaxes.ts),
re-exports row 42 and `toCustomLiftName` from row 24, for Settings → Training Maxes on web and
mobile ([#3163](https://github.com/merickvaughn/lifting-logbook/issues/3163)).
`@lifting-logbook/view-models/strengthGoals`, built from [`src/strengthGoals.ts`](src/strengthGoals.ts),
is row 43 on its own, for Settings → Strength Goals on web and mobile, and the macrocycle form's
goal list on web ([#3165](https://github.com/merickvaughn/lifting-logbook/issues/3165)).
`@lifting-logbook/view-models/importUndo`, built from [`src/importUndo.ts`](src/importUndo.ts),
is the import-undo summary (`undoSummary`, `flaggedReasons`) on its own, for the history and
import pages, which need nothing else of the training-max screen.
`@lifting-logbook/view-models/importWizard`, built from [`src/importWizard.ts`](src/importWizard.ts),
is row 45, the import wizard's request handlers and derived model, for the web and mobile import
wizards ([#3279](https://github.com/merickvaughn/lifting-logbook/issues/3279)).
`@lifting-logbook/view-models/timer`, built from [`src/timer.ts`](src/timer.ts), re-exports the
workout timer's modules, rows 25 to 28, for the web timer and the mobile timer
([#3149](https://github.com/merickvaughn/lifting-logbook/issues/3149)), and
`@lifting-logbook/view-models/focusWorkout` is row 29 on its own, which the timer's plan, the
workout pages and the focus pages use. `@lifting-logbook/view-models/groupsEditor` is row 33, for
Settings → Groups on web and mobile ([#3161](https://github.com/merickvaughn/lifting-logbook/issues/3161)), and re-exports
`describeInterval` from row 1 and `toCustomLiftName` from row 24 for the mobile screen.
`@lifting-logbook/view-models/manageLifts` is row 34 on its own, for Manage Lifts and the lift
picker on web and mobile, and `@lifting-logbook/view-models/writeFailure` row 35, which web's
`writeFailureMessage` and the mobile screens use
([#3168](https://github.com/merickvaughn/lifting-logbook/issues/3168)).
`@lifting-logbook/view-models/programBrowse` is row 36 on its own, for browsing and switching
programs on web and mobile ([#3155](https://github.com/merickvaughn/lifting-logbook/pull/3155)).
`@lifting-logbook/view-models/dataExport` is row 39 on its own, for Settings → Data's downloads on
web and mobile ([#3233](https://github.com/merickvaughn/lifting-logbook/issues/3233)).
`@lifting-logbook/view-models/onboarding` is row 38 on its own, for the Get Started flow on web
and mobile ([#3204](https://github.com/merickvaughn/lifting-logbook/issues/3204)).
`@lifting-logbook/view-models/programEditor` is row 39 on its own, for the custom program editor
on web and mobile ([#3249](https://github.com/merickvaughn/lifting-logbook/issues/3249)).
`@lifting-logbook/view-models/volume` is row 40 on its own, for the weekly set counts on web and
mobile ([#3241](https://github.com/merickvaughn/lifting-logbook/issues/3241)).
`@lifting-logbook/view-models/nonCycle` is row 41 on its own, for the non-cycle workout pages on
web and mobile ([#3240](https://github.com/merickvaughn/lifting-logbook/issues/3240)).
`@lifting-logbook/view-models/supplements`, built from [`src/supplements.ts`](src/supplements.ts),
re-exports row 47, for the Supplements page on web and mobile and the links into its history from
the calendar, History and the macrocycle form ([#3202](https://github.com/merickvaughn/lifting-logbook/issues/3202)).
`@lifting-logbook/view-models/dashboard` is row 46 on its own, for the macrocycle dashboard on web
and the mobile Today tab ([#3195](https://github.com/merickvaughn/lifting-logbook/issues/3195)), and re-exports the week rows and
macrocycle progress from row 1 that its callers need.
`@lifting-logbook/view-models/weighInNotes` is row 52 on its own, for Find weigh-ins in my notes on
web History and the mobile Physique tab ([#3211](https://github.com/merickvaughn/lifting-logbook/issues/3211)).

| # | Module | What it holds |
|---|---|---|
| 1 | [`workoutPlan.ts`](src/workoutPlan.ts) | A workout's planned sets and lift details, and macrocycle progress (`computePlannedSets`, `buildLiftDetails`, `computeMacrocycleProgress`) |
| 2 | [`programs.ts`](src/programs.ts) | The program catalog shown on the programs and onboarding screens (`PROGRAMS`) |
| 3 | [`focusSetup.ts`](src/focusSetup.ts) | Focus-block setup labels and checks (`FOCUS_PROGRESSION_LABELS`, `OVERLAP_LABELS`, `runLabel`) |
| 4 | [`glossary.ts`](src/glossary.ts) | The in-app glossary at `/glossary`; mirrors [`docs/glossary.md`](../../docs/glossary.md) |
| 5 | [`tmAtTime.ts`](src/tmAtTime.ts) | The training max that was in effect at a given time (`buildTmAtTimeIndex`) |
| 6 | [`progression.ts`](src/progression.ts) | Progression-type labels and the progression form's draft parsing (`PROGRESSION_LABELS`) |
| 7 | [`workoutLogger/`](src/workoutLogger/index.ts) | The workout logger's data and rules, moved out of `WorkoutLogger.tsx` ([#1666](https://github.com/merickvaughn/lifting-logbook/issues/1666)): set keys and weight display (`sets.ts`), the day's added and dropped sets (`dayEdits.ts`), modification toggles and the `own`-max re-plan (`modifications.ts`), Finish workout's max resets (`finish.ts`), the day's supersets and circuits (`groups.ts`), what **+ Group** can pick (`groupPicking.ts`), and a lift's warm-ups and working sets matched with the sets already logged, the AMRAP top set included ([#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054): `loggerLift.ts`, `planLoggerLift`, `toLoggedSet`, `bodyweightLift`) |
| 8 | [`importSteps.ts`](src/importSteps.ts) | The import wizard's steps, their labels, and the destinations a program can take (`ImportStep`, `visibleImportSteps`, `kindsForTarget`) |
| 9 | [`importWizardState.ts`](src/importWizardState.ts), [`importWizardActions.ts`](src/importWizardActions.ts), [`importWizardReducer.ts`](src/importWizardReducer.ts) | The import wizard's state, every change to it, and the reducer that applies them ([#991](https://github.com/merickvaughn/lifting-logbook/issues/991)) |
| 10 | [`importReview.ts`](src/importReview.ts), [`importReviewEdits.ts`](src/importReviewEdits.ts) | The import Review step: filters and counts, lift-name resolution, mapping unknown names, and the edits to its rows |
| 11 | [`importColumns.ts`](src/importColumns.ts), [`columnMapping.ts`](src/columnMapping.ts) | The import Map columns step: the effective mappings and which required fields are met |
| 12 | [`assignDraft.ts`](src/assignDraft.ts), [`suggestionDraft.ts`](src/suggestionDraft.ts) | The import Assign step's draft grouping and its suggestions |
| 13 | [`trainingMaxCommit.ts`](src/trainingMaxCommit.ts), [`liftSuggestions.ts`](src/liftSuggestions.ts), [`liftClassifications.ts`](src/liftClassifications.ts) | A training-max import's commit rows, catalog suggestions for unknown lift names, and the lift classifications a new lift can take |
| 14 | [`nonCycleMaxReset.ts`](src/nonCycleMaxReset.ts) | Finish workout's max resets on a non-cycle workout, read against the active program ([#1719](https://github.com/merickvaughn/lifting-logbook/issues/1719)) (`nonCycleMaxResets`, `NonCycleResetBasis`, `NonCycleMaxReset`), and what they're read against, through each app's own client (`readNonCycleMaxReset`, `NonCycleMaxResetReader`, [#3265](https://github.com/merickvaughn/lifting-logbook/issues/3265)) |
| 15 | [`measurements.ts`](src/measurements.ts) | Body measurements on History's Measurements tab ([#1866](https://github.com/merickvaughn/lifting-logbook/issues/1866)): flat widths and circumferences, inches and centimetres, the latest value per kind and side, and a kind's series for the chart (`flatToAround`, `aroundToFlat`, `convertMeasurement`, `latestMeasurements`, `measurementSeries`); body fat kept apart by method, with each method's name ([#2072](https://github.com/merickvaughn/lifting-logbook/issues/2072): `BODY_FAT_METHOD_LABELS`, `bodyFatMethodOf`, `recordedBodyFatMethods`); and the measurement chart web and mobile History share ([#3353](https://github.com/merickvaughn/lifting-logbook/issues/3353)): the kinds and body-fat methods it offers and the method it starts on, each unit's least axis span, several sides laid out on one pair of axes, its spoken label and its readout (`chartMeasurementKinds`, `chartBodyFatMethods`, `shownBodyFatMethod`, `chartBodyFatMethodLabel`, `measurementChartName`, `MIN_MEASUREMENT_SPAN`, `seriesChart`, `measurementChartLabel`, `measurementReadout`) |
| 16 | [`liftDemo.ts`](src/liftDemo.ts) | A lift's how-to video link ([#2284](https://github.com/merickvaughn/lifting-logbook/issues/2284)): the lifter's own link, else the catalog's video, else a YouTube search for its form, with the link's label and accessible name (`liftDemoLink`, `liftDemoSearchUrl`, `videoLengthWords`) |
| 17 | [`physique.ts`](src/physique.ts) | The Physique page from `GET /physique` ([#2275](https://github.com/merickvaughn/lifting-logbook/issues/2275)), the same on web and mobile: findings ranked by size and marked when their area has an active or queued focus block, the body map's regions, the all-areas table, each check's state, the missing measurements, the notes under the findings, the web paths a finding leads to and the body-map shapes (`physiqueView`, `startFocusPath`, `physiqueFigureShapes`, `physiqueFindings`, `physiqueRegions`, `physiqueTableRows`, `physiqueMissing`) |
| 18 | [`phaseFocus.ts`](src/phaseFocus.ts) | The focus block a training phase suggests ([#2478](https://github.com/merickvaughn/lifting-logbook/issues/2478)): the strength quality each phase works on, the block to offer, the phases the Focus page suggests one for, and the blocks a changed phase leaves planned (`phaseQuality`, `phaseFocusBlock`, `phaseFocusSuggestions`, `leftoverFocusBlocks`); and the offer Settings → Phases makes, its question and the block in a line (`focusOfferQuestion`, `focusBlockSummary`, the latter moved from web's `focusDisplay.ts` for [#3166](https://github.com/merickvaughn/lifting-logbook/issues/3166)) |
| 19 | [`focusLifts.ts`](src/focusLifts.ts) | The lifts a focus block can take ([#2702](https://github.com/merickvaughn/lifting-logbook/issues/2702)): every catalog lift, those that suit the block's area or quality first, then the lifter's own lifts; what to say when a chosen lift doesn't suit the block or isn't in its pool; and dropping a stand-in no substitute uses any more (`focusLiftOptions`, `offTargetText`, `liftOffTarget`, `outsidePoolText`, `dropUnusedStandIns`) |
| 20 | [`proposedAdditions.ts`](src/proposedAdditions.ts) | The lifter's proposed additions ([#2854](https://github.com/merickvaughn/lifting-logbook/issues/2854)): the order the program editor lists them in, the open program's entries first by day, and the entries naming one program (`orderProposedAdditions`, `proposedAdditionsFor`); the whole list grouped by program for a screen with no program open, an entry's line, what a failed change says, the lifts an entry can name and a search over them, and a saved program's days ([#2881](https://github.com/merickvaughn/lifting-logbook/issues/2881): `proposedAdditionGroups`, `proposedAdditionText`, `proposedAdditionError`, `PROPOSED_ADDITIONS_FULL`, `proposedLiftChoices`, `matchingLifts`, `savedProgramDays`) |
| 21 | [`workoutStatus.ts`](src/workoutStatus.ts) | A workout's status on the dashboard (completed, partial, upcoming, missed, skipped), its session date, and the Up next pick: the first upcoming workout, else the first missed (`workoutStatus`, `statusOf`, `sessionDateOf`, `pickUpNext`); moved from `apps/web/lib` for [#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054) |
| 22 | [`currentWorkout.ts`](src/currentWorkout.ts) | The two workouts that could be the one to log now, from the dashboard response: the last one logged and Up next (`macrocycleWorkouts`, `currentWorkoutCandidates`). The caller reads the last one's `ended` mark: a logged workout not ended is under way (#2850) ([#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054)) |
| 23 | [`progressionPlans.ts`](src/progressionPlans.ts) | Each lift's progression plan for a workout, from its row, its lift settings or the lifter's defaults, and which reads that needs (`liftsToPlan`, `liftsToPlanReadToday`, `needsProgressionSettings`, `progressionPlans`); web's `loadProgressionPlans` makes the reads ([#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054)) |
| 24 | [`liftNames.ts`](src/liftNames.ts) | How a lift's name is shown next to the lifter's custom lifts (`liftListing`, `plannedLiftName`, `toCustomLiftName`); `apps/web/lib/liftNames.ts` re-exports it ([#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054)). Also the lift search: a query matched against any of a lift's spellings, the spelling it matched, and a typed name that is a known lift or one edit from one (`liftMatchesQuery`, `matchedSpelling`, `isKnownLift`, `nearMissLift`), moved from web with their tests for [#3168](https://github.com/merickvaughn/lifting-logbook/issues/3168) |
| 25 | [`timerPlan.ts`](src/timerPlan.ts) | A workout as the timer's plan: each lift's sets, weights and timing, its focus work in the day's order, the day's groups, and each lift's place in the plan (`toTimerLiftPlans`, `timerGrouping`, `timerPositions`, `withDayGroups`, `withBodyweights`); moved from `apps/web/lib` for [#3149](https://github.com/merickvaughn/lifting-logbook/issues/3149). `timerPlanForWorkout` builds the whole plan from the logger's reads, for the web logger and the phone ([#3110](https://github.com/merickvaughn/lifting-logbook/issues/3110)) |
| 26 | [`timerNotification.ts`](src/timerNotification.ts) | The timer's phone notification ([#3081](https://github.com/merickvaughn/lifting-logbook/issues/3081)): its title, body and buttons for a phase (`timerNotificationContent`, `TimerNotificationAction`) |
| 27 | [`timerSettingsSync.ts`](src/timerSettingsSync.ts) | The timer settings' server copy ([#962](https://github.com/merickvaughn/lifting-logbook/issues/962)), with each app's API client, device copy and error log passed in (`syncTimerSettings`, `saveTimerSettings`) |
| 28 | [`timerControls.ts`](src/timerControls.ts) | What the timer says (`WORKOUT_FINISHED_LABEL`, `PAUSED_ANNOUNCEMENT`, `RESET_ANNOUNCEMENT` and the rest) and what a settings change does to the running phase (`runningPhaseChange`); the pure parts of web's `useWorkoutTimer` |
| 29 | [`focusWorkout.ts`](src/focusWorkout.ts) | Focus work on a workout ([#1058](https://github.com/merickvaughn/lifting-logbook/issues/1058)): its prescriptions as text, the day's order of planned and focus lifts, and the notes on overlaps, skips and deloads (`describePrescription`, `setSpec`, `workoutOrder`, `prescribedSet`), which logged lifts are focus work (`isLoggedFocusLift`) and whether a plan's values are ones this build knows (`isKnownFocusShape`); moved for [#3149](https://github.com/merickvaughn/lifting-logbook/issues/3149). Its tests' fixture, [`focusPlanFixture.test-support.ts`](src/focusPlanFixture.test-support.ts), is shared with web's tests through the `@lifting-logbook/view-models/test-support/*` test mapping |
| 30 | [`history.ts`](src/history.ts) | History's tabs and lists, shared by web and mobile ([#3148](https://github.com/merickvaughn/lifting-logbook/issues/3148)): each set with the training max in effect, its percent of it and the PR mark (`enrichLiftRecords`), the search and lift filter (`filterLiftHistory`, `historyLifts`, `noHistoryMatches`), the TM Timeline groups (`tmTimeline`, `tmSourceLabel`), macrocycle status and origin labels, and the complex and set-structure tags (`complexTag`, `setStructureTags`); and, from [`editSet.ts`](src/editSet.ts), Lift History's set edit and delete ([#3267](https://github.com/merickvaughn/lifting-logbook/issues/3267)): which sets can be edited (`editableMacrocycles`, `editMacrocycleId`), the weight lock and hints, the checks and changes sent (`editSetChanges`), and what a refusal says (`saveSetFailureMessage`, `deleteSetFailureMessage`) |
| 31 | [`phases.ts`](src/phases.ts), [`days.ts`](src/days.ts) | Training-phase stretches and the phase a date falls in; moved from `apps/web/lib` for #3148. Settings → Phases' editor, moved from web's `PhaseStretchesEditor.tsx` and `PhaseSuggestionDaysForm.tsx` for [#3166](https://github.com/merickvaughn/lifting-logbook/issues/3166): newest-first order, a stretch's dates, the draft check, the add hint, the overlap message, the status lines after a save, a delete or a started focus block, and the lead-time check (`newestFirst`, `stretchSpan`, `phaseNoun`, `phaseDraftProblem`, `addPhaseHint`, `overlapMessage`, `savedPhaseStatus`, `deletedPhaseStatus`, `withLeftoverBlocks`, `addedFocusBlockStatus`, `parseSuggestionDays`); and a day as text and its check (`formatDay`, `isIsoDay`), moved from web's `supplementHistory.ts` |
| 32 | [`userPrograms.ts`](src/userPrograms.ts) | The lifter's programs: catalog, custom and recorded, in the order the program pickers list them; moved from `apps/web/lib/user-programs.ts` for #3148. A caller that couldn't read the custom programs passes `null` (#1465, #3233) |
| 33 | [`groupsEditor.ts`](src/groupsEditor.ts) | Settings → Groups' two editors ([#1742](https://github.com/merickvaughn/lifting-logbook/issues/1742)), moved from `apps/web` by [#3170](https://github.com/merickvaughn/lifting-logbook/issues/3170) for the mobile screen ([#3161](https://github.com/merickvaughn/lifting-logbook/issues/3161)): a complex's draft, its copy from a built-in one, its timing bounds and its request (`complexDraftOf`, `copyComplexDraftOf`, `COMPLEX_TIMING_FIELDS`, `complexRequestOf`, `describeComplexComponents`); a saved superset or circuit's draft, kind and request (`savedGroupDraftOf`, `savedGroupKindLabel`, `savedGroupRequestOf`); the lifts either can name (`groupLiftOptions`, `storedLiftLabel`) and what a failed save says (`groupSaveError`) |
| 34 | [`manageLifts.ts`](src/manageLifts.ts) | Manage Lifts and the lift picker ([#3168](https://github.com/merickvaughn/lifting-logbook/issues/3168)): the picker's list, matched by any spelling with the lifts the lifter's equipment allows first and what each other one needs; a workout's rows, each named, with "(2 of 2)" when the day lists a lift twice and whether it can be edited; and the request body a pick sends, an add or a replace of one occurrence (`liftPickerOptions`, `manageLiftRows`, `pickBody`) |
| 35 | [`writeFailure.ts`](src/writeFailure.ts) | What a failed write says: the API's own message for the codes written for the lifter, else the screen's fallback (`writeFailureMessage`); moved from web's `macrocycleUrl.ts` for [#3168](https://github.com/merickvaughn/lifting-logbook/issues/3168) |
| 36 | [`programBrowse.ts`](src/programBrowse.ts) | Browsing the built-in programs and switching to one ([#3155](https://github.com/merickvaughn/lifting-logbook/pull/3155)): the level and goal filters and their labels, the matching programs grouped by level, why the list is empty, what a switch asks and says when it fails, and a schedule in a line (`browsePrograms`, `browseEmptyMessage`, `experienceLabel`, `switchProgramBody`, `switchProgramError`, `workoutsPerWeekLabel`, `formatSchedule`) |
| 37 | [`settingsSections.ts`](src/settingsSections.ts) | The settings sections in display order, each with its route, label and one-line description (`SETTINGS_SECTIONS`); the web settings sub-nav and hub and the mobile Settings hub read it, moved from `apps/web/app/(authed)/settings/sections.ts` ([#3160](https://github.com/merickvaughn/lifting-logbook/issues/3160)) |
| 38 | [`onboarding.ts`](src/onboarding.ts) | The Get Started flow ([#3204](https://github.com/merickvaughn/lifting-logbook/issues/3204)), moved from `apps/web/app/(authed)/onboarding/lib.ts` and its steps: the ways to find maxes and what each takes, the lifts a program seeds, the tier the program step opens on and the programs it can start, the lifts step's hint and its advance check, each lift's 1RM and training max, the maxes Start My Program saves and the confirm step's words (`METHOD_OPTIONS`, `isWeightOnly`, `valuesAreTrainingMax`, `getSeedLiftsByProgramId`, `FIRST_TIER`, `isStartableProgram`, `isDumbbell`, `liftsStepHint`, `canAdvanceFromLifts`, `computeMaxes`, `maxesToSave`, `confirmHint`, `confirmRowValue`) |
| 39 | [`programEditor.ts`](src/programEditor.ts) | The custom program editor's rules, moved from `apps/web/app/(authed)/programs` for the phone editor ([#3249](https://github.com/merickvaughn/lifting-logbook/issues/3249)): the editor's days and lift rows to and from saved spec rows (`specsFromDays`, `daysFromSpecs`, `dayOffsets`, `defaultWeeks`, `savedWeekType`); the checks a save runs, in order, and the rows and length it sends (`editorSave`); the messages that block a save, for a last-set plan, a back-off past its bound, a group's timing and a group of one lift (`lastSetError`, `backOffError`, `backOffProblem`, `groupTimingError`, `loneGroupError`); a day's group letters and timings (`groupLetters`, `slotGroup`, `dayGroups`, `groupTimingOf`, `withGroup`, `freshTiming`); a last-set style switch (`withStyle`, `LAST_SET_STYLES`); the proposed additions whose day a save moved, and the saved days' new offsets that decide it (`dayFixes`, `savedDayOffsets`, `daysMoved`); the bounds on a week's sets and reps (`SETS_REPS_MIN`, `SETS_REPS_MAX`); and, for a copy of a built-in program, its seed rows, weeks and name (`templateSeedSpecs`, `templateWeeks`, `catalogProgramFor`, `PROGRAMS`, `CUSTOM_PROGRAM_WEEKS`, re-exported from `programs.ts` for the phone editor, #3251) |
| 40 | [`volume.ts`](src/volume.ts) | Weekly working sets per muscle group and per movement pattern ([#1018](https://github.com/merickvaughn/lifting-logbook/issues/1018)), moved from web's `ProgramVolume`, `SetVolumeTable` and `volumeResolvers` for the mobile program details ([#3241](https://github.com/merickvaughn/lifting-logbook/issues/3241)): a program's counts as table columns, merged weeks' labels, a built-in program's rows by its catalog id, what a failed read leaves out, the Muscles / Patterns views and a table as text (`programVolume`, `ProgramVolumeColumns`, `VolumeSpecRow`, `weekColumns`, `VolumeTableColumn`, `builtInProgramSpecs`, `VOLUME_INPUTS_TIMEOUT_MS`, `volumeResolverInputs`, `VolumeResolverInputs`, `volumeInputNotes`, `VOLUME_VIEW`, `VOLUME_VIEWS`, `VOLUME_VIEW_LABEL`, `VolumeView`, `viewColumns`, `volumeTableView`, `VolumeTableView`, `VolumeTableViewRow`) |
| 41 | [`nonCycle.ts`](src/nonCycle.ts), [`nonCycleAttach.ts`](src/nonCycleAttach.ts) | A non-cycle workout's sets ([#3240](https://github.com/merickvaughn/lifting-logbook/issues/3240)): the next set number of a lift, counting sets stored under its id; a set's line in the set list; whether a set is a plain one the mobile app edits; and why a typed workout date can't start one (`nextNonCycleSetNum`, `nonCycleSetLine`, `complexTag`, `plainNonCycleSet`, `nonCycleDateError`). Add to your macrocycle's targets, first choice and offer, moved from web's `attachTargets.ts` and page ([#3265](https://github.com/merickvaughn/lifting-logbook/issues/3265): `attachTargets`, `suggestedTarget`, `readAttachOffer`, `AttachOffer`, `AttachTarget`); the subpath also re-exports row 14 |
| 42 | [`trainingMaxForm.ts`](src/trainingMaxForm.ts), [`missingMax.ts`](src/missingMax.ts), [`maxHistory.ts`](src/maxHistory.ts), [`repMax.ts`](src/repMax.ts), [`importUndo.ts`](src/importUndo.ts) | Settings → Training Maxes ([#3163](https://github.com/merickvaughn/lifting-logbook/issues/3163)): the maxes table's rows, names, checks and save body, and each lift's spinner step (`initialMaxRows`, `maxRowNames`, `checkMaxRows`, `maxesToSave`, `applySavedMaxes`, `trainingMaxLiftName`, `resolveStepIncrements`); the offer to set up a max for a lift with none, also used by the workout and the import (`initialValue`, `rowUnit`, `parseWeight`, `estimateLine`, `loggedLine`, `shortDate`, `missingMaxNotice`); the max history's filters and months (`filterMaxHistory`, `maxHistoryByMonth`, `maxHistoryLifts`, `maxHistoryMarkError`); the rep-max calculator (`repMaxResult`); and an undone import's summary (`undoSummary`, `flaggedReasons`), moved from `apps/web` |
| 43 | [`strengthGoals.ts`](src/strengthGoals.ts) | Settings → Strength Goals ([#3165](https://github.com/merickvaughn/lifting-logbook/issues/3165)), moved from web's `StrengthGoalsForm.tsx`: a lift card's goal as typed and its progress toward the goal across units (`GoalDraft`, `goalDraftOf`, `computeProgress`), a goal as text (`goalText`), the goal a card reaches under another spelling and which cards reach a goal (#1135: `findGoal`, `sameGoal`, `cardsOfGoal`), the cards' names (`goalNames`), the goals no card reaches (`uncardedGoals`), the unsaved check (`goalsUnsaved`), the body-weight check (`bodyWeightToSave`), the save body and its messages (`goalToSave`, `RATIO_ERROR`, `TARGET_ERROR`, `withSavedGoal`), the field's hints (`goalHints`) and a card after its goal is removed (`afterRemoval`) |
| 44 | [`dataExport.ts`](src/dataExport.ts) | Settings → Data's downloads ([#3233](https://github.com/merickvaughn/lifting-logbook/issues/3233)), moved from `apps/web/app/(authed)/settings/data/`: the zip's and each sets part's file names and MIME types, what the zip holds (`DATA_EXPORT_CONTENTS`, `DATA_EXPORT_NOT_IMPORTED`), the sets filter's query and macrocycle label, a listing's summary and part labels, and what each download says when it fails (`dataExportFileName`, `setsPartFileName`, `setsExportQuery`, `programHasMacrocycles`, `macrocycleLabel`, `setsListingSummary`, `setsPartButtonLabel`, `setsPartRange`, `dataExportFailure`, `setsFindFailure`, `setsPartFailure`, `failureMessage`); and Clear training data and its backups ([#3234](https://github.com/merickvaughn/lifting-logbook/issues/3234)): the count labels and lines, a backup's description, what it holds and the question before deleting it, and the clear, restore and failure messages (`TRAINING_DATA_TEXT`, `trainingDataTotal`, `trainingDataCountLines`, `clearRowsLabel`, `backupDescription`, `backupHolds`, `backupMadeAt`, `deleteBackupQuestion`, `clearedMessage`, `restoredMessage`, `trainingDataWriteFailure`, `countsChangedCounts`). It must not import `@lifting-logbook/core/csv`, whose csv-parse needs a `Buffer` the phone lacks; `noCsvEntry.test.ts` checks every module |
| 45 | [`importWizardPorts.ts`](src/importWizardPorts.ts), [`importWizardHandlers.ts`](src/importWizardHandlers.ts), one file per step ([`importWizardResets.ts`](src/importWizardResets.ts), [`importWizardRequest.ts`](src/importWizardRequest.ts), [`importWizardSource.ts`](src/importWizardSource.ts), [`importWizardReview.ts`](src/importWizardReview.ts), [`importWizardAssign.ts`](src/importWizardAssign.ts), [`importWizardCommit.ts`](src/importWizardCommit.ts), [`importWizardOverwriteReads.ts`](src/importWizardOverwriteReads.ts)), [`importWizardModel.ts`](src/importWizardModel.ts), [`importWizardErrors.ts`](src/importWizardErrors.ts) | The import wizard’s handlers from choosing a file to the undo, moved from `apps/web/app/(authed)/import/wizard/` ([#3279](https://github.com/merickvaughn/lifting-logbook/issues/3279)): `createImportWizardHandlers`, `createOverwriteReads` and `buildCommitRequest`, their ports (`ImportWizardPorts`), the derived model (`createImportWizardModeler`), and how a refused request is read (`regroupFor`, `changedCounts`, `rowErrorsFrom`) |
| 46 | [`dashboard.ts`](src/dashboard.ts) | The macrocycle dashboard's weeks, moved from web's dashboard page for the mobile Today tab ([#3195](https://github.com/merickvaughn/lifting-logbook/issues/3195)): each week's workouts with their dates, statuses and planned sets, and its planned and done slots for the volume counts (`buildDashboardWeeks`); a program's mesocycle length (`dashboardMesocycleWeeks`); the weeks grouped into mesocycles (`groupWeeksIntoBlocks`); and the current week, the week the grid opens and the Up next workout (`findCurrentWeek`, `findOpenWeek`, `findUpNext`) |
| 47 | [`supplementsView.ts`](src/supplementsView.ts), [`supplementForm.ts`](src/supplementForm.ts), [`supplementHistory.ts`](src/supplementHistory.ts) | The Supplements page, moved from `apps/web/lib` with their tests and fixture for the mobile screens ([#3202](https://github.com/merickvaughn/lifting-logbook/issues/3202)): the stack's rows, counts, protein line and advisory lines for a day type, an item's overlaps, and where to buy it (`buildView`, `overlapRows`, `linkHost`, `storeName`, `suggestedSearch`, `searchFor`, `placementText`, `mixLine`, `clock12`, `num`); the Add/Edit form's values, autofill, checks and request (`presetValues`, `itemValues`, `autofill`, `validate`, `toBody`, `candidateItem`, `overlapsFor`); and the history's words and days (`describeChanges`, `dosesText`, `restorableSeqs`, `shortDay`, `supplementsOnHref`). `linkHost` reads a link's host by hand, since `URL` isn't in this package's lib |
| 48 | [`maxResetAnswer.ts`](src/maxResetAnswer.ts) | One answer to Finish workout's training-max question saved all or nothing through the app's client: hold the sets, write the max on Yes, read the max back after a failed write, release the holds if it didn't land ([#3265](https://github.com/merickvaughn/lifting-logbook/issues/3265): `answerMaxReset`, `MaxResetAnswerPort`, `MaxWriteRefused`). In the `/logger` subpath, for any max-reset dialog |
| 49 | [`timeChart.ts`](src/timeChart.ts) | A chart of values over time, moved from web's body-weight chart for the phone ([#3284](https://github.com/merickvaughn/lifting-logbook/issues/3284)): x by date and y by value, the value axis at least a minimum span centred on the readings (#2864), the highest and lowest labels held apart, the flat line and the first and last dates; and the picked date (`timeChart`, `TimeChart`, `TimeChartBox`, `TimePoint`, `LABEL_GAP`, `nearestIndex`, `pickedIndex`) |
| 50 | [`weighIns.ts`](src/weighIns.ts) | Weigh-in rules web and mobile History share ([#3284](https://github.com/merickvaughn/lifting-logbook/issues/3284)): a typed weight checked as invalid, unchanged or to save, the saved message, the weight chart's minimum span, and the API's own reason for a refused write (`weighInSave`, `weighInSavedMessage`, `MIN_WEIGHT_SPAN`, `bodyWeightError`) |
| 51 | [`unitSettings.ts`](src/unitSettings.ts) | The Units form's rules, shared by web's `/settings/units` and the mobile Units screen ([#3179](https://github.com/merickvaughn/lifting-logbook/issues/3179)): the length unit following the weight unit until the lifter picks one, the update a save sends, and the mid-thigh distance shown, bounded and parsed in the length unit (`lengthUnitAfterWeightChange`, `unitsUpdate`, `midThighShown`, `midThighBounds`, `parseMidThighDistance`) |
| 52 | [`weighInNotes.ts`](src/weighInNotes.ts) | Find weigh-ins in my notes ([#1630](https://github.com/merickvaughn/lifting-logbook/issues/1630)), moved from web's `WeighInNoteScan.tsx` for the phone ([#3211](https://github.com/merickvaughn/lifting-logbook/issues/3211)): which found weigh-ins start ticked, one weight per date, what Save sends, and the scan's words (`noteCandidateKey`, `initialNoteTicks`, `toggleNoteTick`, `tickedWeighIns`, `noteCandidateStatus`, `noteCandidateSources`, `noteCandidateTickLabel`, `noteScanFoundText`, `noteScanSaveLabel`, `noteScanSavedText`, and the `NOTE_SCAN_BUTTON`, `NOTE_SCAN_READING`, `NOTE_SCAN_NONE`, `NOTE_SCAN_READ_FAILED` and `NOTE_SCAN_SAVE_FAILED` words) |

The import modules are generic over the file type, since a browser `File` isn't in this package's
lib: the web app instantiates them with `File`, and the mobile app with React Native's
`{ uri, name, type }` file. The wizard's handlers (row 45) call nothing directly. Each app passes
them ports: its API client, its error log, the lifter's day, a CSV file maker, a reader for its
API error class, and an abort controller. Each app's hook keeps the state, the refs and one
`createImportWizardModeler()` per wizard. That modeler memoizes each value on what it reads, as
`useMemo` did.

### Adding an export during the mobile parity work

The mobile parity streams ([#3127](https://github.com/merickvaughn/lifting-logbook/issues/3127))
move modules here in parallel, so they would all edit the same lines of
[`package.json`](package.json)'s `exports` and [`src/index.ts`](src/index.ts). To keep their PRs
apart ([#3128](https://github.com/merickvaughn/lifting-logbook/issues/3128)):

1. **Each stream adds only its own subpath.** A module the mobile app needs goes behind a new
   entry named for the stream's screen, such as `@lifting-logbook/view-models/timer` built from
   `src/timer.ts`, with its one `exports` key in `package.json`, its row in the table above, and a
   sentence in the paragraph under *Entry points*. Mobile imports it from that subpath.
2. **Don't add to `src/index.ts`.** A web file that imported the moved module from `apps/web/lib`
   imports it from the new subpath instead.
3. **Don't edit another stream's entry.** A module two streams need moves once, under the stream that
   needs it first; the other imports that subpath after it merges.
4. **Keep the subpath building.** Add the new entry file to the package's build (it is a `src/*.ts`
   file, so `tsc` emits it) and check `npm run build -w @lifting-logbook/view-models` writes
   `dist/<entry>.js` and `.d.ts`.

The mobile app's Jest config already maps every subpath to its source
(`'^@lifting-logbook/view-models/(.*)$'` in `apps/mobile/jest.config.js`), so a new entry needs no
mobile test configuration. The type-check configs map each subpath by name, so a new entry needs
a `paths` line in `apps/mobile/tsconfig.typecheck.json`. If web imports it, it also needs a line in
`apps/web/tsconfig.typecheck.json` and `apps/web/tsconfig.spec.json`, and a `moduleNameMapper` line
in `apps/web/jest.config.js`. CI builds no `dist` before type-checking, so a missing line fails
CI only: a local checkout with a built `dist` still resolves the subpath (#3148). Check by moving
`packages/view-models/dist` aside and running `npm run typecheck` in each app.

## Still in `apps/web`

These modules from #1633's list haven't moved yet:

| # | Module | Why it's still there |
|---|---|---|
| 1 | `apps/web/lib/calendarDay.ts` | Handled by the shared date module in core, [#1663](https://github.com/merickvaughn/lifting-logbook/issues/1663) |

## Testing

```bash
npm test -w @lifting-logbook/view-models
npm run typecheck -w @lifting-logbook/view-models
npm run lint -w @lifting-logbook/view-models
```

The tests sit next to the modules (`src/*.test.ts`) and resolve `@lifting-logbook/core` and
`@lifting-logbook/types` to their source, so they need no upstream build.

## Import rules

- **Dependencies:** `@lifting-logbook/core` and `@lifting-logbook/types` only.
- **No platform globals.** [`tsconfig.json`](tsconfig.json) sets `"lib": ["ES2020"]` and
  `"types": []`, so neither the DOM nor Node types are loaded, and a browser or Node global is a
  type error. The code runs in the browser, in Node (the web app's server) and on React Native.
- **No framework imports.** No `react`, `react-dom`, `react-native` or `next`.
