/**
 * The per-user hourly allowance of suggestion requests (decision 12), counted in
 * `import_suggestion_usage` so it holds across API instances.
 */
export interface IImportSuggestionUsage {
  /**
   * Records one request for `userId` at `now` if fewer than `limit` were made in the hour before
   * it. Returns whether it was recorded and, if not, when the oldest of them leaves the window.
   */
  tryConsume(userId: string, now: Date, limit: number): Promise<{ allowed: true } | { allowed: false; retryAt: Date }>;
}
