/** Abbreviations whose full stop doesn't end a sentence. */
const ABBREVIATIONS = ['e.g.', 'i.e.', 'vs.', 'approx.'];

/**
 * A text's first sentence and whatever follows it, so a screen can show the first inline and keep
 * the rest one tap away (#2096). `rest` is null when the text is one sentence.
 */
export function leadSentence(text: string): { lead: string; rest: string | null } {
  const trimmed = text.trim();
  const ends = /[.!?]\s+(?=\S)/g;
  let match: RegExpExecArray | null;
  while ((match = ends.exec(trimmed)) !== null) {
    const upToStop = trimmed.slice(0, match.index + 1);
    if (ABBREVIATIONS.some((abbr) => upToStop.toLowerCase().endsWith(abbr))) continue;
    return { lead: upToStop, rest: trimmed.slice(match.index + match[0].length) };
  }
  return { lead: trimmed, rest: null };
}
