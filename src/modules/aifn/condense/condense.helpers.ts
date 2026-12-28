// configuration
export const CONDENSE_MIN_CHARS = 80;       // below this there is nothing worth condensing
export const CONDENSE_MAX_INPUT_CHARS = 12000;     // keeps the utility call bounded

/** Whether the draft is long enough for a condense to be worth offering. */
export function isCondensableText(text: string): boolean {
  return text.trim().length >= CONDENSE_MIN_CHARS;
}

/** Truncates to full words, up to maxChars. */
export function truncateToFullWords(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const truncated = text.slice(0, maxChars);
  const lastSpace = truncated.lastIndexOf(' ');
  return lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated;
}

