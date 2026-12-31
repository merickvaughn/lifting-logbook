import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * Thrown when the phone has nothing to share a file with. The screen says so in its own words
 * rather than showing a failed download.
 */
export class SharingUnavailableError extends Error {
  constructor() {
    super('This phone can’t share files, so the download wasn’t saved.');
    this.name = 'SharingUnavailableError';
  }
}

/**
 * A blob's bytes as base64. React Native's `FileReader` can read a blob as a data URL, which is
 * how the bytes reach JavaScript; it has no `readAsArrayBuffer`.
 */
function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Couldn’t read the download.'));
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Hands a downloaded file to the share sheet (#3233): the phone has no downloads folder the way a
 * browser does, so the lifter picks where it goes (Files, Drive, a message). The file is written
 * to the app's cache under `fileName`, replacing one left there by an earlier download, and the
 * system clears the cache when it needs the space. Resolves once the share sheet closes.
 *
 * The bytes pass through JavaScript as base64, so a download is held in memory a few times over
 * and written on the JS thread. Fine for a sets part, which the importer's split keeps small; a
 * very large whole-logbook zip may stall a low-memory phone. Streaming it to disk natively
 * instead is #3237.
 */
export async function shareFile(blob: Blob, fileName: string, mimeType: string, dialogTitle: string): Promise<void> {
  await writeAndShare(fileName, mimeType, dialogTitle, async (file) => file.write(await base64Of(blob), { encoding: 'base64' }));
}

/** Writes a fresh copy of `fileName` in the cache with `write`, then opens the share sheet on it. */
async function writeAndShare(fileName: string, mimeType: string, dialogTitle: string, write: (file: File) => void | Promise<void>): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new SharingUnavailableError();
  const file = new File(Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create();
  await write(file);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle });
}

/**
 * {@link shareFile} for a file made on the phone as text, such as the supplement export (#3307):
 * written as UTF-8 straight from the string, with no blob to read back.
 */
export async function shareTextFile(text: string, fileName: string, mimeType: string, dialogTitle: string): Promise<void> {
  await writeAndShare(fileName, mimeType, dialogTitle, (file) => file.write(text));
}
