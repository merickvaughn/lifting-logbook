import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProgramDayGroupDto } from './program-day-group.dto';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';

/** The members check's own message on `lifts`, or undefined when it passes. */
async function membersMessage(lifts: unknown): Promise<string | undefined> {
  const errors = await validate(plainToInstance(CreateProgramDayGroupDto, { offset: 0, lifts }), VALIDATION_PIPE_OPTIONS);
  return errors.find((e) => e.property === 'lifts')?.constraints?.['isProgramDayGroupLifts'];
}

describe('CreateProgramDayGroupDto members check (#1743)', () => {
  it.each([
    ['names in place of members', ['Bench Press', 'Barbell Row']],
    ['a member with no lift', [{ lift: 'Bench Press' }, { occurrence: 1 }]],
    ['a member whose lift is not a string', [{ lift: 'Bench Press' }, { lift: 5 }]],
    ['a member that is null', [{ lift: 'Bench Press' }, null]],
  ])('says %s is not a list of lifts, not a message about lifts it could not read', async (_label, lifts) => {
    await expect(membersMessage(lifts)).resolves.toBe('lifts must be a list of lifts');
  });

  it("gives the core check's message for members it can read", async () => {
    await expect(membersMessage([{ lift: 'Bench Press' }, { lift: 'Bench Press', occurrence: 1 }])).resolves.toMatch(
      /Bench Press is in the group twice/,
    );
    await expect(membersMessage([{ lift: 'Bench Press' }, { lift: 'Barbell Row' }])).resolves.toBeUndefined();
  });
});
