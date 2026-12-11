import {
  IProgramPhilosophyRepository,
  ProgramPhilosophy,
} from '../../ports/IProgramPhilosophyRepository';

// How this app changes training maxes, shared by every program it schedules.
// Maxes are recalculated only when the next macrocycle starts (`updateMaxes`,
// reached from `macrocycle-generation.service.ts`), never within one.
const APP_MAX_UPDATES =
  'Training maxes are recalculated from logged sets only when the next macrocycle starts, using each lift’s `increment` from the program spec (get_program_spec). A row with a `loadPct` plans that share of the training max, and when it progresses the max rises far enough that the planned weight gains one increment. A training max you propose applies to every week of the next macrocycle.';

// The reverse-pyramid method's rules, shared by the Leangains and RPT presets,
// which this app runs as the same 1-week block over different lengths. The
// catalog credits RPT to Lyle/Eric Helms and Leangains to Berkhan, so these
// name the method, not one author.
const RPT_METHOD = {
  progressionRules:
    'As the reverse-pyramid method is usually written: when the top set hits the upper rep target (e.g., 6 reps on a 4–6 set), add weight next session: ~2.5–5 lb upper-body, ~5–10 lb lower-body. Otherwise repeat.',
  trainingMaxGuidance:
    'No formal TM. Top set weight is the target; back-off weights are computed by % drop (typically 10% then 10% again).',
  deloadGuidance:
    'As the reverse-pyramid method is usually written: no scheduled deload. Take 4–7 days off when consistently missing top-set rep targets.',
};

// The Leangains and RPT presets reverse-pyramid only some lifts.
const APP_RPT_SETS =
  'Only lifts with an AMRAP top set and a `wtDecrementPct` in the program spec run as a reverse pyramid; the rest, including accessory work, are straight sets. Sets of 8 reps or more plan below the training max, by the row’s `loadPct`.';

const PHILOSOPHIES: ProgramPhilosophy[] = [
  {
    programType: '5-3-1',
    displayName: "Wendler 5/3/1",
    summary:
      'As Wendler wrote it: a four-week strength cycle built around four main lifts (Squat, Bench, Deadlift, OHP). Each week prescribes three top sets at percentages of a Training Max, with the last set as an AMRAP. Slow, sustainable progress.',
    progressionRules:
      'As Wendler wrote it: after each cycle, add +5 lb to upper-body Training Maxes (Bench, OHP) and +10 lb to lower-body Training Maxes (Squat, Deadlift). If a target rep count is missed on an AMRAP, hold or reset.',
    trainingMaxGuidance:
      'Set Training Max at 90% of true 1RM. The TM is intentionally conservative to support multiple AMRAP reps and long-term progression. Reset to 90% of current TM when stalling on a lift twice.',
    deloadGuidance:
      'As Wendler wrote it: week 4 is a deload: 3 sets of 5 at 40/50/60% of TM. Do not skip — accumulated fatigue compounds across cycles.',
    notes: [
      'Prilepin-aligned set/rep volume.',
      'AMRAP reps on the top set are the primary indicator of true progress.',
      'Joker sets and First Set Last (FSL) are common optional supplemental work.',
    ],
    appModel:
      `This app runs 5/3/1 as one 12-week macrocycle of four 3-week mesocycles: the 5s, 3s and 5/3/1 weeks, repeated. No deload week is scheduled, so do not plan or recommend one. Training maxes do not rise between mesocycles. ${APP_MAX_UPDATES}`,
  },
  {
    // Keyed by the catalog id the macrocycle dashboard carries (#1825); it was '5-3-1-bbb',
    // which nothing scheduled.
    programType: '531-bbb',
    displayName: '5/3/1 Boring But Big (BBB)',
    summary:
      'As Wendler wrote it: 5/3/1 main work, then 5×10 of the same lift (or its pair) at 50–60% of the training max, then lat work or abs. High-volume template stacked on the strength base.',
    progressionRules:
      'As Wendler wrote it: same as 5/3/1 for main work (+5 lb upper, +10 lb lower per cycle). Beginners start the 5×10 near 30% of the training max and work up over three cycles (30% → 45% → 60%).',
    trainingMaxGuidance:
      'Same TM rules as 5/3/1: 90% of true 1RM, conservative; reset on second stall.',
    deloadGuidance:
      'As Wendler wrote it: in the deload week, do the 5×10 or cut it to 3×10, by judgment.',
    notes: [
      'High systemic fatigue — eat and sleep accordingly.',
      'Often run for 3 cycles then switched to a different supplemental template.',
    ],
    appModel:
      `This app runs Boring But Big as one 12-week macrocycle of three 4-week mesocycles: the 5s, 3s and 5/3/1 weeks at 85%, 90% and 95% of the training max for the top set, then a deload week at 60%, with the heaviest set first. The 5×10 is the same lift at 50% of its training max, 3×10 in the deload week, and never moves the max. Lat Pulldown follows press and bench, and Cable Crunch follows deadlift and squat, 5×10 each, at 75% of a training max the lifter sets. Each main lift's training max rises by its increment once per mesocycle, applied when the next macrocycle starts. ${APP_MAX_UPDATES}`,
  },
  {
    programType: 'javorek-complexes',
    displayName: 'Javorek Barbell Complexes',
    summary:
      'As Istvan Javorek wrote it: Barbell Complex 1 (6 reps each) and Complex 2 (3 reps each) of upright row, high-pull snatch, push press, good morning and barbell row, done back to back with one bar and no rest between lifts. Conditioning and work capacity with a light bar.',
    progressionRules:
      'As Javorek wrote it: a newcomer starts at one round and builds to two to four rounds; the bar stays light enough that the weakest lift sets the load.',
    trainingMaxGuidance:
      'The complex has no training max of its own: it is loaded from the lowest training max among its five lifts.',
    deloadGuidance: 'Javorek names no deload; the program is four light weeks.',
    notes: ['Choose a weight the weakest lift can handle for every rep of every round.'],
    appModel:
      `This app runs Javorek Barbell Complexes as one 4-week macrocycle of 4-week mesocycles: Complex 1 on Monday and Friday, Complex 2 on Wednesday, each a built-in complex the lifter doesn't define. Rounds build 2, 3, 4 and 4 across the weeks, and climb to the heaviest last, each round 10 points of the training max below the next. The top round is 60% of the weakest lift's training max for Complex 1 and 70% for Complex 2. Complex sets never move a training max. ${APP_MAX_UPDATES}`,
  },
  {
    programType: 'gvt-10x10',
    displayName: '10×10 (German Volume Training, Experience Life version)',
    summary:
      'As Nicole Radziszewski wrote it, after Charles Poliquin: ten sets of every lift at one weight. Lower days are 10×6 straight sets; upper days are 10×10 supersets. Rest 90 seconds. Six weeks, four days a week.',
    progressionRules:
      'As the article wrote it: when every set and rep is done in strict form, add 5 lb.',
    trainingMaxGuidance:
      'No percentage of a one-rep max: start lower-body lifts at a 12-rep max and upper-body lifts at a 20-rep max.',
    deloadGuidance: 'No deload in the 6 weeks.',
    notes: [
      'Very high volume per lift; stop a set rather than lose form.',
      'Poliquin’s own German Volume Training uses antagonist pairs on every day; this version uses straight sets on the lower days.',
    ],
    appModel:
      `This app runs the 10×10 as one 6-week macrocycle of identical 1-week mesocycles. Every set of a lift uses one weight: 75% of its training max on the lower days and two thirds of it on the upper days. The two upper days are each one superset. A lift's training max rises enough to add 5 lb to that weight when every set of a session reaches its reps; that is recalculated from logged sets when the next macrocycle starts, not between sessions. No deload is scheduled. ${APP_MAX_UPDATES}`,
  },
  {
    programType: '5-3-1-boring-but-strong',
    displayName: '5/3/1 Boring But Strong (BBS)',
    summary:
      '5/3/1 main work followed by 5×5 supplemental at 65–75% of TM. More strength-biased than BBB, less volume-driven.',
    progressionRules:
      'Same as 5/3/1 for main work. Supplemental 5×5 weight scales with TM, so it advances automatically.',
    trainingMaxGuidance: 'Same TM rules as 5/3/1.',
    deloadGuidance: 'Standard 5/3/1 deload.',
    notes: [
      'Better choice than BBB for lifters whose recovery is the limiter.',
    ],
  },
  {
    programType: 'starting-strength',
    displayName: 'Starting Strength',
    summary:
      'Linear-progression novice program by Mark Rippetoe. Three workouts per week alternating A/B with Squat every session, Bench/OHP and Deadlift/Power Clean rotating.',
    progressionRules:
      'Add weight every single workout: +5 lb upper-body, +5–10 lb lower-body, until you fail to complete prescribed reps. Then deload that lift by 10% and ramp back up.',
    trainingMaxGuidance:
      'No TM concept — the working weight IS the goal. The program assumes you are a true novice and gains are linear session-to-session.',
    deloadGuidance:
      'No scheduled deload. Deload only on a missed-reps stall: drop the failed lift 10% and rebuild.',
    notes: [
      "Designed for novices only. After 3–6 months most lifters need to graduate to a more structured intermediate program (Texas Method, 5/3/1).",
      'Form is non-negotiable; the program assumes coached technique.',
    ],
  },
  {
    programType: 'stronglifts-5x5',
    displayName: 'StrongLifts 5×5',
    summary:
      'Novice 5×5 program: Squat, Bench, Row on Workout A; Squat, OHP, Deadlift on Workout B. Three sessions per week, alternating.',
    progressionRules:
      'Add 5 lb to each lift every session (2.5 lb on OHP/Bench when stalling). On a failed session, repeat the weight; after 3 consecutive failures, deload that lift by 10%.',
    trainingMaxGuidance:
      'No TM concept. Working weight is the target.',
    deloadGuidance: 'Triggered by 3 consecutive failures, not scheduled.',
    notes: [
      'Squat-heavy: 15 work sets of squat per week is a lot of recovery demand.',
      'Graduate to Madcow or 5/3/1 once linear progression breaks down (typically 3–6 months in).',
    ],
  },
  {
    programType: 'leangains',
    displayName: 'Leangains — Reverse Pyramid Training (Berkhan)',
    summary:
      "As Berkhan wrote it: one all-out top set, then 1–2 back-off sets at reduced weight and higher reps, paired with intermittent fasting. Designed for lifters in a caloric deficit or maintenance, prioritizing strength retention with low volume.",
    ...RPT_METHOD,
    notes: [
      'Pairs with intermittent fasting (16:8) in the original Leangains framework.',
      'Very low volume — works well in a deficit, may underperform in a surplus vs. higher-volume programs.',
      'Compound lifts only; minimal accessory work.',
    ],
    appModel:
      `This app runs Leangains as one 12-week macrocycle of identical 1-week mesocycles. No deload is scheduled. Working weights do not rise session to session within the macrocycle. ${APP_RPT_SETS} ${APP_MAX_UPDATES}`,
  },
  {
    programType: 'rpt',
    displayName: 'Reverse Pyramid Training (RPT)',
    summary:
      "As the reverse-pyramid method is usually written: one all-out top set, then 1–2 back-off sets at reduced weight and higher reps. Low volume, prioritizing strength on the heaviest set.",
    ...RPT_METHOD,
    notes: [
      'Very low volume — works well in a deficit, may underperform in a surplus vs. higher-volume programs.',
    ],
    appModel:
      `This app runs RPT as one 8-week macrocycle of identical 1-week mesocycles. No deload is scheduled. Working weights do not rise session to session within the macrocycle. ${APP_RPT_SETS} ${APP_MAX_UPDATES}`,
  },
];

export class InMemoryProgramPhilosophyRepository
  implements IProgramPhilosophyRepository
{
  private byType = new Map<string, ProgramPhilosophy>(
    PHILOSOPHIES.map((p) => [p.programType, p]),
  );

  async getProgramPhilosophy(
    programType: string,
  ): Promise<ProgramPhilosophy | null> {
    return this.byType.get(programType) ?? null;
  }

  async listPrograms(): Promise<ProgramPhilosophy[]> {
    return [...this.byType.values()];
  }
}
