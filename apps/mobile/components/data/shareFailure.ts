import { SharingUnavailableError } from '../../lib/shareFile';

/** What a failed download shows: the phone can't share, else the download's own failure message. */
export function shareFailure(err: unknown, downloadFailure: (err: unknown) => string): string {
  return err instanceof SharingUnavailableError ? err.message : downloadFailure(err);
}
