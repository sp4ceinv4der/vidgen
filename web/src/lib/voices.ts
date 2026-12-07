import { t } from "./i18n.ts";
// Free voices run on this computer (Kokoro). Grok voices are paid per character.
export const VOICES = [
  { id: "am_michael", label: t("Michael: American man, free") },
  { id: "am_fenrir", label: t("Fenrir: American man, free") },
  { id: "am_puck", label: t("Puck: American man, free") },
  { id: "bm_george", label: t("George: British man, free") },
  { id: "bm_fable", label: t("Fable: British man, free") },
  { id: "af_heart", label: t("Heart: American woman, free") },
  { id: "bf_emma", label: t("Emma: British woman, free") },
  { id: "grok:leo", label: t("Leo: Grok man, paid") },
  { id: "grok:rex", label: t("Rex: Grok man, paid") },
  { id: "grok:orion", label: t("Orion: Grok man, paid") },
  { id: "grok:atlas", label: t("Atlas: Grok man, paid") },
  { id: "grok:sal", label: t("Sal: Grok man, paid") },
  { id: "grok:perseus", label: t("Perseus: Grok man, paid") },
  { id: "grok:ara", label: t("Ara: Grok woman, paid") },
  { id: "grok:eve", label: t("Eve: Grok woman, paid") },
];

export const DELIVERIES = [
  { id: "calm", label: t("Calm") },
  { id: "documentary", label: t("Documentary") },
  { id: "dramatic", label: t("Dramatic") },
] as const;

export type Delivery = (typeof DELIVERIES)[number]["id"];

export const isPaid = (voice: string) => voice.startsWith("grok:");
