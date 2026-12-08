import type { ApiErrorBody as CodedErrorBody } from '@lifting-logbook/types';

// The two error bodies the API sends, as the OpenAPI generator reads them (#1660). Nothing
// imports this file; scan-controllers.ts loads it to turn these types into the spec's error schemas.

/** A coded error from a global filter or a coded `HttpException` (ADR-053). */
export type ApiErrorBody = CodedErrorBody;

/**
 * Nest's own error body, with no `code`: an uncoded `HttpException` (a 401 from the auth guard,
 * say) and the validation pipe send it. The validation pipe's `message` lists each failed rule.
 */
export interface FrameworkErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
}
