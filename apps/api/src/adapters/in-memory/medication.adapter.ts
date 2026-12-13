import { randomUUID } from 'crypto';
import { Medication, MedicationInput } from '@lifting-logbook/types';
import { IMedicationRepository } from '../../ports/IMedicationRepository';
import { StoredRow } from '../../ports/IUserDataExportRepository';

export class InMemoryMedicationRepository implements IMedicationRepository {
  private medications: Medication[] = [];

  async list(): Promise<Medication[]> {
    return structuredClone(this.medications);
  }

  async create(input: MedicationInput): Promise<Medication> {
    const medication = { id: randomUUID(), ...input };
    this.medications.push(medication);
    return structuredClone(medication);
  }

  async update(id: string, input: MedicationInput): Promise<Medication | undefined> {
    const stored = this.medications.find((m) => m.id === id);
    if (!stored) return undefined;
    Object.assign(stored, input);
    return structuredClone(stored);
  }

  async delete(id: string): Promise<boolean> {
    const before = this.medications.length;
    this.medications = this.medications.filter((m) => m.id !== id);
    return this.medications.length < before;
  }

  exportRows(): StoredRow[] {
    return this.medications.map((m) => ({ ...m }));
  }
}
