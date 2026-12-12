import { ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { MAX_SET_MODIFICATIONS, MAX_WEIGHT } from './lift-record.limits';

/**
 * A set's `modificationAmounts` (#2156): a plain object of modification id to a finite number from
 * 0 to `MAX_WEIGHT`, with no more entries than a set can have modifications. Whether each id is on
 * the set and takes an amount needs a read, so `assertSetModifications` checks that.
 */
@ValidatorConstraint({ name: 'modificationAmounts', async: false })
export class ModificationAmountsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const entries = Object.entries(value);
    return (
      entries.length <= MAX_SET_MODIFICATIONS &&
      entries.every(([, amount]) => typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= MAX_WEIGHT)
    );
  }

  defaultMessage(args: ValidationArguments): string {
    return `${args.property} must map modification ids to numbers from 0 to ${MAX_WEIGHT}, at most ${MAX_SET_MODIFICATIONS} of them`;
  }
}
