// The ending focus blocks the lifter answered "Let it end" for (#3377), kept on the phone as the
// web keeps them per browser (`focus-work:let-it-end` in localStorage). One small JSON file in the
// app's document folder, as the timer keeps its blob. A storage failure reads as none answered:
// the prompt just comes back, as on the web.
import { File, Paths } from 'expo-file-system';

const file = () => new File(Paths.document, 'focus-work-let-it-end.json');

export async function readLetItEnd(): Promise<ReadonlySet<string>> {
  try {
    const stored = file();
    const ids: unknown = stored.exists ? JSON.parse(await stored.text()) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export async function writeLetItEnd(ids: ReadonlySet<string>): Promise<void> {
  try {
    const stored = file();
    if (!stored.exists) stored.create();
    stored.write(JSON.stringify([...ids]));
  } catch {
    // The prompt just comes back next time.
  }
}
