import type {
  Medication,
  MedicationClass,
  MedicationInteraction,
  MedicationInteractionSource,
  SupplementDayType,
  SupplementItem,
} from '@lifting-logbook/types';
import { advisoryContext, type AdvisoryContext, type AdvisoryOptions } from './advisories';
import { itemIngredients } from './totals';

/** Interaction rules as data (#1382): a medication class × supplement ingredients → advice + source. */
export interface InteractionRule {
  id: string;
  drugClass: MedicationClass;
  /** Ingredient keys that trigger the rule. */
  ingredients: readonly string[];
  advice: string;
  source: MedicationInteractionSource;
}

export const PHARMACIST_NOTE = 'Confirm with a pharmacist before changing how you take either one.';

/** Sources are NIH ODS fact sheets (magnesium, calcium, omega-3) and NCCIH (turmeric). */
export const INTERACTION_RULES: readonly InteractionRule[] = [
  {
    id: 'quinolone-magnesium',
    drugClass: 'quinolone-antibiotic',
    ingredients: ['magnesium'],
    advice: 'Magnesium can reduce how much of a quinolone antibiotic you absorb. Take the antibiotic at least 2 hours before or 4–6 hours after magnesium.',
    source: 'ods-magnesium',
  },
  {
    id: 'quinolone-calcium',
    drugClass: 'quinolone-antibiotic',
    ingredients: ['calcium'],
    advice: 'Calcium can reduce how much of a quinolone antibiotic you absorb. Take the antibiotic at least 2 hours before or 4–6 hours after calcium.',
    source: 'ods-calcium',
  },
  {
    id: 'anticoagulant-fish-oil',
    drugClass: 'anticoagulant',
    ingredients: ['epa+dha'],
    advice: 'High doses of omega-3 can thin the blood and may add to the effect of an anticoagulant.',
    source: 'ods-omega3',
  },
  {
    id: 'anticoagulant-curcumin',
    drugClass: 'anticoagulant',
    ingredients: ['curcumin'],
    advice: 'Turmeric and curcumin may add to the effect of an anticoagulant and raise bleeding risk.',
    source: 'nccih-turmeric',
  },
];

/**
 * Runs `rules` over the day's advisory context, so it sees the same counted placements the stack
 * advisories do. One result per rule and medication whose class matches, when an item has a trigger ingredient.
 */
export function evaluateInteractions(
  ctx: AdvisoryContext,
  medications: readonly Medication[],
  rules: readonly InteractionRule[] = INTERACTION_RULES,
): MedicationInteraction[] {
  const out: MedicationInteraction[] = [];
  for (const rule of rules) {
    const itemIds = [
      ...new Set(
        ctx.placements
          .filter((p) => itemIngredients(p.item).some((i) => rule.ingredients.includes(i.key)))
          .map((p) => p.item.id),
      ),
    ];
    if (itemIds.length === 0) continue;
    for (const med of medications.filter((m) => m.drugClass === rule.drugClass)) {
      out.push({
        rule: rule.id,
        medicationId: med.id,
        medicationName: med.name,
        itemIds,
        advice: rule.advice,
        source: rule.source,
      });
    }
  }
  return out;
}

/** The interactions between the stack on a day type and the lifter's medications. Throws as `advisoryContext` does. */
export function medicationInteractions(
  stack: readonly SupplementItem[],
  dayType: SupplementDayType,
  medications: readonly Medication[],
  options: AdvisoryOptions = {},
): MedicationInteraction[] {
  return evaluateInteractions(advisoryContext(stack, dayType, options), medications);
}
