/**
 * The phone's client error log for Supplements (#3306): a read, write or lookup that failed, as one
 * greppable `[supplements] <operation> failed` line in the device log with ids and counts only,
 * never what the lifter typed. The screen shows its own message beside it.
 */
export function logSupplementError(operation: string, error: unknown, context?: Record<string, string | number>): void {
  const summary = error instanceof Error ? { name: error.name, message: error.message } : String(error);
  console.warn(`[supplements] ${operation} failed`, context ?? {}, summary);
}
