import {
  IMPORT_ERROR_FIELD_LIFT,
  ImportError,
  JointAction,
  LiftClassification,
  MovementComplexity,
  MovementProfile,
  MovementTag,
} from '@lifting-logbook/types';
import { CustomLiftImportRow } from '../parser/parseCustomLifts';

/** The longest name the custom-lift API takes (`CreateCustomLiftDto`). */
export const CUSTOM_LIFT_MAX_NAME_LENGTH = 100;

// Records, so a value added to a type fails to compile here until it is listed.
const CLASSIFICATIONS: Record<LiftClassification, true> = { compound: true, accessory: true };
const PATTERNS: Record<MovementTag, true> = {
  push: true,
  pull: true,
  vertical: true,
  horizontal: true,
  hinge: true,
  carry: true,
  squat: true,
};
const JOINT_ACTIONS: Record<JointAction, true> = {
  flexion: true,
  extension: true,
  'internal-rotation': true,
  'external-rotation': true,
  abduction: true,
  adduction: true,
};
const COMPLEXITIES: Record<MovementComplexity, true> = { simple: true, compound: true };

// Own keys only, so a cell reading `constructor` isn't taken for a value (ES2020 has no Object.hasOwn).
const isIn = <T extends string>(values: Record<T, true>) => (v: string): v is T =>
  Object.prototype.hasOwnProperty.call(values, v);
const isClassification = isIn(CLASSIFICATIONS);
const isPattern = isIn(PATTERNS);
const isJointAction = isIn(JOINT_ACTIONS);
const isComplexity = isIn(COMPLEXITIES);

/** A custom lift as the repository stores it. */
export interface ImportedCustomLift {
  name: string;
  classification: LiftClassification;
  movementProfile: MovementProfile;
  isBodyweightComponent: boolean;
}

/**
 * The lift a row defines, or `undefined` when a value is not one the API takes. Repeated patterns
 * and joint actions are kept once.
 */
export function customLiftInputOf(row: CustomLiftImportRow): ImportedCustomLift | undefined {
  const { name, classification, complexity, isBodyweightComponent } = row;
  const patterns = [...new Set(row.patterns)];
  const jointActions = [...new Set(row.jointActions)];
  if (
    !name ||
    name.length > CUSTOM_LIFT_MAX_NAME_LENGTH ||
    !isClassification(classification) ||
    !isComplexity(complexity) ||
    isBodyweightComponent === null
  ) {
    return undefined;
  }
  const validPatterns = patterns.filter(isPattern);
  const validJointActions = jointActions.filter(isJointAction);
  if (validPatterns.length !== patterns.length || validJointActions.length !== jointActions.length) return undefined;
  return {
    name,
    classification,
    movementProfile: { patterns: validPatterns, jointActions: validJointActions, complexity },
    isBodyweightComponent,
  };
}

const listed = (values: Record<string, true>) => Object.keys(values).join(', ');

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
    const row = i + 1;
    const before = errors.length;
    if (!r.name) {
      errors.push({ row, field: IMPORT_ERROR_FIELD_LIFT, code: 'LIFT_EMPTY', message: 'Custom Lift is empty' });
    } else if (r.name.length > CUSTOM_LIFT_MAX_NAME_LENGTH) {
      errors.push({
        row,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'LIFT_NAME_INVALID',
        message: `Custom Lift is longer than ${CUSTOM_LIFT_MAX_NAME_LENGTH} characters`,
      });
    }
    if (!isClassification(r.classification)) {
      errors.push({
        row,
        field: 'classification',
        code: 'CLASSIFICATION_INVALID',
        message: `Classification must be one of ${listed(CLASSIFICATIONS)}`,
      });
    }
    const badPatterns = r.patterns.filter((p) => !isPattern(p));
    if (badPatterns.length > 0) {
      errors.push({
        row,
        field: 'patterns',
        code: 'MOVEMENT_PROFILE_INVALID',
        message: `"${badPatterns.join('", "')}" is not a pattern; patterns are ${listed(PATTERNS)}`,
      });
    }
    const badJointActions = r.jointActions.filter((a) => !isJointAction(a));
    if (badJointActions.length > 0) {
      errors.push({
        row,
        field: 'jointActions',
        code: 'MOVEMENT_PROFILE_INVALID',
        message: `"${badJointActions.join('", "')}" is not a joint action; joint actions are ${listed(JOINT_ACTIONS)}`,
      });
    }
    if (!isComplexity(r.complexity)) {
      errors.push({
        row,
        field: 'complexity',
        code: 'MOVEMENT_PROFILE_INVALID',
        message: `Complexity must be one of ${listed(COMPLEXITIES)}`,
      });
    }
    if (r.isBodyweightComponent === null) {
      errors.push({ row, field: 'isBodyweightComponent', code: 'BODYWEIGHT_INVALID', message: 'Bodyweight must be TRUE or FALSE' });
    }
    return errors.length === before;
  });
  return { valid, errors };
}
