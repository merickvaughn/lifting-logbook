import type { INestApplication } from '@nestjs/common';
import type { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

/**
 * Creates an empty custom program for `userId` through the custom-programs port and returns its id,
 * for a spec that imports a program spec into one. The in-memory spec repository refuses an
 * import into an id the store doesn't hold, as the Prisma adapter does (#1761). Through the port
 * rather than `POST /custom-programs`, which requires at least one row the import would then
 * count as stored.
 */
export async function createCustomProgram(app: INestApplication, userId: string, name = 'Imported program'): Promise<string> {
  const repos = await app
    .get<IRepositoryFactory>(REPOSITORY_FACTORY)
    .forUser({ id: userId, email: `${userId}@example.com`, provider: 'dev' });
  return (await repos.customProgram.create({ name, specs: [] })).id;
}
