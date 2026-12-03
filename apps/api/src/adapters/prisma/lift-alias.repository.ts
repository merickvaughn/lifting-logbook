import { PrismaClient } from '@prisma/client';
import { LiftAlias } from '@lifting-logbook/types';
import { ILiftAliasRepository } from '../../ports/ILiftAliasRepository';
import { LiftAliasNotFoundError } from '../../ports/errors';

export class PrismaLiftAliasRepository implements ILiftAliasRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async list(): Promise<LiftAlias[]> {
    return this.prisma.liftAlias.findMany({ where: { userId: this.userId }, orderBy: { name: 'asc' } });
  }

  async save(aliases: readonly { name: string; liftId: string }[]): Promise<void> {
    for (const { name, liftId } of aliases) {
      await this.prisma.liftAlias.upsert({
        where: { userId_name: { userId: this.userId, name } },
        create: { userId: this.userId, name, liftId },
        update: { liftId },
      });
    }
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.liftAlias.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new LiftAliasNotFoundError(id);
  }
}
