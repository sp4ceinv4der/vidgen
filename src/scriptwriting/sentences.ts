// Splits narration into the sentences that are spoken, subtitled and timed one by one.

/** The speech engine truncates longer input. */
export const MAX_SENTENCE = 300;

// A full stop after these does not end a sentence.
const ABBREVIATION = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|Mt|Lt|Col|Gen|Capt|Sgt|Jr|Sr|vs|etc|e\.g|i\.e|c|ca|No|[A-Z])\.$/;

/** Cuts an over-long sentence at the punctuation, or else the space, nearest its middle. */
function shorten(sentence: string): string[] {
  if (sentence.length <= MAX_SENTENCE) return [sentence];
  const middle = sentence.length / 2;
  const cuts = (pattern: RegExp) => [...sentence.matchAll(pattern)].map((m) => m.index + m[0].length);
  const candidates = cuts(/[;:,—] ?/g);
  const usable = candidates.filter((i) => i > MAX_SENTENCE / 6 && i < sentence.length - MAX_SENTENCE / 6);
  const all = usable.length ? usable : cuts(/ /g);
  if (!all.length) return [sentence.slice(0, MAX_SENTENCE), ...shorten(sentence.slice(MAX_SENTENCE))];
  const at = all.reduce((best, i) => (Math.abs(i - middle) < Math.abs(best - middle) ? i : best));
  return [...shorten(sentence.slice(0, at).trim()), ...shorten(sentence.slice(at).trim())];
}

export function splitSentences(text: string, language = "en"): string[] {
  const segmenter = new Intl.Segmenter(language, { granularity: "sentence" });
  const joined: string[] = [];
  for (const { segment } of segmenter.segment(text.replace(/\s+/g, " ").trim())) {
    const part = segment.trim();
    if (!part) continue;
    const previous = joined.at(-1);
    if (previous && ABBREVIATION.test(previous)) joined[joined.length - 1] = `${previous} ${part}`;
    else joined.push(part);
  }
  return joined.flatMap(shorten);
}
