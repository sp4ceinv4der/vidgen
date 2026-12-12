// Comparing what two texts are about: card words with a footage description, or two descriptions.

const COMMON = new Set(
  ("about after again also because been before being both could does doing down each even every from have here into just like made make many more most much only other over same should some such than that their them then there these they thing this those through very want were what when where which while will with would your shot medium wide close camera light inside outside high low slowly toward towards").split(" "),
);

/** The content words of a text, crudely stemmed so "servers" meets "server" and "cooling" meets "cooled". */
export function stems(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    if (word.length < 4 || COMMON.has(word)) continue;
    out.add(word.replace(/(?:ies|ing|ers|ed|es|er|s)$/, "") || word);
  }
  return out;
}

/** Share of the words of two texts that they have in common, from 0 to 1. */
export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}
