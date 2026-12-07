// The interface's language. English text is the key; changing the language reloads the page.
import { UK } from "./uk.ts";

export const LANGUAGES = [
  { id: "en", name: "English" },
  { id: "uk", name: "Українська" },
] as const;

export type Lang = (typeof LANGUAGES)[number]["id"];

const STORED = "studio-language";

export const lang: Lang = globalThis.localStorage?.getItem(STORED) === "uk" ? "uk" : "en";
export const locale = lang === "uk" ? "uk-UA" : "en-GB";
if (globalThis.document) document.documentElement.lang = lang;

export function setLang(next: Lang): void {
  localStorage.setItem(STORED, next);
  window.location.reload();
}

export function t(text: string, values: Record<string, string | number | null | undefined> = {}): string {
  const found = lang === "uk" ? (UK[text] ?? text) : text;
  return found.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));
}

const SHAPES: [RegExp, string][] = [
  [/^Writing chapter (\d+) of (\d+)$/, "Writing chapter {n} of {total}"],
  [/^Planning chapter (\d+)$/, "Planning chapter {n}"],
  [/^Finding footage \((\d+) of (\d+) scenes ready\)$/, "Finding footage ({n} of {total} scenes ready)"],
];

/** Progress messages from the server. Anything unknown, such as an error, stays in English. */
export function serverText(message: string): string {
  for (const [shape, text] of SHAPES) {
    const found = shape.exec(message);
    if (found) return t(text, { n: found[1], total: found[2] });
  }
  return t(message);
}
