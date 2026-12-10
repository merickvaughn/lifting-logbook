/**
 * The weight projection's constants, in one place (#2037). The model is in `weightProjection.ts`;
 * the reasoning is in docs/proposals/2026-12-10-weight-projection.md, sections *Model* and
 * *Energy figures*. The history and smoothing constants are starting values, to be tuned against
 * the owner's data.
 */

// ---- History ----

/** Days of history, ending on the as-of date, that the trend slope and the energy inputs read. */
export const PROJECTION_WINDOW_DAYS = 28;

/**
 * Days with a weigh-in, inside the window, before any projection. The line fit needs at least 3
 * (its error divides by n - 2), so never tune this below that.
 */
export const MIN_WEIGH_IN_DAYS = 14;

/** Days with tracker energy, inside the window, before tracker energy or a calorie target apply. */
export const MIN_TRACKER_DAYS = 14;

/** Days of smoothed trend returned for the card's chart: its last six weeks. */
export const TREND_HISTORY_DAYS = 42;

/** The last calendar days whose tracker mean is taken as the lifter's current activity. */
export const RECENT_ACTIVITY_DAYS = 7;

/**
 * Smoothing factor of the trend weight, an exponentially weighted moving average: each day moves
 * the trend this fraction of the way to that day's weigh-in. A gap of n days moves it
 * 1 - (1 - α)^n of the way. 0.1 is the usual figure for a daily weigh-in trend.
 */
export const TREND_SMOOTHING_FACTOR = 0.1;

// ---- Horizon ----

/** The longest projection: 3 years. Past that the range is too wide to mean much. */
export const MAX_HORIZON_DAYS = 3 * 365;

/**
 * Days in each horizon unit. Whole days, so a count of a unit is always the same number of days
 * and "3 months" ends where three 1-month steps do. A month is 30 days and a quarter 13 weeks.
 */
export const HORIZON_UNIT_DAYS = { week: 7, month: 30, quarter: 91, year: 365 } as const;

/**
 * Standard errors each side of the projection that the likely range spans: 1.2816, the z of an
 * 80% interval. The range is not itself an 80% interval: it adds the level error, the slope error
 * each way and the unmeasured body-fat span at their extremes rather than combining them, so it is
 * a conservative envelope, usually wider than 80%. Present it as "likely", not as a percentage.
 */
export const LIKELY_RANGE_Z = 1.2816;

/**
 * The least scatter of weigh-ins around the trend line the range assumes, kg. Day-to-day water and
 * gut contents move scale weight by more than this; the floor keeps weigh-ins that sit exactly on a
 * line, or a scale that rounds, from claiming a range of zero width. A heuristic, not a measurement.
 */
export const MIN_WEIGH_IN_SCATTER_KG = 0.3;

// ---- Energy figures ----

/**
 * Energy density of fat mass: 39.5 MJ/kg = 9,440 kcal/kg. Hall K. D., "What is the required energy
 * deficit per unit weight loss?", Int J Obes 2008, https://pmc.ncbi.nlm.nih.gov/articles/PMC2376744.
 * Not the 7,700 kcal/kg of the 3500 kcal/lb rule, which describes adipose tissue, not fat mass.
 */
export const FAT_KCAL_PER_KG = 39_500 / 4.184;

/** Energy density of lean (fat-free) mass: 7.6 MJ/kg = 1,816 kcal/kg. Hall 2008, as above. */
export const LEAN_KCAL_PER_KG = 7_600 / 4.184;

/**
 * Resting burn of skeletal muscle: 13 kcal/kg/day. Elia M., "Organ and tissue contribution to
 * metabolic rate", in Kinney and Tucker (eds.), Energy Metabolism: Tissue Determinants and Cellular
 * Corollaries, Raven Press, 1992, pp. 61–79; checked across adulthood by Wang Z. et al., Am J Clin
 * Nutr 2010, https://pmc.ncbi.nlm.nih.gov/articles/PMC2980962. Applied to every kg of lean mass
 * gained or lost; most of the lean change that lifting acts on is muscle.
 */
export const LEAN_REST_KCAL_PER_KG_DAY = 13;

/** Resting burn of adipose tissue: 4.5 kcal/kg/day. Elia 1992 via Wang 2010, as above. */
export const FAT_REST_KCAL_PER_KG_DAY = 4.5;

/**
 * How far total expenditure moves per kg of body-weight change, once the body settles: 100 kJ/day
 * per kg, 23.9 kcal/kg/day. Hall K. D. et al., Lancet 2011 ("every change of energy intake of
 * 100 kJ per day will lead to an eventual bodyweight change of about 1 kg"),
 * https://www.nih.gov/node/21751; also Hall and Chow, https://pmc.ncbi.nlm.nih.gov/articles/PMC3880593.
 */
export const EVENTUAL_KCAL_PER_KG_DAY = 100_000 / 4.184 / 1000;

/** The lean share of a typical change, used only to split Hall's figure below. */
const TYPICAL_LEAN_SHARE = 0.3;

/**
 * The part of the expenditure change that follows body weight itself rather than its tissues: the
 * cost of moving a heavier or lighter body, and the adaptation Hall's model adds. It is Hall's
 * eventual figure less the tissues' resting burn at a typical lean share, so a typical change moves
 * expenditure by Hall's 23.9 kcal/kg/day in all.
 */
export const BODY_WEIGHT_KCAL_PER_KG_DAY =
  EVENTUAL_KCAL_PER_KG_DAY -
  (TYPICAL_LEAN_SHARE * LEAN_REST_KCAL_PER_KG_DAY + (1 - TYPICAL_LEAN_SHARE) * FAT_REST_KCAL_PER_KG_DAY);

// ---- Composition of the change ----

/**
 * Forbes's constant: the lean share of a change in weight is C / (C + fat mass), with C = 10.4 kg,
 * so a lean body loses relatively more lean tissue than a fat one. Hall 2008, as above.
 */
export const FORBES_C_KG = 10.4;

/**
 * How much lifting lowers the lean share of a loss, at full dose. Sardeli A. V. et al.,
 * "Resistance Training Prevents Muscle Loss Induced by Caloric Restriction in Obese Elderly
 * Individuals: A Systematic Review and Meta-Analysis", Nutrients 2018,
 * https://pmc.ncbi.nlm.nih.gov/articles/PMC5946208: with caloric restriction alone the lean mass
 * fell 0.76 kg of a 4.73 kg loss (16%); with resistance training three times a week for 12 to 24
 * weeks it held (+0.05 kg of a 4.16 kg loss), a 93.5% smaller lean loss.
 *
 * This is a model parameter, not a measured constant for this lifter. The trials studied untrained,
 * obese, older adults, who respond strongly to a new training stimulus, over at most six months; a
 * trained lifter in a long deficit may keep less. It is set at the measured figure rather than an
 * invented discount, and is the first thing to tune against the owner's body-fat readings.
 */
export const LIFTING_LEAN_LOSS_REDUCTION = 0.935;

/**
 * Lifting days a week for the full reduction: the trials' three. Fewer days scale it down linearly
 * (an assumption: the trials tested only three), and more days add nothing.
 */
export const LIFTING_FULL_EFFECT_DAYS_PER_WEEK = 3;

/** Body-fat % assumed when none has been measured. */
export const DEFAULT_BODY_FAT_PERCENT = 25;

/** With no measured body-fat %, the range also covers a starting body fat anywhere in this span. */
export const UNMEASURED_BODY_FAT_SPAN_PERCENT = { low: 15, high: 35 } as const;

/**
 * The least fat mass the model lets a projection reach, near essential fat. Only a long, steep
 * deficit gets here; past it the rest of the loss is counted as lean.
 */
export const MIN_FAT_MASS_KG = 2;
