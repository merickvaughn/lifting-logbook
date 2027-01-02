/**
 * The in-app glossary (`/glossary`): one source for the page and for every
 * {@link GlossaryLink} that points into it. Each term's `id` is its anchor on the
 * page, and {@link GlossaryTermId} is derived from this data, so a link to a term
 * that does not exist fails to compile.
 *
 * Lifting vocabulary is overloaded — "cycle" alone means three different spans of
 * time depending on who is talking — so terms carry their other common meanings
 * alongside the one this app uses. The developer-facing version, with sources,
 * is `docs/glossary.md`; keep the two in step.
 */

import { FOCUS_AREAS, STRENGTH_QUALITIES } from '@lifting-logbook/types/values';
import type { StrengthQuality } from '@lifting-logbook/types';
import { DELOAD_REDUCE_RULE } from './focusSetup';

export interface GlossaryTerm {
  /** Anchor id on the glossary page; `GlossaryLink` targets it. */
  readonly id: string;
  readonly term: string;
  /** Other names for the same thing, as this app uses it. */
  readonly aka?: readonly string[];
  readonly definition: string;
  /** The kinds the term covers, when it names a set of them, listed under the definition. */
  readonly kinds?: readonly { readonly name: string; readonly meaning: string }[];
  /** What the word means elsewhere — other programs, coaches, sport science. */
  readonly otherMeanings?: readonly string[];
}

export interface GlossarySection {
  readonly id: string;
  readonly title: string;
  readonly intro?: string;
  readonly terms: readonly GlossaryTerm[];
}

/** What each strength quality means, in plain words. Sources: docs/glossary.md. */
const STRENGTH_QUALITY_MEANINGS: Readonly<Record<StrengthQuality, string>> = {
  'Maximal strength': 'The most force you can produce, as in a 1–5 rep max.',
  Power: 'Force at speed: a heavy load moved fast, or a light one moved very fast.',
  'Isometric strength': 'Force against a load that doesn’t move.',
  'Eccentric strength': 'Force while lowering a load, as on the way down in a squat.',
  'Strength endurance': 'Repeating a moderate effort, in high reps or long sets.',
  Grip: 'Holding on to a load, or hanging from a bar.',
  'Unilateral and stability': 'Working one arm or leg at a time, and holding the rest of your body steady while you do.',
  Rotational: 'Turning your body fast, and resisting being twisted.',
};

export const GLOSSARY = [
  {
    id: 'time-structure',
    title: 'How training time is organized',
    intro:
      'From largest to smallest: a macrocycle is made of mesocycles, a mesocycle is made of weeks (microcycles), and a week is made of workouts.',
    terms: [
      {
        id: 'macrocycle',
        term: 'Macrocycle',
        aka: ['Program run'],
        definition:
          'One complete run through a program, start to finish — 12 weeks for 5/3/1 here. The dashboard shows your current macrocycle. Start the next one from the dashboard: it recalculates your training maxes from the sets you logged.',
        otherMeanings: [
          'In sport science a macrocycle is usually a whole season or year of training, often built toward a competition.',
          'Lifters often say "cycle" for this, but just as often for a much shorter block — see Cycle below.',
        ],
      },
      {
        id: 'mesocycle',
        term: 'Mesocycle',
        aka: ['Block'],
        definition:
          'A block of weeks that repeats as a unit inside a macrocycle. 5/3/1 here uses 3-week mesocycles — a 5s week, a 3s week and a 5/3/1 week — four of them per macrocycle. Leangains and RPT repeat a single week, so they have no separate blocks.',
        otherMeanings: [
          'In sport science a mesocycle is usually 3–6 weeks aimed at one goal, such as building volume or peaking.',
          'Jim Wendler calls the 5/3/1 block a "cycle" (four weeks, counting a deload week). Juggernaut calls its blocks "waves".',
        ],
      },
      {
        id: 'microcycle',
        term: 'Microcycle',
        aka: ['Week'],
        definition:
          'The smallest repeating pattern of workouts — in this app, one training week. The dashboard lists them as Week 1, Week 2 and so on.',
        otherMeanings: [
          'Some coaches build microcycles that are not seven days long, such as a 9-day rotation.',
        ],
      },
      {
        id: 'workout',
        term: 'Workout',
        aka: ['Session'],
        definition:
          'One training day\'s lifts. Workouts are numbered in order across the macrocycle (Workout 1, Workout 2, …). Your schedule only decides which calendar day each one lands on.',
      },
      {
        id: 'non-cycle-workout',
        term: 'Non-cycle workout',
        definition:
          'A workout done outside any program, such as a session on vacation. You pick the lifts as you go. Its sets stay in your history whichever program you switch to and count toward personal records. They change your program\'s training max for a lift only if you say yes when you finish the workout.',
      },
      {
        id: 'deload',
        term: 'Deload',
        definition:
          `A planned lighter week to recover from accumulated fatigue. Of the built-in programs in this app, only 5/3/1 Boring But Big schedules one, every fourth week. Each focus block chooses what a deload week does to its work: no change; ${DELOAD_REDUCE_RULE}; or none.`,
        otherMeanings: [
          'The original 5/3/1 makes every fourth week a deload. Many programs deload every 4–6 weeks.',
        ],
      },
      {
        id: 'test-week',
        term: 'Test week',
        definition:
          'A week of heavy sets used to find your training maxes, offered when you set up the app.',
      },
    ],
  },
  {
    id: 'programming',
    title: 'Weights and sets',
    terms: [
      {
        id: 'lift',
        term: 'Lift',
        definition:
          'A named movement you train and log, such as Back Squat, Bench Press or Face Pull, either built in or one you create. Every movement is a lift here, accessories included.',
        otherMeanings: [
          'Other apps and most training writing call it an exercise; the two words mean the same thing.',
          'In powerlifting, "the lifts" means only the squat, bench press and deadlift.',
        ],
      },
      {
        id: 'complex',
        term: 'Complex',
        definition:
          'A run of lifts done back to back with one bar and one weight, such as a Bear. Its weight comes from the lowest training max among its lifts.',
        otherMeanings: [
          'Some coaches also call a single lift done for several rep schemes in a row a complex; here it always means several lifts with one bar.',
        ],
      },
      {
        id: 'superset',
        term: 'Superset and circuit',
        definition:
          'Superset — two lifts done in turn, a set of one then a set of the other, round by round. Circuit — the same with three or more lifts. Unlike a complex, each lift keeps its own weight.',
      },
      {
        id: 'proposed-addition',
        term: 'Proposed addition',
        definition:
          'A lift you might add to a program later, kept in a list of your own apart from any program’s plan. It can name a program and a day it would go on, and a note. Nothing you train or count reads it until you promote it into a program.',
      },
      {
        id: 'training-max',
        term: 'Training max',
        aka: ['TM'],
        definition:
          'The working number every percentage in your program is calculated from — typically 85–90% of your one-rep max, so it sits below your true max by design.',
      },
      {
        id: 'one-rep-max',
        term: 'One-rep max',
        aka: ['1RM'],
        definition:
          'The heaviest weight you can manage for a single rep of a given lift. Setup can estimate it from a heavier set of several reps using the Brzycki formula.',
      },
      {
        id: 'rep-max',
        term: 'Rep max',
        aka: ['RM'],
        definition:
          'The heaviest weight you can manage for a given number of reps of a lift, so your 5-rep max (5RM) is the most you can lift for 5. The rep max calculator on the workout and training max screens estimates these from one set using the Brzycki formula. It only calculates: it saves nothing and changes no training max.',
      },
      {
        id: 'amrap',
        term: 'AMRAP',
        definition:
          '"As many reps as possible." Don’t stop at the target on this set: keep going until you can’t do another rep with good form. Reaching the target can raise your training max, the number your program works out its weights from. The AMRAP set is the lift’s heaviest working set (a set after the warm-ups). When all the working sets use the same weight, it is the last working set.',
      },
      {
        id: 'personal-record',
        term: 'Personal record',
        aka: ['PR'],
        definition: 'Your best logged result for a lift — the heaviest weight, the most reps, or the highest training max.',
      },
      {
        id: 'brzycki-formula',
        term: 'Brzycki formula',
        definition:
          'One-rep max ≈ weight × 36 ÷ (37 − reps). Reasonably accurate for sets of 1–10 reps.',
      },
      {
        id: 'bodyweight-component',
        term: 'Bodyweight component',
        definition:
          'A lift where your body weight is part of the load, such as chin-ups or dips. Logging a workout with one asks for your current body weight.',
      },
      {
        id: 'equipment',
        term: 'Equipment',
        definition:
          'What you have to train with, such as a rack, a cable or dumbbells. You choose it in Settings → Equipment: either you have everything, which is how the app starts, or only what you tick. Having more than an item covers it too: an adjustable bench is also a flat bench, and a dual cable is also a single one. You can do a lift if you have everything for at least one way of doing it, and a lift that needs no equipment is always one you can do.',
      },
    ],
  },
  {
    id: 'other-meanings',
    title: 'Words you will see used differently',
    intro:
      'Program write-ups, coaches and forums use these words loosely. Here is what each can mean, and what this app calls it.',
    terms: [
      {
        id: 'cycle',
        term: 'Cycle',
        definition:
          'This app avoids the bare word because it has at least three meanings. It says macrocycle for a whole program run and mesocycle for a block.',
        otherMeanings: [
          'One block of a program: in 5/3/1, three work weeks plus a deload, about four weeks. This is a mesocycle here.',
          'A whole program run, as in "a 13-week Smolov cycle" or "one 16-week Juggernaut cycle". This is a macrocycle here.',
          'A verb: to cycle through exercises or rotate variations.',
        ],
      },
      {
        id: 'wave',
        term: 'Wave',
        definition: 'Usually a block of weeks — a mesocycle in this app.',
        otherMeanings: [
          'A loading pattern repeated across weeks, like Juggernaut\'s 10s, 8s, 5s and 3s waves.',
          '"Wave loading" within a single workout: the weight climbs over a few sets, drops back, and climbs again.',
        ],
      },
      {
        id: 'block',
        term: 'Block',
        definition: 'The same thing as a mesocycle, the name this app uses.',
        otherMeanings: [
          '"Block periodization" strings together short blocks that each train one quality, such as volume, then intensity, then peaking.',
        ],
      },
      {
        id: 'focus-block',
        term: 'Focus block',
        definition: `Extra accessory work for one muscle area — ${FOCUS_AREAS.slice(0, -1).join(', ')} or ${FOCUS_AREAS[FOCUS_AREAS.length - 1]} — or one strength quality, such as ${STRENGTH_QUALITIES[0]} or ${STRENGTH_QUALITIES[1]}, over a month, a quarter or a macrocycle, added to every workout on a timeline separate from your program. Set them up on the Focus work page: Programs → Focus work on the web, More → Focus work on the phone.`,
        otherMeanings: [
          'Not a block in the mesocycle sense above. This app always says "focus block" in full, never just "block".',
        ],
      },
      {
        id: 'training-phase',
        term: 'Training phase',
        aka: ['Phase'],
        definition:
          'What your training is aimed at over a stretch of dates: Hypertrophy, Strength, Power (plyometric), Peaking or Maintenance, which holds strength and size on reduced training. It is yours, not a program’s, and can span one mesocycle, several, or a program change. Stretches never overlap, and a date can have none.',
        otherMeanings: [
          'Bompa also calls the preparatory, competitive and transition parts of a yearly plan phases.',
        ],
      },
      {
        id: 'strength-quality',
        term: 'Strength quality',
        definition: 'One kind of strength a lift can train. A lift can train several, or none of these. It is not a training phase, though both use the words Strength and Power: a phase says what a stretch of dates is for, a quality says what a lift trains.',
        kinds: STRENGTH_QUALITIES.map((name) => ({ name, meaning: STRENGTH_QUALITY_MEANINGS[name] })),
        otherMeanings: [
          'Coaches divide strength in other ways too: "strength-speed" and "speed-strength" are both Power here, and "relative strength" is maximal strength for your body weight.',
        ],
      },
      {
        id: 'diet-phase',
        term: 'Diet phase',
        definition:
          'What your diet is for over a stretch of dates: Cut, Bulk, Recomp or Maintenance. It records only that word, with no calories or foods, as context for reading your training. It is kept apart from the training phase, so a date can have one of each.',
      },
    ],
  },
] as const satisfies readonly GlossarySection[];

export type GlossaryTermId = (typeof GLOSSARY)[number]['terms'][number]['id'];

/** Every glossary term, flattened, for lookups by id. */
export const GLOSSARY_TERMS: readonly GlossaryTerm[] = GLOSSARY.flatMap(
  (s): readonly GlossaryTerm[] => s.terms,
);

export function glossaryTerm(id: GlossaryTermId): GlossaryTerm {
  const term = GLOSSARY_TERMS.find((t) => t.id === id);
  // GlossaryTermId is derived from GLOSSARY, so every id resolves.
  if (!term) throw new Error(`Unknown glossary term: ${id}`);
  return term;
}
