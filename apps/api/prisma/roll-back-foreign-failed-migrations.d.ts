// Types for roll-back-foreign-failed-migrations.js, which stays plain JavaScript because the
// API image runs it with node and doesn't compile prisma/ (#1522).
import type { PrismaClient } from '@prisma/client';

export interface MigrationRow {
  migration_name: string;
  started_at: Date;
  finished_at: Date | null;
  rolled_back_at: Date | null;
}

export const MIN_AGE_MS: number;

export function localMigrationNames(dir?: string): Set<string>;

export function foreignFailedMigrations(
  rows: MigrationRow[],
  localNames: Set<string>,
  now: Date,
  minAgeMs?: number,
): { rollBack: string[]; tooRecent: string[] };

export function resolveRolledBack(name: string, env?: NodeJS.ProcessEnv): void;

export function rollBackForeignFailedMigrations(options: {
  prisma: Pick<PrismaClient, '$queryRaw'>;
  resolve: (name: string) => void;
  localNames?: Set<string>;
  now?: Date;
  log?: (line: string) => void;
}): Promise<string[]>;
