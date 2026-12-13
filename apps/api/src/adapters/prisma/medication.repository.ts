import { Medication, MedicationClass, MedicationInput } from '@lifting-logbook/types';
import { IMedicationRepository } from '../../ports/IMedicationRepository';
import { PrismaExecutor } from './prisma-tx.util';

interface MedicationRow {
  id: string;
  name: string;
  drugClass: string;
}

// drugClass is validated against MEDICATION_CLASSES by the DTO on write, the only writer.
const toMedication = (row: MedicationRow): Medication => ({
  id: row.id,
  name: row.name,
  drugClass: row.drugClass as MedicationClass,
});

export class PrismaMedicationRepository implements IMedicationRepository {
  constructor(
    private readonly prisma: PrismaExecutor,
    private readonly userId: string,
  ) {}

  async list(): Promise<Medication[]> {
    const rows = await this.prisma.medication.findMany({
      where: { userId: this.userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toMedication);
  }

  async create(input: MedicationInput): Promise<Medication> {
    return toMedication(await this.prisma.medication.create({ data: { userId: this.userId, ...input } }));
  }

  async update(id: string, input: MedicationInput): Promise<Medication | undefined> {
    // The PK is `id` alone, so the userId filter keeps this to the user's own row.
    const { count } = await this.prisma.medication.updateMany({ where: { id, userId: this.userId }, data: input });
    if (count === 0) return undefined;
    return { id, ...input };
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await this.prisma.medication.deleteMany({ where: { id, userId: this.userId } });
    return count > 0;
  }
}
