import { t } from "../lib/i18n.ts";
import { useState } from "react";
import { API } from "../../../src/server/contract.ts";
import { isPaid, type Delivery } from "../lib/voices.ts";

/** Plays the chosen voice. The first time for each choice takes a few seconds to speak. */
export function VoiceSample({ voice, delivery }: { voice: string; delivery: Delivery }) {
  const src = `${API}/voices/${voice}/sample${isPaid(voice) ? `?delivery=${delivery}` : ""}`;
  const [failed, setFailed] = useState("");
  return (
    <span className="sample">
      <audio key={src} controls preload="none" aria-label={t("Voice sample")} src={src} onError={() => setFailed(src)} />
      {failed === src && <small role="alert">{t("The sample could not be made. Check the key and budget in Settings.")}</small>}
      {isPaid(voice) && <small>{t("Paid: a new sample costs under one cent.")}</small>}
    </span>
  );
}
