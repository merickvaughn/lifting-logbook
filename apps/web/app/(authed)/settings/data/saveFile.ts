// A browser may start the download after the click returns, and iOS Safari fails if the URL is
// gone by then. FileSaver.js waits this long for the same reason.
const REVOKE_DELAY_MS = 40_000;

/** Hands the browser a file to save. */
export function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

// Shared with the mobile Data screen (#3233).
export { failureMessage } from '@lifting-logbook/view-models/dataExport';
