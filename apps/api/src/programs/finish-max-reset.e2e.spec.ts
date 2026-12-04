import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { MACROCYCLE_ID_HEADER, type TrainingMaxResponse, type WorkoutResponse } from '@lifting-logbook/types';
import { AppModule } from '../app.module';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { DomainConflictFilter } from './conflict.filter';
import { DomainNotFoundFilter } from './not-found.filter';

/**
 * Finish workout's training-max reset (#1580), in-memory adapters: the writes its dialog makes,
 * then the end-of-macrocycle pass that starting the next macrocycle runs. A lift's sets held at
 * Finish don't move the max again, whichever answer the lifter gave.
 */
describe('Finish workout max reset (e2e, in-memory adapters)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // The sets are dated after the max is written, so the pass reads them as newer than it.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  /**
   * A user with a 315 Squat max who logged workout 1's Squat set 1 at 330 × 5: heavier than
   * planned, with the target hit. Each test acts as its own user, so the store starts empty.
   */
  const lifterWithAChangedSquat = async (user: string) => {
    const inject = (method: string, url: string, body?: unknown, macrocycleId?: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    expect((await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    const id = ((await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse).macrocycleId;
    if (typeof id !== 'string') throw new Error('the workout read returned no macrocycle id');

    const setMax = async (weight: number) =>
      expect(
        (await inject('PATCH', `${base}/training-maxes`, { maxes: [{ lift: 'Squat', weight, unit: 'lbs' }] })).statusCode,
      ).toBe(200);
    await setMax(315);

    const logged = await inject(
      'POST',
      `${base}/lift-records`,
      { macrocycleNum: 1, workoutNum: 1, date: tomorrow, lift: 'Squat', setNum: 1, weight: 330, reps: 5 },
      id,
    );
    expect(logged.statusCode).toBe(201);
    const recordId = (logged.json() as { id: string }).id;

    return {
      setMax,
      /** What the dialog does to each of the lift's sets once the lifter answers. */
      hold: async () =>
        expect(
          (await inject('PATCH', `${base}/lift-records/${encodeURIComponent(recordId)}`, { holdsMax: true }, id))
            .statusCode,
        ).toBe(200),
      /** Starts the next macrocycle, which runs the end-of-macrocycle pass, and reads the Squat max. */
      squatMaxAfterTheMacrocycle: async () => {
        expect((await inject('POST', `${base}/macrocycles`, undefined, id)).statusCode).toBe(201);
        const maxes = (await inject('GET', `${base}/training-maxes`)).json() as TrainingMaxResponse[];
        return maxes.find((m) => m.lift === 'Squat')?.weight;
      },
    };
  };

  it('control: a changed set nobody held moves the max at the end of the macrocycle', async () => {
    const lifter = await lifterWithAChangedSquat('finish-reset-control');
    expect(await lifter.squatMaxAfterTheMacrocycle()).toBe(335);
  });

  it('No: the held set leaves the max where it was', async () => {
    const lifter = await lifterWithAChangedSquat('finish-reset-no');
    await lifter.hold();
    expect(await lifter.squatMaxAfterTheMacrocycle()).toBe(315);
  });

  it('Yes: the max written at Finish is the max after the macrocycle', async () => {
    const lifter = await lifterWithAChangedSquat('finish-reset-yes');
    // The dialog proposed 330 + 5: the target was hit at the top weight.
    await lifter.setMax(335);
    await lifter.hold();
    expect(await lifter.squatMaxAfterTheMacrocycle()).toBe(335);
  });
});
