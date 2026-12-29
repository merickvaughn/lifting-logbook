import { EquipmentSetup, Lift, LiftDemo, MuscleTargets, ProgressionType, StrengthQuality } from '@lifting-logbook/types';
import { parseHttpUrl } from '../utils/httpUrl';

/**
 * A built-in lift's default progression: its type and, where the type needs one, its rep
 * range. It applies to a lift with no value of its own when the lifter hasn't set a default
 * (see `resolveProgression`). It carries no increment: off-program the increment falls back
 * to the lifter's `defaultWeightIncrement`, not to the catalog. `rpe` is never a catalog
 * default, because it isn't selectable on a lift until per-set RPE logging exists.
 */
export interface CatalogProgression {
  type: Exclude<ProgressionType, 'rpe'>;
  repsLow?: number;
  repsHigh?: number;
}

// The catalog defaults are a heuristic, not a citation, chosen by role classification:
// `compound` lifts on straight sets of 5 (Rippetoe's Starting Strength), `accessory` lifts
// on a common 8–12 double-progression range, and the lifts measured in distance or time rather
// than reps (the loaded carry, battle ropes) on `manual`.
const LINEAR_5: CatalogProgression = { type: 'linear', repsHigh: 5 };
const DOUBLE_8_12: CatalogProgression = { type: 'double', repsLow: 8, repsHigh: 12 };
const MANUAL: CatalogProgression = { type: 'manual' };

/**
 * A built-in catalog entry: a {@link Lift} plus the data only built-ins carry.
 *
 *   - muscles: default primary/secondary muscle groups for weekly set counts. A user can
 *     override them per lift (`LiftMetadata`). Defaults attach to the name, so a custom
 *     lift reads them only when it shares a built-in's name or alias. See ADR-036.
 *   - aliases: other names the built-in program presets use for this lift (e.g.
 *     "Calf Raises"). `builtInLiftFor` recognizes them, so they classify, count, and (for
 *     "Weighted Pull-ups") get the logger's bodyweight handling. They are deliberately NOT
 *     in `DEFAULT_SLOT_MAP`, whose names the custom-lift guard reserves (issue #1015).
 *     Import accepts them through `buildImportSlotMap` and stores them as written, so a
 *     preset's own rows can be restored (issue #947).
 *   - progression: the lift's default progression type and rep range (issue #1209); see
 *     {@link CatalogProgression}.
 *   - qualities: the strength qualities the lift trains, the one it is mainly for first (issue
 *     #2306); empty for none. A tag, not a muscle: set counts and overlap never read it. They
 *     follow the tables of the research report cited at "Strength qualities" below; a lift it
 *     doesn't list has none, except Clean and Press, which follows Power Clean. Tag a new lift by
 *     the definitions in docs/glossary.md.
 *   - barbell: set on a lift loaded on a barbell, which the planner never plans below the empty
 *     bar (issue #2094). Absent on dumbbell, cable, machine and bodyweight lifts, and on lifts
 *     done with either a bar or another implement (Skull Crusher).
 *   - equipment: the setups the lift can be done with, each the checklist items it needs, all of
 *     them (issue #2286). A lifter who owns every item in any one setup can do the lift
 *     (`isLiftDoable`). An empty setup needs nothing, as for a bodyweight lift. Unlike `barbell`,
 *     it says what a lifter needs, not whether a set's weight includes the bar.
 *   - demo: a short how-to video the workout links to (issue #2284). Absent means the app
 *     links a YouTube search for the lift's form instead. See {@link CatalogLift.demo}.
 */
export interface CatalogLift extends Lift {
  muscles: MuscleTargets;
  aliases?: readonly string[];
  progression: CatalogProgression;
  qualities: readonly StrengthQuality[];
  barbell?: true;
  equipment: readonly EquipmentSetup[];
  /**
   * A video meets every point of this bar, checked by the reviewer of the catalog PR that adds
   * it (docs/proposals/2026-12-13-lift-how-to-video-links.md, decision 6):
   *   - 120 seconds or less;
   *   - a demonstration of the movement, not a tips, cues or fix-your-form video;
   *   - accurate English captions, human-written or good automatic ones;
   *   - from a credentialed coach, physical therapist or certifying body, or a brand channel
   *     whose video names such a presenter (Rogue's Movement Demo series). CrossFit's own
   *     demos were first choice but carry no captions (#2291);
   *   - shows the movement this entry means, not a variation of it;
   *   - its owner allows embedding, so the weekly oEmbed check can tell a live video from a
   *     removed one (#2294).
   * Leave it unset when no video meets the bar; the search link shows instead.
   * `liftDemoProblems` checks the format offline in CI.
   */
  demo?: LiftDemo;
}

/** The hosts a catalog `demo.url` may use. */
export const LIFT_DEMO_HOSTS: readonly string[] = ['youtube.com', 'www.youtube.com', 'youtu.be'];

/** The longest a catalog demo video may be, in seconds. */
export const LIFT_DEMO_MAX_SECONDS = 120;

/**
 * What is wrong with a catalog demo's format, as plain sentences; empty when nothing is. It
 * checks only what can be checked offline (#2291): https, an allowed host, a length within
 * {@link LIFT_DEMO_MAX_SECONDS}, and a named source. Whether the video is still up is the
 * weekly link check's job.
 */
export function liftDemoProblems(demo: LiftDemo): string[] {
  const problems: string[] = [];
  const url = parseHttpUrl(demo.url);
  if (!url) {
    problems.push(`"${demo.url}" is not an http or https URL`);
  } else {
    if (url.protocol !== 'https:') problems.push(`"${demo.url}" is not https`);
    if (!LIFT_DEMO_HOSTS.includes(url.hostname)) {
      problems.push(`"${url.hostname}" is not one of ${LIFT_DEMO_HOSTS.join(', ')}`);
    }
  }
  if (!Number.isInteger(demo.durationSec) || demo.durationSec <= 0) {
    problems.push(`durationSec ${demo.durationSec} is not a positive whole number`);
  } else if (demo.durationSec > LIFT_DEMO_MAX_SECONDS) {
    problems.push(`durationSec ${demo.durationSec} is over ${LIFT_DEMO_MAX_SECONDS}`);
  }
  if (demo.source.trim() === '') problems.push('source is empty');
  return problems;
}

/**
 * Curated seed catalog of common barbell, dumbbell, and bodyweight movements.
 * Each entry carries a training-role `classification` (compound | accessory), a
 * `movementProfile` describing three orthogonal axes, and default `muscles`:
 *
 *   - patterns:     kinesiological pattern tags (combine to express a movement)
 *   - jointActions: anatomical joint actions driven through the range of motion
 *   - complexity:   single-joint (simple) vs multi-joint (compound) mechanics
 *
 * Patterns combine to express a movement:
 *   push + vertical   = overhead press / dip pattern
 *   push + horizontal = bench press pattern
 *   pull + vertical   = chin-up / lat pulldown / upright row pattern
 *   pull + horizontal = row pattern
 *   squat             = knee-dominant squat pattern
 *   hinge             = hip hinge pattern (deadlift, RDL)
 *   carry             = loaded carry pattern
 *
 * Vertical and horizontal describe the line of force relative to the TORSO, not the
 * floor: a bench press is a horizontal push although the lifter lies down, and a dip is
 * a vertical push because the hands drive down along the torso. A bench inclined θ°
 * presses at (90 − θ)° to the torso, so an incline of 45° or less presses at least as
 * close to perpendicular as to parallel and stays horizontal — what the incline mainly
 * changes is regional chest emphasis, which is a muscle question, not a pattern one.
 * Single-joint moves carry no direction: a curl (cable curl, leg curl) flexes a joint
 * toward the body, so it keeps a lone `pull` tag; a triceps extension (pushdown, skull
 * crusher) extends one away, so it keeps a lone `push`; and a raise or fly (lateral raise,
 * calf raise, cable fly) carries no tag at all — none earns a direction row. See ADR-036.
 *
 * NOTE: movement `complexity` (simple|compound) is distinct from role `classification`
 * (compound|accessory). A Goblet Squat is movement-`compound` yet role-`accessory`.
 */
export const LIFT_CATALOG: readonly CatalogLift[] = [
  // --- Squat pattern ---
  {
    id: 'back-squat', name: 'Back Squat', classification: 'compound', barbell: true,
    equipment: [['barbell', 'rack']],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Adductors', 'Lower Back'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // Rogue's Movement Demo series, presented by Matt Chan (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=x0tjZRfF3Wg', source: 'Rogue Fitness', durationSec: 43 },
  },
  {
    id: 'front-squat', name: 'Front Squat', classification: 'compound', barbell: true,
    equipment: [['barbell', 'rack']],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads'], secondary: ['Glutes', 'Upper Back', 'Core'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // Rogue's Movement Demo series, presented by Matt Chan (#2295).
    demo: { url: 'https://www.youtube.com/watch?v=CE0uSrr4SYQ', source: 'Rogue Fitness', durationSec: 39 },
  },
  {
    id: 'goblet-squat', name: 'Goblet Squat', classification: 'accessory',
    equipment: [['dumbbells'], ['kettlebells']],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads'], secondary: ['Glutes', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: ['Strength endurance'],
  },
  // A single-leg squat pattern (issue #1559): the lead knee and hip flex and extend, so it is
  // movement-`compound` and, like Goblet Squat, role-`accessory`. Muscles: Hoogenboom et al.
  // 2024, https://doi.org/10.3390/app142411480 (bodyweight reverse lunge, EMG: rectus femoris
  // highest in the lead limb, gluteus medius and maximus in the rear limb, biceps femoris
  // lower). It loaded no bar and measured no adductors, so Adductors aren't listed. The
  // progression is the accessory heuristic above.
  {
    id: 'reverse-lunge', name: 'Reverse Lunge', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
    qualities: ['Unilateral and stability'],
  },
  // The forward lunge with a dumbbell in each hand, alternating legs, which the built-in 10×10
  // program plans (issue #1824). Its own lift, not Reverse Lunge: the lead leg steps forward and
  // brakes the body's travel. Its profile, muscles and role follow Reverse Lunge, the same
  // single-leg squat pattern.
  {
    id: 'dumbbell-lunge', name: 'Dumbbell Lunge', classification: 'accessory',
    equipment: [['dumbbells']],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
    qualities: ['Unilateral and stability', 'Strength endurance'],
  },

  // --- Hip hinge pattern ---
  {
    id: 'deadlift', name: 'Deadlift', classification: 'compound', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Lower Back'], secondary: ['Quads', 'Traps', 'Upper Back', 'Forearms'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // Rogue's Movement Demo series, presented by Mark Bell (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=1nvAUJVmFZY', source: 'Rogue Fitness', durationSec: 73 },
  },
  {
    id: 'romanian-deadlift', name: 'Romanian Deadlift', classification: 'compound', barbell: true,
    equipment: [['barbell']],
    aliases: ['RDL'], // the usual abbreviation (#2137)
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Hamstrings', 'Glutes'], secondary: ['Lower Back'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // Rogue's Movement Demo series, presented by Mark Bell (#2295).
    demo: { url: 'https://www.youtube.com/watch?v=GZAKFRNtxLY', source: 'Rogue Fitness', durationSec: 67 },
  },
  // A good morning hinges at the hip with the bar on the back, as an RDL does with the bar in the
  // hands, so it takes the RDL's profile and muscles. It's role-`accessory`: programs use it to
  // build the hinge, not as a main lift (issue #1555).
  {
    id: 'good-morning', name: 'Good Morning', classification: 'accessory', barbell: true,
    equipment: [['barbell', 'rack']],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Hamstrings', 'Glutes'], secondary: ['Lower Back', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: ['Maximal strength'],
  },
  // A power clean starts as a deadlift and finishes with a shrug and a catch at the shoulders, so it
  // is a hinge with the deadlift's prime movers and the traps added. Starting Strength programs it
  // as a main lift on sets of 5 or fewer, so it is role-`compound` on the compound default (#1555).
  {
    id: 'power-clean', name: 'Power Clean', classification: 'compound', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Quads'], secondary: ['Traps', 'Upper Back', 'Lower Back', 'Calves'] },
    progression: LINEAR_5,
    qualities: ['Power', 'Maximal strength'],
    // Rogue's Movement Demo series, presented by Matt Chan (#2295).
    demo: { url: 'https://www.youtube.com/watch?v=KjGvwQl8tis', source: 'Rogue Fitness', durationSec: 67 },
  },
  // A clean and press cleans the bar to the shoulders and then presses it overhead (issue #2117),
  // so it carries the clean's hinge and the press's vertical push. No primary source found
  // measures muscle activity during the clean and press itself, so its muscles join Power Clean's
  // and Overhead Press's. Like both of them it is a main lift on low reps, so it is
  // role-`compound` on the compound default. The aliases are how lifters write it.
  {
    id: 'clean-and-press', name: 'Clean and Press', classification: 'compound',
    equipment: [['barbell']],
    movementProfile: { patterns: ['hinge', 'push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Quads', 'Front Delts'], secondary: ['Traps', 'Upper Back', 'Triceps', 'Side Delts', 'Lower Back', 'Calves'] },
    progression: LINEAR_5,
    qualities: ['Power', 'Maximal strength'],
    aliases: ['Clean & Press', 'Barbell Clean and Press'],
  },
  // A high-pull snatch takes a snatch-grip bar from the floor or the hang to chest height with a
  // full hip extension and a shrug, without the catch: a hinge with the traps and delts finishing
  // the pull. Javorek's Barbell Complex 1 programs it for sets of 6 (#2058), so it is an accessory
  // on the double-progression default.
  {
    id: 'high-pull-snatch', name: 'High-pull Snatch', classification: 'accessory', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Traps'], secondary: ['Quads', 'Upper Back', 'Side Delts', 'Lower Back', 'Calves'] },
    progression: DOUBLE_8_12,
    qualities: ['Power'],
  },
  {
    id: 'hip-thrust', name: 'Hip Thrust', classification: 'accessory', barbell: true,
    equipment: [['barbell', 'flat-bench']],
    movementProfile: { patterns: ['hinge'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'kb-swing', name: 'Kettlebell Swing', classification: 'accessory',
    equipment: [['kettlebells'], ['dumbbells']],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings'], secondary: ['Lower Back', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: ['Power'],
  },

  // --- Vertical push pattern ---
  {
    id: 'overhead-press', name: 'Overhead Press', classification: 'compound', barbell: true,
    equipment: [['barbell', 'rack']],
    aliases: ['OHP'], // the usual abbreviation (#2137)
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Triceps', 'Side Delts'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // Rogue's Movement Demo series ("The Shoulder Press"), presented by Matt Chan (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=VF-YjKlhph0', source: 'Rogue Fitness', durationSec: 45 },
  },
  {
    id: 'push-press', name: 'Push Press', classification: 'compound', barbell: true,
    equipment: [['barbell', 'rack']],
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Triceps', 'Side Delts', 'Quads'] },
    progression: LINEAR_5,
    qualities: ['Power'],
    // Rogue's Movement Demo series ("The Racked Push Press", from the rack as this entry's
    // equipment says), presented by Matt Chan (#2295).
    demo: { url: 'https://www.youtube.com/watch?v=i0mElJo73EE', source: 'Rogue Fitness', durationSec: 53 },
  },
  // A front squat driven straight into an overhead press, in one movement (issue #2078), so it
  // carries the squat tag and the vertical push. No primary source found measures muscle activity
  // during the thruster itself, so its muscles join Front Squat's and Push Press's: quads and
  // front delts lead. Programs use it for conditioning and higher reps rather than as a main
  // strength lift, so it is role-`accessory` on the accessory default. The alias is the name with
  // its implement, as lifters write it.
  {
    id: 'thruster', name: 'Thruster', classification: 'accessory', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: ['squat', 'push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Front Delts'], secondary: ['Glutes', 'Triceps', 'Side Delts', 'Upper Back', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: [],
    aliases: ['Barbell Thruster'],
    // Rogue's Movement Demo series, with a barbell, presented by Matt Chan (#2295).
    demo: { url: 'https://www.youtube.com/watch?v=pfm_Xh_jGgA', source: 'Rogue Fitness', durationSec: 43 },
  },
  // A dip drives the hands down along the torso — a vertical push by the torso rule above,
  // even though its chest emphasis gets it filed with bench pressing in some programs.
  // The chest emphasis lives in `muscles`, where it belongs.
  {
    id: 'dip', name: 'Dip', classification: 'compound',
    equipment: [['dip-bars']],
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isBodyweightComponent: true,
    muscles: { primary: ['Chest', 'Triceps'], secondary: ['Front Delts'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength', 'Strength endurance'],
    // Rogue's Movement Demo series ("The Bar Dip", on parallel dip bars), presented by Matt Chan
    // (#2295). It shows the strict dip first, then a kipping version.
    demo: { url: 'https://www.youtube.com/watch?v=hd7XraT_T28', source: 'Rogue Fitness', durationSec: 82 },
  },

  // --- Horizontal push pattern ---
  {
    id: 'bench-press', name: 'Bench Press', classification: 'compound', barbell: true,
    equipment: [['barbell', 'rack', 'flat-bench']],
    aliases: ['Flat Bench Press'],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Triceps', 'Front Delts'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // Rogue's Movement Demo series, presented by Mark Bell (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=wzq57DB5Ppg', source: 'Rogue Fitness', durationSec: 77 },
  },
  {
    id: 'incline-bench-press', name: 'Incline Bench Press', classification: 'compound', barbell: true,
    equipment: [['barbell', 'rack', 'adjustable-bench']],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Front Delts', 'Triceps'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    aliases: ['Incline Bench P.'], // LG_Modified sheet, as `Bench P.` is for Bench Press (#1559)
  },
  {
    id: 'incline-db-press', name: 'Incline Dumbbell Press', classification: 'accessory',
    equipment: [['dumbbells', 'adjustable-bench']],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Front Delts', 'Triceps'] },
    progression: DOUBLE_8_12,
    qualities: [],
    aliases: ['Incline DB Press'], // leangains
  },
  // The flat-bench dumbbell press, which the built-in 10×10 program plans (issue #1824). Its
  // profile, muscles and role follow Incline Dumbbell Press, the same press on a flat bench.
  {
    id: 'dumbbell-bench-press', name: 'Dumbbell Bench Press', classification: 'accessory',
    equipment: [['dumbbells', 'flat-bench']],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Triceps', 'Front Delts'] },
    progression: DOUBLE_8_12,
    qualities: [],
    // Rogue's Movement Demo series, presented by Mark Bell (#2295).
    demo: { url: 'https://www.youtube.com/watch?v=G9nf-QZeYWI', source: 'Rogue Fitness', durationSec: 90 },
  },

  // --- Vertical pull pattern ---
  {
    id: 'chin-up', name: 'Chin-up', classification: 'compound',
    equipment: [['pull-up-bar']],
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isBodyweightComponent: true,
    muscles: { primary: ['Lats'], secondary: ['Biceps', 'Upper Back'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength', 'Strength endurance'],
  },
  {
    id: 'pull-up', name: 'Pull-up', classification: 'compound',
    equipment: [['pull-up-bar']],
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isBodyweightComponent: true,
    muscles: { primary: ['Lats'], secondary: ['Biceps', 'Upper Back'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength', 'Strength endurance'],
    aliases: ['Weighted Pull-ups'], // leangains, rpt
  },
  {
    id: 'lat-pulldown', name: 'Lat Pulldown', classification: 'accessory',
    equipment: [['cable-single'], ['lat-pulldown-machine']],
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Lats'], secondary: ['Biceps'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  // The bar travels up along the torso — a vertical pull by the torso rule above.
  {
    id: 'upright-row', name: 'Upright Row', classification: 'accessory', barbell: true,
    equipment: [['barbell'], ['dumbbells'], ['cable-single']],
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['abduction'], complexity: 'compound' },
    muscles: { primary: ['Side Delts', 'Traps'], secondary: ['Biceps'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },

  // --- Horizontal pull pattern ---
  {
    id: 'barbell-row', name: 'Barbell Row', classification: 'compound', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts', 'Lower Back'] },
    progression: LINEAR_5,
    qualities: ['Maximal strength'],
    // A short demonstration with a standard bar; Rogue's own row video uses an axle bar (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=6FZHJGzMFEc', source: 'Renaissance Periodization', durationSec: 15 },
  },
  {
    id: 'db-row', name: 'Dumbbell Row', classification: 'accessory',
    equipment: [['dumbbells']],
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Lats', 'Upper Back'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
    qualities: ['Unilateral and stability'],
  },
  {
    id: 'cable-row', name: 'Cable Row', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'face-pull', name: 'Face Pull', classification: 'accessory',
    equipment: [['cable-single'], ['bands']],
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['external-rotation'], complexity: 'simple' },
    muscles: { primary: ['Rear Delts'], secondary: ['Upper Back'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },

  // --- Carry pattern ---
  // A loaded carry is a whole-body stabilization task (hence movement-`compound`) with no prime
  // mover driven through a range of motion — the empty `jointActions` is deliberate, not an omission.
  {
    id: 'farmers-carry', name: "Farmer's Carry", classification: 'compound',
    equipment: [['dumbbells'], ['kettlebells']],
    movementProfile: { patterns: ['carry'], jointActions: [], complexity: 'compound' },
    muscles: { primary: ['Forearms', 'Traps'], secondary: ['Core'] },
    progression: MANUAL,
    qualities: ['Grip', 'Isometric strength', 'Strength endurance'],
  },

  // --- Conditioning ---
  // Rope waves and slams (issue #2078). The arms move a rope up and down rather than pressing or
  // pulling a load, so it carries no tag; the shoulders flex and extend, with the elbows and,
  // in a slam, the hips and knees, so it is movement-`compound`. Like the carry, it is measured
  // in time rather than reps at a weight, so it is on `manual`. Muscles: the only study found is
  // Salzgeber's 2019 University of Wisconsin–La Crosse master's thesis (surface muscle activity in
  // 12 men over five 10-second rope exercises; not peer reviewed),
  // https://minds.wisconsin.edu/handle/1793/79402. It measured the anterior deltoid, upper
  // trapezius, a forearm flexor, the abdominals, the lower back, the glutes and a quad; the slam
  // led most of them, and the abdominals, glutes and quad passed 40% of maximum in every exercise
  // but the alternating and single-arm waves. Only its abstract and a summary were read. The waves
  // are shoulder work, so the shoulders lead and the trunk, traps and grip follow; legs aren't
  // listed, since the exercise that works them hardest, the slam, is one style among several.
  {
    id: 'battle-ropes', name: 'Battle Ropes', classification: 'accessory',
    equipment: [['battle-ropes']],
    movementProfile: { patterns: [], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Core', 'Traps', 'Forearms'] },
    progression: MANUAL,
    qualities: [],
  },

  // --- Common accessories ---
  {
    id: 'cable-curl', name: 'Cable Curl', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  // Its own lift, not a Wide grip modification of Cable Curl, so it keeps its own training max
  // (issue #1499). The alias is the RPT-style sheet name a 2026 logbook uses, as `CBL Curls` is
  // for Cable Curl. The profile follows the curl rule: a lone `pull`, elbow flexion, single-joint.
  // Muscles: a supinated curl is biceps-led, with the brachioradialis (Forearms) assisting —
  // Coratella et al. 2023, https://doi.org/10.3390/sports11030064 (supinated grip gave the
  // highest biceps excitation of the grips tested), and Marcolin et al. 2018,
  // https://doi.org/10.7717/peerj.5165 (biceps and brachioradialis in straight-bar curls).
  // Neither study, nor any other primary source found, measures how grip width changes the
  // load a lifter can curl, so the catalog records no ratio to Cable Curl: its training max
  // starts from the lifter's own logged sets. The progression is the accessory heuristic above.
  {
    id: 'wide-grip-cable-curl', name: 'Wide-Grip Cable Curl', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
    qualities: [],
    aliases: ['Wide-Grip CBL Curls'], // Lifting_Logbook_2026
  },
  // A lateral raise abducts the arm; it presses nothing and pulls nothing, so it carries no tag.
  {
    id: 'lateral-raise', name: 'Lateral Raise', classification: 'accessory',
    equipment: [['dumbbells'], ['cable-single'], ['bands']],
    movementProfile: { patterns: [], jointActions: ['abduction'], complexity: 'simple' },
    muscles: { primary: ['Side Delts'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
    aliases: ['Lateral Raises'], // leangains
  },
  // Its own lift, not Lateral Raise on another machine, so it keeps its own training max
  // (issue #2845): a cable loads the arm through the whole raise, where a dumbbell loads it
  // mostly at the top, so the two weights don't compare. The RPT sheets' `C. Lat Raise` and the
  // 5/3/1 template's `Cable Lat Raise` resolve here through DEFAULT_SLOT_MAP. The profile and
  // muscles are Lateral Raise's: the same abduction, done one arm at a time.
  {
    id: 'cable-lateral-raise', name: 'Cable Lateral Raise', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: [], jointActions: ['abduction'], complexity: 'simple' },
    muscles: { primary: ['Side Delts'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  // A curl, like Cable Curl above: a lone `pull` (knee flexion toward the body), no direction.
  {
    id: 'leg-curl', name: 'Leg Curl', classification: 'accessory',
    equipment: [['leg-curl-machine']],
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Hamstrings'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'calf-raise', name: 'Calf Raise', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: [], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Calves'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
    aliases: ['Calf Raises'], // leangains, rpt
  },

  // --- Focus work accessories (issue #1054) ---
  {
    id: 'arnold-press', name: 'Arnold Press', classification: 'accessory',
    equipment: [['dumbbells']],
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension', 'external-rotation', 'internal-rotation'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Side Delts', 'Triceps'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'hammer-curl', name: 'Hammer Curl', classification: 'accessory',
    equipment: [['dumbbells'], ['cable-single']],
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
    qualities: ['Grip'],
  },
  {
    id: 'incline-db-curl', name: 'Incline Dumbbell Curl', classification: 'accessory',
    equipment: [['dumbbells', 'adjustable-bench']],
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  // Chest-down on an incline bench with the arms hanging (issue #1559), the reverse of the
  // Incline Dumbbell Curl's arms-behind position, so it is its own lift with its own training
  // max. The profile follows the curl rule. No primary source tests the spider curl itself;
  // the muscles follow the curl evidence used for Wide-Grip Cable Curl: Marcolin et al. 2018,
  // https://doi.org/10.7717/peerj.5165 (biceps and brachioradialis active in barbell and
  // dumbbell curls). The alias is the LG_Modified sheet's name.
  {
    id: 'spider-curl', name: 'Spider Curl', classification: 'accessory',
    equipment: [['dumbbells', 'adjustable-bench'], ['barbell', 'adjustable-bench']],
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
    qualities: [],
    aliases: ['Spider Curls'],
  },
  // Triceps extensions mirror the curl rule: a lone `push` (the elbow extends away from the
  // body), no direction row.
  {
    id: 'rope-pushdown', name: 'Rope Pushdown', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Triceps'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'overhead-extension', name: 'Overhead Extension', classification: 'accessory',
    equipment: [['dumbbells'], ['cable-single']],
    movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Triceps'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'skull-crusher', name: 'Skull Crusher', classification: 'accessory',
    equipment: [['barbell', 'flat-bench'], ['dumbbells', 'flat-bench']],
    movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Triceps'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'chest-supported-row', name: 'Chest-Supported Row', classification: 'accessory',
    equipment: [['dumbbells', 'adjustable-bench']],
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  // Single-joint shoulder extension: a lone `pull`, like a curl, with no direction row.
  {
    id: 'straight-arm-pulldown', name: 'Straight-Arm Pulldown', classification: 'accessory',
    equipment: [['cable-single'], ['bands']],
    aliases: ['S. Pulldown'], // the owner's sheet abbreviation, in its activation column (#3066)
    movementProfile: { patterns: ['pull'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Lats'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  // A fly adducts the arm across the body; like a raise, it carries no tag.
  {
    id: 'cable-fly', name: 'Cable Fly', classification: 'accessory',
    equipment: [['cable-single']], // one arm at a time on a single stack
    movementProfile: { patterns: [], jointActions: ['adduction'], complexity: 'simple' },
    muscles: { primary: ['Chest'], secondary: ['Front Delts'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'seated-calf-raise', name: 'Seated Calf Raise', classification: 'accessory',
    equipment: [['calf-raise-machine']],
    movementProfile: { patterns: [], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Calves'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'cable-pull-through', name: 'Cable Pull-Through', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: ['hinge'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'cable-crunch', name: 'Cable Crunch', classification: 'accessory',
    equipment: [['cable-single']],
    movementProfile: { patterns: [], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Core'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'hanging-leg-raise', name: 'Hanging Leg Raise', classification: 'accessory',
    equipment: [['pull-up-bar']],
    movementProfile: { patterns: [], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Core'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },

  // --- Strength qualities (issue #2298) ---
  // Lifts the owner chose on 2026-12-13 to train power, isometric and eccentric strength,
  // strength endurance, grip, unilateral strength and rotation. They sit at the end of the
  // catalog, not with their patterns, because catalog order breaks ties between a focus area's
  // default lifts (`defaultFocusPool`), so placing them earlier could change which lifts a new
  // focus block starts with. The rotational lifts come first: Core's default pool had
  // two lifts, so the first Core-primary accessory here becomes its third, and a rep-based cable
  // lift fits that pool's sets-and-reps prescription. Paused, tempo, eccentric-only, hang, pin and
  // deficit variants are lift modifications of the existing lifts, not lifts of their own.
  //
  // The movement tags have no rotation or jump pattern. A rotational lift turns at the hips and
  // trunk, so it carries hip internal and external rotation and no pattern; a jump carries the
  // squat or hinge pattern its takeoff uses. Lifts measured in time or distance are on `manual`,
  // like the carry. Where no primary source measures a lift's muscles, its comment names the
  // catalog lift its muscles follow. The research, with every source, is in the engineering
  // journal at sessions/lifting-logbook/reports/2026-12-13-strength-type-lifts.md.

  // Rotation: the cable is pulled diagonally down across the body, high to low, turning through the
  // hips and trunk: the "chop" of the chop and lift (Voight, Hoogenboom & Cook 2008,
  // https://pmc.ncbi.nlm.nih.gov/articles/PMC2953333/). The low-to-high "lift" is Low-to-High Cable
  // Lift (#2678). No primary source on its muscles was found; the trunk turns the load, so Core
  // leads, and the shoulders and hips that start the turn follow.
  {
    id: 'cable-woodchop', name: 'Cable Woodchop', classification: 'accessory',
    equipment: [['cable-single'], ['bands']],
    movementProfile: { patterns: [], jointActions: ['internal-rotation', 'external-rotation'], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: ['Front Delts', 'Glutes'] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational'],
    aliases: ['Woodchop', 'Cable Chop', 'Cable Woodchopper', 'Woodchopper'],
  },
  // Anti-rotation: standing side-on to the cable, the hands press out from the chest and the trunk
  // resists being turned. The arms press, but the load pulls sideways, so it is no push pattern.
  // No primary source on its muscles was found (Mullane 2020, https://doi.org/10.1519/SSC.0000000000000596,
  // is a technique article, not data).
  {
    id: 'pallof-press', name: 'Pallof Press', classification: 'accessory',
    equipment: [['cable-single'], ['bands']],
    movementProfile: { patterns: [], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational', 'Isometric strength'],
  },
  // One end of a barbell in a corner or landmine, the other end swung side to side at arm's length.
  // Not `barbell`: the lifter holds one end, so the empty bar isn't the load the planner floors at.
  // No primary source on its muscles was found; they follow Cable Woodchop.
  {
    id: 'landmine-rotation', name: 'Landmine Rotation', classification: 'accessory',
    equipment: [['barbell']], // one end of the bar in a landmine, or wedged in a corner
    movementProfile: { patterns: [], jointActions: ['internal-rotation', 'external-rotation'], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: ['Front Delts', 'Glutes'] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational'],
  },
  // A press up and forward along the landmine's arc. The bar travels closer to parallel with the
  // torso than perpendicular, so by the torso rule above it is a vertical push. No primary source
  // on its muscles was found; they follow Overhead Press, with the chest and trunk assisting.
  {
    id: 'landmine-press', name: 'Landmine Press', classification: 'accessory',
    equipment: [['barbell']], // one end of the bar in a landmine, or wedged in a corner
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Triceps', 'Chest', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational'],
  },
  // A medicine ball thrown sideways into a wall. Szymanski et al. 2007,
  // https://doi.org/10.1519/R-18415.1, tested twelve weeks of medicine-ball training in baseball
  // players; it measured no muscles, so they follow Cable Woodchop. On `manual`:
  // a throw is progressed by ball weight and speed, not a planned load.
  {
    id: 'med-ball-rotational-throw', name: 'Medicine Ball Rotational Throw', classification: 'accessory',
    equipment: [['medicine-ball']],
    movementProfile: { patterns: [], jointActions: ['internal-rotation', 'external-rotation'], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: ['Glutes', 'Front Delts'] },
    progression: MANUAL,
    qualities: ['Rotational', 'Power'],
    aliases: ['Med Ball Rotational Throw'],
  },

  // Power. A loaded countermovement jump: Soriano et al. 2015,
  // https://doi.org/10.1007/s40279-015-0341-8, meta-analysed the load that gives peak power in
  // lower-body lifts, the jump squat among them. It is a main
  // power lift on low reps, so role-`compound`, but on `manual`: a linear progression would add load
  // every session and move it away from the light loads it is for. Not `barbell`: it is also
  // done with no bar. No primary source on its muscles was found; they follow Back Squat, with the
  // calves finishing the takeoff.
  {
    id: 'jump-squat', name: 'Jump Squat', classification: 'compound',
    equipment: [[]],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings', 'Calves'] },
    progression: MANUAL,
    qualities: ['Power'],
    aliases: ['Squat Jump'],
  },
  // A standing jump for distance (Markovic 2007, https://doi.org/10.1136/bjsm.2007.035113, on
  // plyometric training). Measured in distance, so `manual`. Muscles follow Jump Squat, with the
  // hips leading a horizontal jump.
  {
    id: 'broad-jump', name: 'Broad Jump', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Quads'], secondary: ['Hamstrings', 'Calves'] },
    progression: MANUAL,
    qualities: ['Power'],
    aliases: ['Standing Long Jump'],
  },
  // A weightlifting pulling derivative: from the hang, the hips extend explosively into a shrug and
  // a jump, with no catch (Suchomel, Comfort & Stone 2015, https://doi.org/10.1007/s40279-015-0314-y).
  // A main power lift on low reps, so role-`compound`, but on `manual` like Jump Squat: it is
  // loaded as a fraction of the clean, not raised every session. Its muscles follow High-pull
  // Snatch, the catalog's other pull without a catch.
  {
    id: 'jump-shrug', name: 'Jump Shrug', classification: 'compound', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Traps'], secondary: ['Quads', 'Upper Back', 'Calves'] },
    progression: MANUAL,
    qualities: ['Power'],
  },
  // A push-up driven hard enough that the hands leave the floor. Bodyweight, progressed by height
  // and variation rather than load, so `manual`. No primary source on its muscles was found; they
  // follow Push-up below.
  {
    id: 'plyometric-push-up', name: 'Plyometric Push-up', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest', 'Triceps'], secondary: ['Front Delts', 'Core'] },
    progression: MANUAL,
    qualities: ['Power'],
    aliases: ['Clap Push-up'],
  },

  // Isometric and eccentric. A maximal pull on a bar pinned at mid-thigh in the rack, held for a few
  // seconds; a training method and a standard test (Comfort et al. 2019,
  // https://doi.org/10.1519/SSC.0000000000000433; Oranchuk et al. 2019,
  // https://doi.org/10.1111/sms.13375). No joint moves, so `jointActions` is empty, as on the carry.
  // Timed, so `manual`. Not `barbell`: the bar is fixed, so there is no load to floor. Its muscles
  // follow Power Clean's pull from that position.
  {
    id: 'isometric-mid-thigh-pull', name: 'Isometric Mid-Thigh Pull', classification: 'accessory',
    equipment: [['barbell', 'rack']], // the bar pinned at mid-thigh height
    movementProfile: { patterns: ['hinge'], jointActions: [], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Quads', 'Hamstrings'], secondary: ['Traps', 'Lower Back', 'Forearms'] },
    progression: MANUAL,
    qualities: ['Isometric strength'],
    aliases: ['IMTP'], // the standard abbreviation in the testing literature
  },
  // Kneeling with the ankles held, the body lowers forward as slowly as the hamstrings allow: an
  // eccentric knee flexion, which an amateur-soccer trial found cut hamstring injuries (van der
  // Horst et al. 2015, https://doi.org/10.1177/0363546515574057). A curl, so a lone `pull` like Leg
  // Curl. Progressed by range and reps rather than load, so `manual`. Muscles follow Leg Curl.
  {
    id: 'nordic-hamstring-curl', name: 'Nordic Hamstring Curl', classification: 'accessory',
    equipment: [[]], // the ankles held by a partner or under anything heavy
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Hamstrings'], secondary: [] },
    progression: MANUAL,
    qualities: ['Eccentric strength'],
    aliases: ['Nordic Curl'],
  },
  // A side plank with the top leg on a bench, the adductors holding the body up: the core exercise
  // of a groin-injury prevention programme (Harøy et al. 2019,
  // https://doi.org/10.1136/bjsports-2017-098937). Timed or counted by side, so `manual`.
  {
    id: 'copenhagen-adduction', name: 'Copenhagen Adduction', classification: 'accessory',
    equipment: [['flat-bench']],
    movementProfile: { patterns: [], jointActions: ['adduction'], complexity: 'simple' },
    muscles: { primary: ['Adductors'], secondary: ['Core'] },
    progression: MANUAL,
    qualities: ['Eccentric strength', 'Isometric strength', 'Unilateral and stability'],
    aliases: ['Copenhagen Plank'],
  },
  // A timed trunk hold. Like the carry, a whole-body stabilization task with no joint moved, so
  // movement-`compound` with empty `jointActions`, and `manual`. No primary source was checked.
  {
    id: 'plank', name: 'Plank', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: [], jointActions: [], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: [] },
    progression: MANUAL,
    qualities: ['Isometric strength'],
  },

  // Strength endurance. A bodyweight horizontal push, usually for high reps (ACSM 2009,
  // https://doi.org/10.1249/MSS.0b013e3181915670, on high-repetition training for local muscular
  // endurance). Not `isBodyweightComponent`: the hands carry only part of body weight, so adding the
  // whole of it to each set would overstate the load. No primary source on its muscles was checked;
  // they follow Bench Press and Dip, with the trunk bracing.
  {
    id: 'push-up', name: 'Push-up', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest', 'Triceps'], secondary: ['Front Delts', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: ['Strength endurance'],
    aliases: ['Push-ups'],
  },
  // Hanging under a bar set low in the rack, the chest pulled to the bar: a bodyweight horizontal
  // pull. Not `isBodyweightComponent`, for the push-up's reason. Muscles follow Cable Row.
  {
    id: 'inverted-row', name: 'Inverted Row', classification: 'accessory',
    equipment: [['barbell', 'rack']], // under a bar set low in the rack
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
    qualities: ['Strength endurance'],
  },

  // Grip. A timed hang from the chin-up bar. Grip strength predicts all-cause mortality (Leong et
  // al. 2015, https://doi.org/10.1016/S0140-6736(14)62000-6), though that study tested no grip
  // training. No joint moves, so `jointActions` is empty; timed, so `manual`.
  {
    id: 'dead-hang', name: 'Dead Hang', classification: 'accessory',
    equipment: [['pull-up-bar']],
    movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
    muscles: { primary: ['Forearms'], secondary: ['Lats'] },
    progression: MANUAL,
    qualities: ['Grip', 'Isometric strength'],
  },
  // A barbell on the rack pins at deadlift lockout, held for time, usually above the lifter's
  // deadlift max. A static hold with no joint moved; timed, so `manual`. No primary source was
  // found; the muscles follow Farmer's Carry.
  {
    id: 'barbell-hold', name: 'Barbell Hold', classification: 'accessory', barbell: true,
    equipment: [['barbell']],
    movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
    muscles: { primary: ['Forearms'], secondary: ['Traps'] },
    progression: MANUAL,
    qualities: ['Grip', 'Isometric strength'],
    aliases: ['Rack Hold'],
  },

  // Unilateral and stability. The rear foot on a bench, a dumbbell in each hand: a single-leg squat
  // pattern. Mausehund et al. 2019, https://doi.org/10.1519/JSC.0000000000002617, measured muscle
  // activity in it, but only its abstract was read, so the muscles follow Reverse Lunge with the
  // adductors added. Speirs et al. 2016, https://doi.org/10.1519/JSC.0000000000001096, compared
  // training with it against the back squat for strength, sprints and agility.
  {
    id: 'bulgarian-split-squat', name: 'Bulgarian Split Squat', classification: 'accessory',
    equipment: [['flat-bench']], // the rear foot on the bench
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings', 'Adductors'] },
    progression: DOUBLE_8_12,
    qualities: ['Unilateral and stability'],
    aliases: ['Rear-Foot-Elevated Split Squat'],
  },
  // A Romanian deadlift on one leg, with a dumbbell. Its muscles follow Romanian Deadlift, with the
  // trunk resisting the twist; no primary source was checked.
  {
    id: 'single-leg-rdl', name: 'Single-Leg Romanian Deadlift', classification: 'accessory',
    equipment: [[]],
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Hamstrings', 'Glutes'], secondary: ['Lower Back', 'Core'] },
    progression: DOUBLE_8_12,
    qualities: ['Unilateral and stability'],
    aliases: ['Single-Leg RDL'],
  },
  // A carry with one dumbbell on one side: the trunk resists bending toward it. Carry pattern and
  // empty `jointActions` like Farmer's Carry, whose muscles it follows with the trunk leading.
  {
    id: 'suitcase-carry', name: 'Suitcase Carry', classification: 'accessory',
    equipment: [['dumbbells'], ['kettlebells'], ['barbell']], // a barbell held at its middle
    movementProfile: { patterns: ['carry'], jointActions: [], complexity: 'compound' },
    muscles: { primary: ['Core', 'Forearms'], secondary: ['Traps'] },
    progression: MANUAL,
    qualities: ['Unilateral and stability', 'Grip', 'Isometric strength'],
  },

  // --- Forearm accessories (issue #2273) ---
  // The Forearms focus area's default pool. Every other Forearms-primary accessory is timed (Dead
  // Hang, Barbell Hold, Suitcase Carry), which a pool's sets-and-reps prescription can't use, so
  // these two rep-based lifts give the area its pool. At the end of the catalog, like #2298's, so no
  // other area's default pool shifts. A dumbbell or barbell curled at the wrist with the forearm
  // resting on the thigh or a bench: palms up flexes the wrist (the forearm flexors), palms down
  // extends it (the extensors). No primary source on their muscles was checked; they follow the
  // joint each one moves, like Leg Curl and Calf Raise.
  {
    id: 'wrist-curl', name: 'Wrist Curl', classification: 'accessory',
    equipment: [['dumbbells'], ['barbell']], // the forearm rests on the thigh, so no bench needed
    movementProfile: { patterns: [], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Forearms'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },
  {
    id: 'reverse-wrist-curl', name: 'Reverse Wrist Curl', classification: 'accessory',
    equipment: [['dumbbells'], ['barbell']],
    movementProfile: { patterns: [], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Forearms'], secondary: [] },
    progression: DOUBLE_8_12,
    qualities: [],
  },

  // --- Rotational lifts for sport-specific focus (issue #2678) ---
  // Asked for by the owner on 2026-12-21 for the rotational strength and power focus (#2674). At
  // the end of the catalog, like #2298's and #2273's, so no focus area's or quality's default pool
  // shifts. Cable Woodchopper is Cable Woodchop's alias, not a lift of its own.
  //
  // The "lift" of the chop and lift: the cable runs from low on one side to high across the body,
  // the reverse of Cable Woodchop (Voight, Hoogenboom & Cook 2008,
  // https://pmc.ncbi.nlm.nih.gov/articles/PMC2953333/, who describe both patterns; Palmer & Uhl 2011,
  // https://pmc.ncbi.nlm.nih.gov/articles/PMC3070502/, found their power output reliable to test).
  // Neither measured muscles, so they follow Cable Woodchop.
  {
    id: 'low-to-high-cable-lift', name: 'Low-to-High Cable Lift', classification: 'accessory',
    equipment: [['cable-single'], ['bands']],
    movementProfile: { patterns: [], jointActions: ['internal-rotation', 'external-rotation'], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: ['Front Delts', 'Glutes'] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational'],
    aliases: ['Cable Lift', 'Low-to-High Woodchop', 'Low-to-High Cable Woodchop'],
  },
  // A landmine press driven by turning the hips and trunk: the bar starts at the shoulder with the
  // body turned toward it, and the lifter pivots on the back foot as the arm presses up and across.
  // It presses, so it keeps Landmine Press's vertical push, and it turns, so it adds the rotation.
  // No primary source on its muscles was found; they follow Landmine Press with the trunk turning
  // the load beside the shoulder, and the hips that start the turn. Not tagged `Power`: no source
  // was found measuring it as a power lift, and it is planned on double progression like the press.
  {
    id: 'landmine-rotational-press', name: 'Landmine Rotational Press', classification: 'accessory',
    equipment: [['barbell']], // one end of the bar in a landmine, or wedged in a corner
    movementProfile: {
      patterns: ['push', 'vertical'],
      jointActions: ['flexion', 'extension', 'internal-rotation', 'external-rotation'],
      complexity: 'compound',
    },
    muscles: { primary: ['Front Delts', 'Core'], secondary: ['Triceps', 'Chest', 'Glutes'] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational'],
    aliases: ['Landmine Rotational Push Press', 'Rotational Landmine Press'],
  },
  // Standing side-on to the landmine, the bar's end held at the chest in both hands and pressed
  // straight out, while the trunk resists the bar pulling it round: Pallof Press on a landmine.
  // Like Pallof Press, the load pulls sideways, so it is no push pattern. No primary source on its
  // muscles was found; they follow Pallof Press, with the shoulders and triceps holding the bar out.
  {
    id: 'landmine-anti-rotation-press', name: 'Landmine Anti-Rotation Press', classification: 'accessory',
    equipment: [['barbell']], // one end of the bar in a landmine, or wedged in a corner
    movementProfile: { patterns: [], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Core'], secondary: ['Front Delts', 'Triceps'] },
    progression: DOUBLE_8_12,
    qualities: ['Rotational', 'Isometric strength'],
    aliases: ['Landmine Pallof Press'],
  },
];
