// Library cut-outs cast for cut-out animation. The model that cuts a subject out takes whatever
// looks most like the main subject (once, a chair in a doorway instead of two cyclists), so a
// cut-out plays a part only after the owner has looked at it and said what it shows.
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { castMembers, media } from "../db/schema.ts";
import { CUTOUT_PREFIX } from "../planning/cutouts.ts";
import { mediaReference, type Media } from "./library.ts";
import { MOTION_PREFIX, readMotion, type MotionCut } from "./motion.ts";

export const ROLES = ["walker", "bystander", "cheering", "speaker", "car", "bus", "bicycle", "truck", "plane"] as const;
export const VIEWS = ["side", "away", "toward"] as const;
export type Role = (typeof ROLES)[number];
export type View = (typeof VIEWS)[number];

export interface CastMember {
  /** As a script refers to it. */
  file: string;
  credit: string;
  role: Role;
  view: View;
  faces: "left" | "right";
  /** Set for a moving cut-out: its sprite sheet's layout. */
  motion?: Pick<MotionCut, "frames" | "columns" | "rate">;
  /** A plane photographed in the air (flying, taking off, climbing): it tilts, so it never plays one on the ground. */
  airborne?: boolean;
}

/** Whether a cut-out's description shows a plane in the air. */
export const isAirborne = (description: string) => /\b(flying|in flight|taking off|take-?off|climb(ing)?|airborne)\b/i.test(description);

/** Whether a library entry is a cut-out (still or moving) and so may be cast. */
export const isCutout = (item: Pick<Media, "description" | "kind">) =>
  item.kind === "image" && (item.description.startsWith(CUTOUT_PREFIX) || item.description.startsWith(MOTION_PREFIX));

export function castCutout(db: Db, reference: string, part: { role: Role; view: View; faces: "left" | "right" }): void {
  const item = db.select().from(media).where(eq(media.relativePath, `library/${reference}`)).get();
  if (!item) throw new Error(`${reference} is not in the media library`);
  if (!isCutout(item)) throw new Error(`${reference} is not a cut-out; make one with \`media motion\` or from a pictured card`);
  // A generated picture reaches the library only once the owner has approved it; the video's
  // description then says that some scenes are AI-generated illustrations.
  const values = { hash: item.hash, ...part, createdAt: Date.now() };
  db.insert(castMembers).values(values).onConflictDoUpdate({ target: castMembers.hash, set: part }).run();
}

export function uncast(db: Db, reference: string): void {
  const item = db.select().from(media).where(eq(media.relativePath, `library/${reference}`)).get();
  if (item) db.delete(castMembers).where(eq(castMembers.hash, item.hash)).run();
}

export function listCast(db: Db): CastMember[] {
  return db
    .select()
    .from(castMembers)
    .innerJoin(media, eq(castMembers.hash, media.hash))
    .orderBy(castMembers.createdAt)
    .all()
    .map(({ cast_members: part, media: item }) => {
      const layout = readMotion(item.description);
      return {
        file: mediaReference(item),
        credit: item.credit,
        role: part.role,
        view: part.view,
        faces: part.faces,
        ...(part.role === "plane" && isAirborne(item.description) && { airborne: true }),
        ...(layout && { motion: { frames: layout.frames, columns: layout.columns, rate: layout.rate } }),
      };
    });
}
