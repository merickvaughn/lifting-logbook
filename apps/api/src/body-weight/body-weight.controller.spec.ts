import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { IBodyWeightRepository } from '../ports/IBodyWeightRepository';
import { InvalidRequestError } from '../ports/errors';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { BodyWeightController } from './body-weight.controller';

const MOCK_USER = { id: 'test-user', email: 'test@example.com', provider: 'dev' };

describe('BodyWeightController', () => {
  let controller: BodyWeightController;
  let repo: jest.Mocked<IBodyWeightRepository>;
  let factory: jest.Mocked<IRepositoryFactory>;

  beforeEach(async () => {
    repo = {
      recordBodyWeight: jest.fn(),
      listBodyWeights: jest.fn(),
      getLatestBodyWeight: jest.fn(),
      deleteBodyWeight: jest.fn(),
    };
    factory = {
      forUser: jest.fn().mockResolvedValue({ bodyWeight: repo }),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BodyWeightController],
      providers: [{ provide: REPOSITORY_FACTORY, useValue: factory }],
    }).compile();
    controller = module.get(BodyWeightController);
  });

  describe('recordBodyWeight', () => {
    it('resolves the repository for the current user and records the entry at UTC midnight', async () => {
      repo.recordBodyWeight.mockResolvedValue(undefined);

      await controller.recordBodyWeight('2026-05-01', { weight: 185, unit: 'lbs' }, MOCK_USER);

      expect(factory.forUser).toHaveBeenCalledWith(MOCK_USER);
      expect(repo.recordBodyWeight).toHaveBeenCalledWith({
        date: new Date('2026-05-01T00:00:00.000Z'),
        weight: 185,
        unit: 'lbs',
      });
    });

    // The date must be a bare calendar date that exists: a date-time, a week or ordinal date,
    // a basic-format date or a rolled-over day would otherwise reach `new Date()` and either
    // fail downstream or store a different day (#893, #897). A date more than a day past the
    // server's would be `latest` for every reader until deleted.
    it.each(['not-a-date', '2026-04-20T10:30:00Z', '2026-W05', '2026-001', '2026-02-30', '20260420', '2099-01-01'])(
      'rejects the path date %s with a 400 before touching the repository',
      async (date) => {
        await expect(controller.recordBodyWeight(date, { weight: 185, unit: 'lbs' }, MOCK_USER)).rejects.toThrow(
          InvalidRequestError,
        );
        expect(repo.recordBodyWeight).not.toHaveBeenCalled();
      },
    );
  });

  describe('listBodyWeights', () => {
    it('passes the range through and maps each entry to an ISO date', async () => {
      repo.listBodyWeights.mockResolvedValue([
        { date: new Date('2026-05-01T00:00:00.000Z'), weight: 185, unit: 'lbs' },
        { date: new Date('2026-05-02T00:00:00.000Z'), weight: 84, unit: 'kg' },
      ]);

      const result = await controller.listBodyWeights('2026-05-01', '2026-05-31', MOCK_USER);

      expect(repo.listBodyWeights).toHaveBeenCalledWith({ from: '2026-05-01', to: '2026-05-31' });
      expect(result).toEqual([
        { date: '2026-05-01', weight: 185, unit: 'lbs' },
        { date: '2026-05-02', weight: 84, unit: 'kg' },
      ]);
    });

    it('leaves out a bound that was not given', async () => {
      repo.listBodyWeights.mockResolvedValue([]);
      await controller.listBodyWeights(undefined, undefined, MOCK_USER);
      expect(repo.listBodyWeights).toHaveBeenCalledWith({});
    });

    it('rejects a bound that is not an ISO date', async () => {
      await expect(controller.listBodyWeights('May 1', undefined, MOCK_USER)).rejects.toThrow(InvalidRequestError);
    });
  });

  describe('getLatestBodyWeight', () => {
    it('returns the mapped response with an ISO date when an entry exists', async () => {
      repo.getLatestBodyWeight.mockResolvedValue({
        date: new Date('2026-05-01T00:00:00.000Z'),
        weight: 185,
        unit: 'lbs',
      });

      const result = await controller.getLatestBodyWeight(MOCK_USER);

      expect(factory.forUser).toHaveBeenCalledWith(MOCK_USER);
      expect(result).toEqual({ date: '2026-05-01', weight: 185, unit: 'lbs' });
    });

    it('throws NotFoundException when nothing has been recorded', async () => {
      repo.getLatestBodyWeight.mockResolvedValue(null);
      await expect(controller.getLatestBodyWeight(MOCK_USER)).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteBodyWeight', () => {
    it('deletes the date', async () => {
      repo.deleteBodyWeight.mockResolvedValue(true);
      await controller.deleteBodyWeight('2026-05-01', MOCK_USER);
      expect(repo.deleteBodyWeight).toHaveBeenCalledWith('2026-05-01');
    });

    it('throws NotFoundException when the date has no weigh-in', async () => {
      repo.deleteBodyWeight.mockResolvedValue(false);
      await expect(controller.deleteBodyWeight('2026-05-01', MOCK_USER)).rejects.toThrow(NotFoundException);
    });
  });
});
