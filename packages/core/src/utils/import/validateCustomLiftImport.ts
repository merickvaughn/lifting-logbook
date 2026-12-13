import type {
  ImportError,
  JointAction,
  LiftClassification,
  MovementComplexity,
  MovementProfile,
  MovementTag,
} from '@lifting-logbook/types';
import {
  IMPORT_ERROR_FIELD_LIFT,
} from '@lifting-logbook/types/values';
import { CustomLiftImportRow } from '../parser/parseCustomLifts';

/** The longest name a custom lift can have: the custom-lift API's DTOs and the import both read it. */
export const CUSTOM_LIFT_MAX_NAME_LENGTH = 100;

// Records, so a value added to a type fails to compile here until it is listed.
const CLASSIFICATION_SET: Record<LiftClassification, true> = { compound: true, accessory: true };
const PATTERN_SET: Record<MovementTag, true> = {
  push: true,
  pull: true,
  vertical: true,
  horizontal: true,
  hinge: true,
  carry: true,
  squat: true,
};
const JOINT_ACTION_SET: Record<JointAction, true> = {
  flexion: true,
  extension: true,
  'internal-rotation': true,
  'external-rotation': true,
  abduction: true,
  adduction: true,
};
const COMPLEXITY_SET: Record<MovementComplexity, true> = { simple: true, compound: true };

// Own keys only, so a cell reading `constructor` isn't taken for a value (ES2020 has no Object.hasOwn).
const isIn = <T extends string>(values: Record<T, true>) => (v: string): v is T =>
  Object.prototype.hasOwnProperty.call(values, v);
const isClassification = isIn(CLASSIFICATION_SET);
const isPattern = isIn(PATTERN_SET);
const isJointAction = isIn(JOINT_ACTION_SET);
const isComplexity = isIn(COMPLEXITY_SET);

// The values a custom lift can take. The custom-lift API's `@IsIn` checks read these too, so the
// API and the import accept the same ones.
export const LIFT_CLASSIFICATIONS: readonly LiftClassification[] = Object.keys(CLASSIFICATION_SET).filter(isClassification);
export const MOVEMENT_TAGS: readonly MovementTag[] = Object.keys(PATTERN_SET).filter(isPattern);
export const JOINT_ACTIONS: readonly JointAction[] = Object.keys(JOINT_ACTION_SET).filter(isJointAction);
export const MOVEMENT_COMPLEXITIES: readonly MovementComplexity[] = Object.keys(COMPLEXITY_SET).filter(isComplexity);

/** A custom lift as the repository stores it. */
export interface ImportedCustomLift {
  name: string;
  classification: LiftClassification;
  movementProfile: MovementProfile;
  isBodyweightComponent: boolean;
}

const listed = (values: Record<string, true>) => Object.keys(values).join(', ');

type RowError = Omit<ImportError, 'row'>;

/**
 * Every check a row of `custom-lifts.csv` must pass, in one place: validation reports `errors`,
 * and `lift` is the narrowed lift, set exactly when there are none. Repeated patterns and joint
 * actions are kept once.
 */
function checkCustomLiftRow(r: CustomLiftImportRow): { lift?: ImportedCustomLift; errors: RowError[] } {
  const errors: RowError[] = [];
  if (!r.name) {
    errors.push({ field: IMPORT_ERROR_FIELD_LIFT, code: 'lift-empty', message: 'Custom Lift is empty' });
  } else if (r.name.length > CUSTOM_LIFT_MAX_NAME_LENGTH) {
    errors.push({
      field: IMPORT_ERROR_FIELD_LIFT,
      code: 'lift-name-invalid',
      message: `Custom Lift is longer than ${CUSTOM_LIFT_MAX_NAME_LENGTH} characters`,
    });
  }
  const { classification, complexity, isBodyweightComponent } = r;
  if (!isClassification(classification)) {
    errors.push({
      field: 'classification',
      code: 'classification-invalid',
      message: `Classification must be one of ${listed(CLASSIFICATION_SET)}`,
    });
  }
  const patterns = [...new Set(r.patterns)];
  const validPatterns = patterns.filter(isPattern);
  if (validPatterns.length !== patterns.length) {
    const bad = patterns.filter((p) => !isPattern(p));
    errors.push({
      field: 'patterns',
      code: 'movement-profile-invalid',
      message: `"${bad.join('", "')}" is not a pattern; patterns are ${listed(PATTERN_SET)}`,
    });
  }
  const jointActions = [...new Set(r.jointActions)];
  const validJointActions = jointActions.filter(isJointAction);
  if (validJointActions.length !== jointActions.length) {
    const bad = jointActions.filter((a) => !isJointAction(a));
    errors.push({
      field: 'jointActions',
      code: 'movement-profile-invalid',
      message: `"${bad.join('", "')}" is not a joint action; joint actions are ${listed(JOINT_ACTION_SET)}`,
    });
  }
  if (!isComplexity(complexity)) {
    errors.push({
      field: 'complexity',
      code: 'movement-profile-invalid',
      message: `Complexity must be one of ${listed(COMPLEXITY_SET)}`,
    });
  }
  if (isBodyweightComponent === null) {
    errors.push({ field: 'isBodyweightComponent', code: 'bodyweight-invalid', message: 'Bodyweight must be TRUE or FALSE' });
  }
  if (errors.length > 0 || !isClassification(classification) || !isComplexity(complexity) || isBodyweightComponent === null) {
    return { errors };
  }
  return {
    lift: {
      name: r.name,
      classification,
      movementProfile: { patterns: validPatterns, jointActions: validJointActions, complexity },
      isBodyweightComponent,
    },
    errors,
  };
}

/**
 * The lift a row defines. Throws for a row {@link validateCustomLiftImport} rejects, since only
 * valid rows reach the importer.
 */
export function customLiftInputOf(row: CustomLiftImportRow): ImportedCustomLift {
  const { lift, errors } = checkCustomLiftRow(row);
  if (!lift) throw new Error(`Not a valid custom lift row: ${errors.map((e) => e.message).join('; ')}`);
  return lift;
}

/**
 * Validates `custom-lifts.csv` rows (#1531), collecting every error. Row numbers are 1-based and
 * exclude the header. A row needs a name within {@link CUSTOM_LIFT_MAX_NAME_LENGTH}, a
 * classification, and patterns, joint actions and a complexity the lift editor offers.
 *
 * Whether the account can take the name (a catalog lift's, a complex's, or one of its own custom
 * lifts', ignoring case) depends on the account, so the API's preview reports that instead.
 */
export function validateCustomLiftImport(rows: CustomLiftImportRow[]): {
  valid: CustomLiftImportRow[];
  errors: ImportError[];
} {
  const errors: ImportError[] = [];
  const valid = rows.filter((r, i) => {
    const rowErrors = checkCustomLiftRow(r).errors;
    errors.push(...rowErrors.map((e) => ({ row: i + 1, ...e })));
    return rowErrors.length === 0;
  });
  return { valid, errors };
}
