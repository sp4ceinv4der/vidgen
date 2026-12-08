// The template registry: what animations exist and which parameters each accepts.
// Visual logic lives in ./web/templates/<id>.js and follows docs/DESIGN_SYSTEM.md.
// Templates hold no documentary content.
import { z } from "zod";

/** Bump when the design system changes how existing parameters look. */
export const DESIGN_VERSION = 3;

const text = z.string().trim().min(1);
/** Index of the narration sentence at whose start something happens. */
const cue = z.number().int().nonnegative();
const unit = z.number().min(0).max(1);
const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** An image under content/images or from the media library, with the credit it must be shown with. */
const image = z.object({
  file: z
    .string()
    .regex(/^(?:content\/images\/(?:[a-z0-9][a-z0-9-]*\/)*[a-z0-9][a-z0-9-]*|media\/[a-f0-9]{64})\.(?:jpg|png)$/),
  credit: text,
});

/** A picture cut into a card: a library picture, or one frame of library footage. */
const still = z
  .object({
    file: z.string().regex(/^(?:content\/images\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.(?:jpg|png)|media\/[a-f0-9]{64}\.(?:jpg|png|mp4|mov|webm))$/),
    credit: text,
    /** A subject lifted from its background: drawn as a figure with a yellow edge. */
    cutout: z.boolean().optional(),
  })
  .optional();

/** The newspaper page behind a card: the documentary's own title, chapter and narration. */
const press = z.object({ masthead: text, section: text.optional(), copy: text.max(4000).optional() }).optional();

/** Where to look in an image (0 to 1) and how close. */
const framing = z.object({ x: unit, y: unit, zoom: z.number().min(1).max(5), cue: cue.optional(), seconds: z.number().positive().optional() });

export interface TemplateDefinition {
  /** Bump on any intentional visual change. Source edits also invalidate cached renders. */
  version: number;
  description: string;
  tags: string[];
  params: z.ZodObject;
}

export const TEMPLATES = {
  title: {
    version: 2,
    description: "Cover or closing card over a photograph, with marker-pen emphasis",
    tags: ["text", "title", "image"],
    params: z.object({
      kicker: text.optional(),
      title: text,
      highlight: text.optional(),
      subtitle: text.optional(),
      image: image.optional(),
      footnotes: z.array(text).optional(),
      cue: cue.optional(),
      press,
    }),
  },
  photo: {
    version: 1,
    description: "Photographs and documents revealed in turn, with large dates and captions",
    tags: ["image", "archive", "document"],
    params: z.object({
      slides: z
        .array(
          z.object({
            image,
            cue: cue.optional(),
            /** full: image fills the frame. print: mounted beside the text, for portraits and documents. */
            layout: z.enum(["full", "print"]),
            kicker: text.optional(),
            year: text,
            caption: text,
            camera: z.array(framing).optional(),
          }),
        )
        .min(1)
        .max(4),
    }),
  },
  map: {
    version: 2,
    description: "Globe with camera moves, highlighted countries, curved sea routes and moving ships",
    tags: ["map", "geography", "route", "zoom"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      /** zoom 1 shows the whole globe 940 pixels across. */
      camera: z
        .array(z.object({ center: lonLat, zoom: z.number().min(0.5).max(150), cue: cue.optional(), seconds: z.number().positive().optional() }))
        .min(1),
      /** Use 10m coastlines for close-ups. */
      detail: z.enum(["50m", "10m"]).default("50m"),
      countries: z.array(z.object({ name: text, cue, label: text.optional(), labelAt: lonLat.optional() })).default([]),
      seas: z.array(z.object({ label: text, at: lonLat })).default([]),
      routes: z
        .array(
          z.object({
            label: text.optional(),
            tone: z.enum(["signal", "muted", "water"]),
            cue,
            seconds: z.number().positive().default(3),
            ship: z.boolean().default(false),
            /** Where along the route its label sits. */
            tagAt: unit.default(0.5),
            /** Waypoints the curve passes through, in order. */
            points: z.array(lonLat).min(2),
          }),
        )
        .default([]),
      places: z.array(z.object({ label: text, at: lonLat, cue, side: z.enum(["left", "right"]).default("right") })).default([]),
      stat: z.object({ value: z.number(), prefix: text.optional(), unit: text.optional(), label: text, cue }).optional(),
      /** A row of cells lighting one by one, such as days passing. */
      strip: z.object({ labels: z.array(text).min(2).max(7), caption: text, cue, seconds: z.number().positive() }).optional(),
      /** A ship turned across a waterway. */
      blockage: z.object({ at: lonLat, bearing: z.number(), cue }).optional(),
      source: text.optional(),
      /** Where a route is expected to touch land: ports and canals. Used by the route check only. */
      routeAllowances: z.array(z.object({ at: lonLat, km: z.number().positive().max(200) })).default([]),
    }),
  },
  timeline: {
    version: 2,
    description: "Large year over a to-scale axis, with an optional shaded period",
    tags: ["timeline", "history"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      from: z.number().int(),
      to: z.number().int(),
      events: z.array(z.object({ year: z.number().int(), title: text, label: text, cue })).min(1).max(6),
      period: z.object({ from: z.number().int(), to: z.number().int(), label: text, cue }).optional(),
      press,
    }),
  },
  bars: {
    version: 2,
    description: "Bar chart with counting values",
    tags: ["chart", "data"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      unit: text,
      source: text.optional(),
      press,
      bars: z
        .array(z.object({ label: text, value: z.number().positive(), cue, highlight: z.boolean().default(false) }))
        .min(2)
        .max(6),
    }),
  },
  compare: {
    version: 1,
    description: "Two quantities drawn as fields of ships, one icon per unit",
    tags: ["chart", "comparison", "data"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      unit: text,
      source: text.optional(),
      sides: z.array(z.object({ label: text, value: z.number().int().min(1).max(150), cue })).length(2),
    }),
  },
  counter: {
    version: 1,
    description: "One large number counting up beside a field of units",
    tags: ["counter", "data"],
    params: z.object({
      kicker: text,
      prefix: text.optional(),
      value: z.number().positive(),
      label: text,
      /** How much each icon stands for. */
      perIcon: z.number().positive(),
      iconLabel: text,
      cue: cue.optional(),
      source: text.optional(),
    }),
  },
  section: {
    version: 2,
    description: "Side views comparing a canal with locks to one at a single level",
    tags: ["diagram", "explainer", "comparison"],
    params: z.object({
      kicker: text.optional(),
      heading: text,
      highlight: text.optional(),
      lockLabel: text,
      levelLabel: text,
      startLabel: text,
      endLabel: text,
      cue,
      note: text,
    }),
  },
  kinetic: {
    version: 1,
    description: "A sentence set in large type, word by word",
    tags: ["text", "typography"],
    params: z.object({
      kicker: text.optional(),
      lines: z.array(z.object({ text, cue: cue.optional(), highlight: text.optional() })).min(1).max(3),
      /** narrows: two banks closing on a gap, for bottlenecks and limits. */
      motif: z.enum(["none", "narrows"]).default("none"),
      picture: still,
      press,
    }),
  },
  statement: {
    version: 2,
    description: "Headline beside one large figure, with supporting points",
    tags: ["text", "counter"],
    params: z.object({
      kicker: text,
      headline: text,
      figure: z.object({ value: text, label: text, cue }),
      details: z.array(z.object({ text, cue })).max(3),
      press,
    }),
  },
  outro: {
    version: 1,
    description: "The closing card: the documentary's title, held while the video ends",
    tags: ["text", "ending"],
    params: z.object({ kicker: text.optional(), title: text, note: text.optional(), picture: still, press }),
  },
  /** Not drawn by a web template: footage is conformed with FFmpeg (see render/clip.ts). */
  clip: {
    version: 1,
    description: "Footage from the media library, cropped to the frame and fitted to the narration",
    tags: ["footage", "video"],
    params: z.object({
      source: z.string().regex(/^media\/[a-f0-9]{64}\.(?:mp4|mov|webm)$/),
      /** Taken from the media record when production starts. */
      credit: text.optional(),
      label: text.optional(),
      /** Seconds into the footage at which to begin. */
      start: z.number().nonnegative().default(0),
      /** The point to keep in view when cropping, from 0 to 1. */
      focus: z.object({ x: unit, y: unit }).default({ x: 0.5, y: 0.5 }),
    }),
  },
} satisfies Record<string, TemplateDefinition>;

export type TemplateId = keyof typeof TEMPLATES;

type VisualOf<Id extends TemplateId> = { template: Id } & z.infer<(typeof TEMPLATES)[Id]["params"]>;
export type Visual = { [Id in TemplateId]: VisualOf<Id> }[TemplateId];

const variants = (Object.keys(TEMPLATES) as TemplateId[]).map((id) =>
  (TEMPLATES[id].params as z.ZodObject).extend({ template: z.literal(id) }),
);

export const visualSchema = z.discriminatedUnion(
  "template",
  variants as [(typeof variants)[number], ...(typeof variants)[number][]],
) as unknown as z.ZodType<Visual>;

function collect(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap((child) => collect(child, key));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, child]) => (k === key ? [child] : collect(child, key)));
}

/** Every sentence index the parameters refer to. */
export const cuesIn = (value: unknown) => collect(value, "cue") as number[];

/** Every image file the parameters refer to. */
export const imagesIn = (value: unknown) => [...new Set(collect(value, "file") as string[])].sort();
