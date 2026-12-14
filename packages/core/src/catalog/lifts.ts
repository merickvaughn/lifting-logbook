import { Lift, LiftDemo, MuscleTargets, ProgressionType } from '@lifting-logbook/types';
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
 *   - barbell: set on a lift loaded on a barbell, which the planner never plans below the empty
 *     bar (issue #2094). Absent on dumbbell, cable, machine and bodyweight lifts, and on lifts
 *     done with either a bar or another implement (Skull Crusher).
 *   - demo: a short how-to video the workout links to (issue #2284). Absent means the app
 *     links a YouTube search for the lift's form instead. See {@link CatalogLift.demo}.
 */
export interface CatalogLift extends Lift {
  muscles: MuscleTargets;
  aliases?: readonly string[];
  progression: CatalogProgression;
  barbell?: true;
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
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Adductors', 'Lower Back'] },
    progression: LINEAR_5,
    // Rogue's Movement Demo series, presented by Matt Chan (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=x0tjZRfF3Wg', source: 'Rogue Fitness', durationSec: 43 },
  },
  {
    id: 'front-squat', name: 'Front Squat', classification: 'compound', barbell: true,
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads'], secondary: ['Glutes', 'Upper Back', 'Core'] },
    progression: LINEAR_5,
  },
  {
    id: 'goblet-squat', name: 'Goblet Squat', classification: 'accessory',
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads'], secondary: ['Glutes', 'Core'] },
    progression: DOUBLE_8_12,
  },
  // A single-leg squat pattern (issue #1559): the lead knee and hip flex and extend, so it is
  // movement-`compound` and, like Goblet Squat, role-`accessory`. Muscles: Hoogenboom et al.
  // 2024, https://doi.org/10.3390/app142411480 (bodyweight reverse lunge, EMG: rectus femoris
  // highest in the lead limb, gluteus medius and maximus in the rear limb, biceps femoris
  // lower). It loaded no bar and measured no adductors, so Adductors aren't listed. The
  // progression is the accessory heuristic above.
  {
    id: 'reverse-lunge', name: 'Reverse Lunge', classification: 'accessory',
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
  },
  // The forward lunge with a dumbbell in each hand, alternating legs, which the built-in 10×10
  // program plans (issue #1824). Its own lift, not Reverse Lunge: the lead leg steps forward and
  // brakes the body's travel. Its profile, muscles and role follow Reverse Lunge, the same
  // single-leg squat pattern.
  {
    id: 'dumbbell-lunge', name: 'Dumbbell Lunge', classification: 'accessory',
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
  },

  // --- Hip hinge pattern ---
  {
    id: 'deadlift', name: 'Deadlift', classification: 'compound', barbell: true,
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Lower Back'], secondary: ['Quads', 'Traps', 'Upper Back', 'Forearms'] },
    progression: LINEAR_5,
    // Rogue's Movement Demo series, presented by Mark Bell (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=1nvAUJVmFZY', source: 'Rogue Fitness', durationSec: 73 },
  },
  {
    id: 'romanian-deadlift', name: 'Romanian Deadlift', classification: 'compound', barbell: true,
    aliases: ['RDL'], // the usual abbreviation (#2137)
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Hamstrings', 'Glutes'], secondary: ['Lower Back'] },
    progression: LINEAR_5,
  },
  // A good morning hinges at the hip with the bar on the back, as an RDL does with the bar in the
  // hands, so it takes the RDL's profile and muscles. It's role-`accessory`: programs use it to
  // build the hinge, not as a main lift (issue #1555).
  {
    id: 'good-morning', name: 'Good Morning', classification: 'accessory', barbell: true,
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Hamstrings', 'Glutes'], secondary: ['Lower Back', 'Core'] },
    progression: DOUBLE_8_12,
  },
  // A power clean starts as a deadlift and finishes with a shrug and a catch at the shoulders, so it
  // is a hinge with the deadlift's prime movers and the traps added. Starting Strength programs it
  // as a main lift on sets of 5 or fewer, so it is role-`compound` on the compound default (#1555).
  {
    id: 'power-clean', name: 'Power Clean', classification: 'compound', barbell: true,
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Quads'], secondary: ['Traps', 'Upper Back', 'Lower Back', 'Calves'] },
    progression: LINEAR_5,
  },
  // A clean and press cleans the bar to the shoulders and then presses it overhead (issue #2117),
  // so it carries the clean's hinge and the press's vertical push. No primary source found
  // measures muscle activity during the clean and press itself, so its muscles join Power Clean's
  // and Overhead Press's. Like both of them it is a main lift on low reps, so it is
  // role-`compound` on the compound default. The aliases are how lifters write it.
  {
    id: 'clean-and-press', name: 'Clean and Press', classification: 'compound',
    movementProfile: { patterns: ['hinge', 'push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Quads', 'Front Delts'], secondary: ['Traps', 'Upper Back', 'Triceps', 'Side Delts', 'Lower Back', 'Calves'] },
    progression: LINEAR_5,
    aliases: ['Clean & Press', 'Barbell Clean and Press'],
  },
  // A high-pull snatch takes a snatch-grip bar from the floor or the hang to chest height with a
  // full hip extension and a shrug, without the catch: a hinge with the traps and delts finishing
  // the pull. Javorek's Barbell Complex 1 programs it for sets of 6 (#2058), so it is an accessory
  // on the double-progression default.
  {
    id: 'high-pull-snatch', name: 'High-pull Snatch', classification: 'accessory', barbell: true,
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings', 'Traps'], secondary: ['Quads', 'Upper Back', 'Side Delts', 'Lower Back', 'Calves'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'hip-thrust', name: 'Hip Thrust', classification: 'accessory', barbell: true,
    movementProfile: { patterns: ['hinge'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'kb-swing', name: 'Kettlebell Swing', classification: 'accessory',
    movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Glutes', 'Hamstrings'], secondary: ['Lower Back', 'Core'] },
    progression: DOUBLE_8_12,
  },

  // --- Vertical push pattern ---
  {
    id: 'overhead-press', name: 'Overhead Press', classification: 'compound', barbell: true,
    aliases: ['OHP'], // the usual abbreviation (#2137)
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Triceps', 'Side Delts'] },
    progression: LINEAR_5,
    // Rogue's Movement Demo series ("The Shoulder Press"), presented by Matt Chan (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=VF-YjKlhph0', source: 'Rogue Fitness', durationSec: 45 },
  },
  {
    id: 'push-press', name: 'Push Press', classification: 'compound', barbell: true,
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Triceps', 'Side Delts', 'Quads'] },
    progression: LINEAR_5,
  },
  // A front squat driven straight into an overhead press, in one movement (issue #2078), so it
  // carries the squat tag and the vertical push. No primary source found measures muscle activity
  // during the thruster itself, so its muscles join Front Squat's and Push Press's: quads and
  // front delts lead. Programs use it for conditioning and higher reps rather than as a main
  // strength lift, so it is role-`accessory` on the accessory default. The alias is the name with
  // its implement, as lifters write it.
  {
    id: 'thruster', name: 'Thruster', classification: 'accessory', barbell: true,
    movementProfile: { patterns: ['squat', 'push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Quads', 'Front Delts'], secondary: ['Glutes', 'Triceps', 'Side Delts', 'Upper Back', 'Core'] },
    progression: DOUBLE_8_12,
    aliases: ['Barbell Thruster'],
  },
  // A dip drives the hands down along the torso — a vertical push by the torso rule above,
  // even though its chest emphasis gets it filed with bench pressing in some programs.
  // The chest emphasis lives in `muscles`, where it belongs.
  {
    id: 'dip', name: 'Dip', classification: 'compound',
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isBodyweightComponent: true,
    muscles: { primary: ['Chest', 'Triceps'], secondary: ['Front Delts'] },
    progression: LINEAR_5,
  },

  // --- Horizontal push pattern ---
  {
    id: 'bench-press', name: 'Bench Press', classification: 'compound', barbell: true,
    aliases: ['Flat Bench Press'],
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Triceps', 'Front Delts'] },
    progression: LINEAR_5,
    // Rogue's Movement Demo series, presented by Mark Bell (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=wzq57DB5Ppg', source: 'Rogue Fitness', durationSec: 77 },
  },
  {
    id: 'incline-bench-press', name: 'Incline Bench Press', classification: 'compound', barbell: true,
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Front Delts', 'Triceps'] },
    progression: LINEAR_5,
    aliases: ['Incline Bench P.'], // LG_Modified sheet, as `Bench P.` is for Bench Press (#1559)
  },
  {
    id: 'incline-db-press', name: 'Incline Dumbbell Press', classification: 'accessory',
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Front Delts', 'Triceps'] },
    progression: DOUBLE_8_12,
    aliases: ['Incline DB Press'], // leangains
  },
  // The flat-bench dumbbell press, which the built-in 10×10 program plans (issue #1824). Its
  // profile, muscles and role follow Incline Dumbbell Press, the same press on a flat bench.
  {
    id: 'dumbbell-bench-press', name: 'Dumbbell Bench Press', classification: 'accessory',
    movementProfile: { patterns: ['push', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Chest'], secondary: ['Triceps', 'Front Delts'] },
    progression: DOUBLE_8_12,
  },

  // --- Vertical pull pattern ---
  {
    id: 'chin-up', name: 'Chin-up', classification: 'compound',
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isBodyweightComponent: true,
    muscles: { primary: ['Lats'], secondary: ['Biceps', 'Upper Back'] },
    progression: LINEAR_5,
  },
  {
    id: 'pull-up', name: 'Pull-up', classification: 'compound',
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isBodyweightComponent: true,
    muscles: { primary: ['Lats'], secondary: ['Biceps', 'Upper Back'] },
    progression: LINEAR_5,
    aliases: ['Weighted Pull-ups'], // leangains, rpt
  },
  {
    id: 'lat-pulldown', name: 'Lat Pulldown', classification: 'accessory',
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Lats'], secondary: ['Biceps'] },
    progression: DOUBLE_8_12,
  },
  // The bar travels up along the torso — a vertical pull by the torso rule above.
  {
    id: 'upright-row', name: 'Upright Row', classification: 'accessory', barbell: true,
    movementProfile: { patterns: ['pull', 'vertical'], jointActions: ['abduction'], complexity: 'compound' },
    muscles: { primary: ['Side Delts', 'Traps'], secondary: ['Biceps'] },
    progression: DOUBLE_8_12,
  },

  // --- Horizontal pull pattern ---
  {
    id: 'barbell-row', name: 'Barbell Row', classification: 'compound', barbell: true,
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts', 'Lower Back'] },
    progression: LINEAR_5,
    // A short demonstration with a standard bar; Rogue's own row video uses an axle bar (#2291).
    demo: { url: 'https://www.youtube.com/watch?v=6FZHJGzMFEc', source: 'Renaissance Periodization', durationSec: 15 },
  },
  {
    id: 'db-row', name: 'Dumbbell Row', classification: 'accessory',
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Lats', 'Upper Back'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'cable-row', name: 'Cable Row', classification: 'accessory',
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'face-pull', name: 'Face Pull', classification: 'accessory',
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['external-rotation'], complexity: 'simple' },
    muscles: { primary: ['Rear Delts'], secondary: ['Upper Back'] },
    progression: DOUBLE_8_12,
  },

  // --- Carry pattern ---
  // A loaded carry is a whole-body stabilization task (hence movement-`compound`) with no prime
  // mover driven through a range of motion — the empty `jointActions` is deliberate, not an omission.
  {
    id: 'farmers-carry', name: "Farmer's Carry", classification: 'compound',
    movementProfile: { patterns: ['carry'], jointActions: [], complexity: 'compound' },
    muscles: { primary: ['Forearms', 'Traps'], secondary: ['Core'] },
    progression: MANUAL,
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
    movementProfile: { patterns: [], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Core', 'Traps', 'Forearms'] },
    progression: MANUAL,
  },

  // --- Common accessories ---
  {
    id: 'cable-curl', name: 'Cable Curl', classification: 'accessory',
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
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
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
    aliases: ['Wide-Grip CBL Curls'], // Lifting_Logbook_2026
  },
  // A lateral raise abducts the arm; it presses nothing and pulls nothing, so it carries no tag.
  {
    id: 'lateral-raise', name: 'Lateral Raise', classification: 'accessory',
    movementProfile: { patterns: [], jointActions: ['abduction'], complexity: 'simple' },
    muscles: { primary: ['Side Delts'], secondary: [] },
    progression: DOUBLE_8_12,
    aliases: ['Lateral Raises'], // leangains
  },
  // A curl, like Cable Curl above: a lone `pull` (knee flexion toward the body), no direction.
  {
    id: 'leg-curl', name: 'Leg Curl', classification: 'accessory',
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Hamstrings'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'calf-raise', name: 'Calf Raise', classification: 'accessory',
    movementProfile: { patterns: [], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Calves'], secondary: [] },
    progression: DOUBLE_8_12,
    aliases: ['Calf Raises'], // leangains, rpt
  },

  // --- Focus work accessories (issue #1054) ---
  {
    id: 'arnold-press', name: 'Arnold Press', classification: 'accessory',
    movementProfile: { patterns: ['push', 'vertical'], jointActions: ['flexion', 'extension', 'external-rotation', 'internal-rotation'], complexity: 'compound' },
    muscles: { primary: ['Front Delts'], secondary: ['Side Delts', 'Triceps'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'hammer-curl', name: 'Hammer Curl', classification: 'accessory',
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'incline-db-curl', name: 'Incline Dumbbell Curl', classification: 'accessory',
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  // Chest-down on an incline bench with the arms hanging (issue #1559), the reverse of the
  // Incline Dumbbell Curl's arms-behind position, so it is its own lift with its own training
  // max. The profile follows the curl rule. No primary source tests the spider curl itself;
  // the muscles follow the curl evidence used for Wide-Grip Cable Curl: Marcolin et al. 2018,
  // https://doi.org/10.7717/peerj.5165 (biceps and brachioradialis active in barbell and
  // dumbbell curls). The alias is the LG_Modified sheet's name.
  {
    id: 'spider-curl', name: 'Spider Curl', classification: 'accessory',
    movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Biceps'], secondary: ['Forearms'] },
    progression: DOUBLE_8_12,
    aliases: ['Spider Curls'],
  },
  // Triceps extensions mirror the curl rule: a lone `push` (the elbow extends away from the
  // body), no direction row.
  {
    id: 'rope-pushdown', name: 'Rope Pushdown', classification: 'accessory',
    movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Triceps'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'overhead-extension', name: 'Overhead Extension', classification: 'accessory',
    movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Triceps'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'skull-crusher', name: 'Skull Crusher', classification: 'accessory',
    movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Triceps'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'chest-supported-row', name: 'Chest-Supported Row', classification: 'accessory',
    movementProfile: { patterns: ['pull', 'horizontal'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    muscles: { primary: ['Upper Back', 'Lats'], secondary: ['Biceps', 'Rear Delts'] },
    progression: DOUBLE_8_12,
  },
  // Single-joint shoulder extension: a lone `pull`, like a curl, with no direction row.
  {
    id: 'straight-arm-pulldown', name: 'Straight-Arm Pulldown', classification: 'accessory',
    movementProfile: { patterns: ['pull'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Lats'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  // A fly adducts the arm across the body; like a raise, it carries no tag.
  {
    id: 'cable-fly', name: 'Cable Fly', classification: 'accessory',
    movementProfile: { patterns: [], jointActions: ['adduction'], complexity: 'simple' },
    muscles: { primary: ['Chest'], secondary: ['Front Delts'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'seated-calf-raise', name: 'Seated Calf Raise', classification: 'accessory',
    movementProfile: { patterns: [], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Calves'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'cable-pull-through', name: 'Cable Pull-Through', classification: 'accessory',
    movementProfile: { patterns: ['hinge'], jointActions: ['extension'], complexity: 'simple' },
    muscles: { primary: ['Glutes'], secondary: ['Hamstrings'] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'cable-crunch', name: 'Cable Crunch', classification: 'accessory',
    movementProfile: { patterns: [], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Core'], secondary: [] },
    progression: DOUBLE_8_12,
  },
  {
    id: 'hanging-leg-raise', name: 'Hanging Leg Raise', classification: 'accessory',
    movementProfile: { patterns: [], jointActions: ['flexion'], complexity: 'simple' },
    muscles: { primary: ['Core'], secondary: [] },
    progression: DOUBLE_8_12,
  },
];
