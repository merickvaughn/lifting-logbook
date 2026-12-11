/**
 * Medications (#1382): a private list the lifter keeps so the Supplements page can flag known
 * interactions with their stack. Never sent to an AI suggestion request.
 */

/** Drug classes the interaction rules read; `other` has no rule yet. */
export const MEDICATION_CLASSES = ['quinolone-antibiotic', 'anticoagulant', 'other'] as const;
export type MedicationClass = (typeof MEDICATION_CLASSES)[number];

export const MEDICATION_NAME_MAX = 100;

export interface Medication {
  id: string;
  name: string;
  drugClass: MedicationClass;
}

/** Input of `POST /medications` and `PUT /medications/:id`. */
export interface MedicationInput {
  name: string;
  drugClass: MedicationClass;
}

export interface MedicationsResponse {
  medications: Medication[];
}

/** Keys of the references the interaction rules cite. */
export const MEDICATION_INTERACTION_SOURCES = ['ods-magnesium', 'ods-calcium', 'ods-omega3', 'nccih-turmeric'] as const;
export type MedicationInteractionSource = (typeof MEDICATION_INTERACTION_SOURCES)[number];

/** One rule firing: a medication of a class, and the stack items whose ingredients it interacts with. */
export interface MedicationInteraction {
  rule: string;
  medicationId: string;
  medicationName: string;
  itemIds: string[];
  advice: string;
  /** Key of the reference the rule cites. */
  source: MedicationInteractionSource;
}
