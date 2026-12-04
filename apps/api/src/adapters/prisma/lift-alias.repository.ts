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

  // Two statements however many aliases, inside the request's transaction: a name saved again is
  // replaced, so it means the lift chosen last.
  async save(aliases: readonly { name: string; liftId: string }[]): Promise<void> {
    if (aliases.length === 0) return;
    await this.prisma.liftAlias.deleteMany({
      where: { userId: this.userId, name: { in: aliases.map((a) => a.name) } },
    });
    await this.prisma.liftAlias.createMany({
      data: aliases.map(({ name, liftId }) => ({ userId: this.userId, name, liftId })),
      // A concurrent save of the same name keeps the first rather than failing the import.
      skipDuplicates: true,
    });
  }

  async deleteFor({ liftId, name }: { liftId?: string; name?: string }): Promise<void> {
    const match = [...(liftId !== undefined ? [{ liftId }] : []), ...(name !== undefined ? [{ name }] : [])];
    if (match.length === 0) return;
    await this.prisma.liftAlias.deleteMany({ where: { userId: this.userId, OR: match } });
  }

  async delete(id: string): Promise<void> {
    const { count } = await this.prisma.liftAlias.deleteMany({ where: { id, userId: this.userId } });
    if (count === 0) throw new LiftAliasNotFoundError(id);
  }
}
