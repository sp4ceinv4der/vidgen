import { locale } from "./i18n.ts";
export function duration(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const dates = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });

export const date = (time: number) => dates.format(time);

export const money = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
