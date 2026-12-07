import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { settings } from "../db/schema.ts";

export const researchSettingsSchema = z.object({
  /** Sent to Wikimedia, which asks to know who is calling. */
  contact: z.union([z.email(), z.url(), z.literal("")]),
});

export function getContact(db: Db): string | undefined {
  const row = db.select().from(settings).where(eq(settings.key, "research")).get();
  return row ? researchSettingsSchema.parse(row.value).contact || undefined : undefined;
}

export function setContact(db: Db, contact: string): void {
  const value = researchSettingsSchema.parse({ contact });
  db.insert(settings).values({ key: "research", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}
