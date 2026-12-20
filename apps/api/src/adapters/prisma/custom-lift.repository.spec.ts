import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { CustomLiftConflictError, CustomLiftNotFoundError } from '../../ports/errors';
import { PrismaCustomLiftRepository } from './custom-lift.repository';

const known = (code: string) =>
  new PrismaClientKnownRequestError(`mocked ${code}`, { code, clientVersion: 'test' });

const ROW = {
  id: 'c1',
  userId: 'u',
  name: 'Zercher Squat',
  classification: 'compound',
  patterns: [],
  jointActions: [],
  complexity: 'simple',
  isBodyweightComponent: false,
  createdAt: new Date(),
  archivedAt: null,
};

function setup() {
  const customLift = {
    // No archived lift holds the name unless a test says so.
    findFirst: jest.fn().mockResolvedValue(null),
    update: jest.fn().mockResolvedValue(ROW),
    create: jest.fn().mockResolvedValue(ROW),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = { customLift } as unknown as PrismaClient;
  return { repo: new PrismaCustomLiftRepository(prisma, 'u'), customLift };
}

// A row can go before the write lands when two requests race, such as a double-tapped delete
// after the request began. Either must read as the documented 404, not an unhandled 500.
describe('PrismaCustomLiftRepository, when a row goes before the write lands', () => {
  it('update answers not found on P2025', async () => {
    const { repo, customLift } = setup();
    customLift.update.mockRejectedValueOnce(known('P2025'));
    await expect(repo.update('c1', { name: 'Front Squat' })).rejects.toThrow(CustomLiftNotFoundError);
  });

  it('delete answers not found when the row to remove is gone', async () => {
    const { repo, customLift } = setup();
    customLift.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(repo.delete('c1')).rejects.toThrow(CustomLiftNotFoundError);
  });

  it('delete archives the live lift, scoped to the owner, and keeps the row (#1137)', async () => {
    const { repo, customLift } = setup();
    await repo.delete('c1');
    expect(customLift.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', userId: 'u', archivedAt: null },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it('rethrows anything else', async () => {
    const { repo, customLift } = setup();
    const other = known('P1001');
    customLift.update.mockRejectedValueOnce(other);
    await expect(repo.update('c1', { name: 'Front Squat' })).rejects.toBe(other);
  });
});

describe('PrismaCustomLiftRepository, archived lifts (#1137, #1293)', () => {
  it('update writes only the owner\'s live lift, in one statement, so a deleted one answers not found', async () => {
    const { repo, customLift } = setup();
    await repo.update('c1', { classification: 'accessory' });
    expect(customLift.update).toHaveBeenCalledWith({
      where: { id: 'c1', userId: 'u', archivedAt: null },
      data: { classification: 'accessory' },
    });
  });

  it('refuses a rename to a deleted lift\'s name, saying the lift was deleted', async () => {
    const { repo, customLift } = setup();
    customLift.findFirst.mockResolvedValueOnce({ id: 'c2' });
    const rename = repo.update('c1', { name: 'Hack Squat' });
    await expect(rename).rejects.toThrow(CustomLiftConflictError);
    await expect(rename).rejects.toThrow(/you deleted/);
    expect(customLift.update).not.toHaveBeenCalled();
  });

  it('create restores the archived lift of that name in one statement', async () => {
    const { repo, customLift } = setup();
    await repo.create({ name: 'Zercher Squat', classification: 'compound' });
    expect(customLift.update).toHaveBeenCalledWith({
      where: { userId_name: { userId: 'u', name: 'Zercher Squat' }, archivedAt: { not: null } },
      data: expect.objectContaining({ name: 'Zercher Squat', archivedAt: null }),
    });
    expect(customLift.create).not.toHaveBeenCalled();
  });

  it('create inserts when no archived lift has the name, and a live one conflicts', async () => {
    const { repo, customLift } = setup();
    customLift.update.mockRejectedValue(known('P2025'));
    await repo.create({ name: 'Zercher Squat', classification: 'compound' });
    expect(customLift.create).toHaveBeenCalledTimes(1);

    customLift.create.mockRejectedValueOnce(known('P2002'));
    await expect(repo.create({ name: 'Zercher Squat', classification: 'compound' })).rejects.toThrow(
      CustomLiftConflictError,
    );
  });
});
