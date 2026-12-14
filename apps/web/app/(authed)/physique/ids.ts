/** A finding's element id on the Physique page: its view-model id with the colons replaced. */
export function findingDomId(id: string): string {
  return `finding-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}
