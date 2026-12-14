import { BadRequestException, ForbiddenException, Injectable, PipeTransform } from '@nestjs/common';
import type { RepositoryBundle } from '../ports';

// Accepts catalog slugs (e.g. "5-3-1") and UUID-shaped custom program IDs
// (e.g. "550e8400-e29b-41d4-a716-446655440000") — both match [a-zA-Z0-9_-]. Exported for the
// routes that take a program in the query or body, where this pipe doesn't run (#2316).
export const PROGRAM_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const PROGRAM_MAX_LENGTH = 200;

/** A custom program's id is a UUID; a catalog program's is a slug. */
const CUSTOM_PROGRAM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCustomProgramId(program: string): boolean {
  return CUSTOM_PROGRAM_ID.test(program);
}

/**
 * A custom program must be the caller's. The in-memory spec repository serves a UUID's rows with
 * no owner check, so this is checked before the spec is used. It is a 403 rather than a 404, so
 * it doesn't confirm that someone else's program exists.
 */
export async function assertOwnsProgram(
  repos: Pick<RepositoryBundle, 'customProgram'>,
  program: string,
): Promise<void> {
  if (isCustomProgramId(program) && !(await repos.customProgram.exists(program))) {
    throw new ForbiddenException('Program not found');
  }
}

@Injectable()
export class ParseProgramPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (value.length > PROGRAM_MAX_LENGTH) {
      throw new BadRequestException(`Program identifier must not exceed ${PROGRAM_MAX_LENGTH} characters`);
    }
    if (!PROGRAM_PATTERN.test(value)) {
      throw new BadRequestException(
        `Program identifier must contain only letters, digits, hyphens, and underscores`,
      );
    }
    return value;
  }
}
