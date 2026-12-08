import type { DocumentaryCost } from "../../../src/server/contract.ts";
import { money } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";

export function costText(cost: DocumentaryCost): string {
  const spent = t("Spent on this documentary: {total} (AI video {clips}, narration {narration}, model calls {writing}).", {
    total: money(cost.spentMicros),
    clips: money(cost.clipsMicros),
    narration: money(cost.narrationMicros),
    writing: money(cost.writingMicros),
  });
  if (!cost.toComeMicros) return spent;
  const toCome = t("Producing adds about {more} of narration, {final} in all.", {
    more: money(cost.toComeMicros),
    final: money(cost.spentMicros + cost.toComeMicros),
  });
  return `${spent} ${toCome}`;
}
